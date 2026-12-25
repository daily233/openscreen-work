import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	app,
	BrowserWindow,
	clipboard,
	desktopCapturer,
	dialog,
	globalShortcut,
	ipcMain,
	Menu,
	type MenuItemConstructorOptions,
	type NativeImage,
	nativeImage,
	net,
	type Point,
	type Rectangle,
	safeStorage,
	screen,
} from "electron";
import { getAppWindowIconPath } from "./app-icon";
import { captureFrames, snipGdiHelperPath, windowCommand, windowHandle } from "./gdi";
import { PinGroupManager } from "./pinGroups";
import { intersectRegion } from "./regionIntersection";
import { getRegionPickerBounds, virtualDesktopBounds } from "./regionPicker";
import { probeWindowAt, setWindowProbeOverlay } from "./regionWindowProbe";
import { composeSnip, type Shot, samplePixelPatch } from "./snipComposite";
import {
	defaults,
	discoverModels,
	type PinAction,
	type PinToolbarState,
	type Preferences,
	pinScale,
	type SnipCommand,
	type SnipMode,
	type SnipOverlayEvent,
	target,
} from "./snipCore";
import { adjust, rectFrom, toolbarDisplay } from "./snipGeometry";
import { engineFor, translateBatch } from "./snipTranslation";
import { prewarmOcr, recognize } from "./winOcr";

const here = path.dirname(fileURLToPath(import.meta.url));
const request: typeof fetch = (input, init) =>
	(net?.fetch ?? fetch)(input instanceof URL ? input.href : input, init);

export function registerSnips(config: Preferences, main: () => BrowserWindow | null) {
	if (process.platform === "win32" && app.isPackaged) setTimeout(prewarmOcr, 3000);
	const file = path.join(app.getPath("userData"), "snip.json");
	const handlers = new Map<number, (cmd: SnipCommand) => Promise<unknown>>();
	function protect(value: string) {
		if (!value) return "";
		if (!safeStorage.isEncryptionAvailable()) throw Error("系统密钥存储不可用");
		return safeStorage.encryptString(value).toString("base64");
	}
	function reveal(value: string) {
		return value ? safeStorage.decryptString(Buffer.from(value, "base64")) : "";
	}
	config.guideShortcut ??= defaults.guideShortcut;
	config.eyedropperShortcut ??= defaults.eyedropperShortcut;
	config.pinToggleShortcut ??= defaults.pinToggleShortcut;
	config.pinOpacityGesture ??= defaults.pinOpacityGesture;
	config.pinCloseGesture ??= defaults.pinCloseGesture;
	config.pinResetGesture ??= defaults.pinResetGesture;
	config.pinGroupShortcut ??= defaults.pinGroupShortcut;
	if (fs.existsSync(file)) {
		try {
			const stored = JSON.parse(fs.readFileSync(file, "utf8"));
			Object.assign(config, {
				shortcut: stored.shortcut ?? config.shortcut,
				pinShortcut: stored.pinShortcut ?? config.pinShortcut,
				guideShortcut: stored.guideShortcut ?? config.guideShortcut,
				eyedropperShortcut: stored.eyedropperShortcut ?? config.eyedropperShortcut,
				pinToggleShortcut: stored.pinToggleShortcut ?? config.pinToggleShortcut,
				pinGroupShortcut: stored.pinGroupShortcut ?? config.pinGroupShortcut,
				pinOpacityGesture: stored.pinOpacityGesture ?? config.pinOpacityGesture,
				pinCloseGesture: stored.pinCloseGesture ?? config.pinCloseGesture,
				pinResetGesture: stored.pinResetGesture ?? config.pinResetGesture,
				base: stored.base ?? config.base,
				engine: stored.engine,
				targetLang: target(stored.targetLang),
				model: stored.model ?? config.model,
				key: reveal(stored.key),
				token: reveal(stored.token),
			});
		} catch {
			dialog.showErrorBox("截屏设置", "无法读取设置，已使用默认值");
		}
	}
	const exe = snipGdiHelperPath(app.isPackaged);
	const helper = exe && fs.existsSync(exe) ? exe : undefined;
	let finishing = false;
	type Overlay = { win: BrowserWindow; online: boolean };
	type Session = {
		generation: number;
		autoPin: boolean;
		overlay: Overlay;
		displays: Rectangle[];
		shots: Promise<Shot[]>;
		native?: ReturnType<typeof captureFrames>;
		ready?: boolean;
		shown?: boolean;
		painting?: boolean;
		showTimer?: ReturnType<typeof setTimeout>;
		rect?: Rectangle;
		gesture?: { origin: Point; start?: Rectangle; edge?: string };
		desktop: Rectangle;
		scale: number;
		hoverProbe?: Promise<Rectangle | null>;
		composite?: { rect: Rectangle; image: NativeImage };
		prevHwnd?: Promise<string>;
		activationHwnd?: string;
		hud?: BrowserWindow;
		timer: ReturnType<typeof setTimeout>;
	};
	let warmed: Overlay | undefined;
	let session: Session | undefined;
	let generation = 0;
	let owner: BrowserWindow | null = null;

	function sendOverlay(overlay: Overlay, message: SnipOverlayEvent) {
		if (!overlay.win.isDestroyed()) overlay.win.webContents.send("snip-overlay", message);
	}

	async function finish() {
		if (!session) return;
		const ended = session;
		session = undefined;
		clearTimeout(ended.timer);
		clearTimeout(ended.showTimer);
		setWindowProbeOverlay(null);
		finishing = true;
		const { win } = ended.overlay;
		if (!win.isDestroyed()) {
			if (process.platform === "win32") win.setOpacity?.(0);
			win.hide();
			sendOverlay(ended.overlay, { type: "clear" });
		}
		ended.native?.close();
		const previous = ended.activationHwnd || (await ended.prevHwnd);
		if (helper && previous) {
			await windowCommand(helper, "restore", previous);
			await windowCommand(helper, "redraw", previous);
		}
		finishing = false;
		if (ended.hud && !ended.hud.isDestroyed()) ended.hud.showInactive();
		ended.composite = undefined;
	}

	function revealOverlay(current: Session) {
		if (session !== current || !current.painting || current.shown) return;
		clearTimeout(current.showTimer);
		current.painting = false;
		const { win } = current.overlay;
		if (win.isDestroyed()) return;
		current.shown = true;
		if (process.platform === "win32") {
			if (!win.isVisible?.()) win.show();
			win.setOpacity?.(1);
		} else {
			win.show();
		}
		win.focus();
	}

	function begin(current: Session) {
		if (
			session !== current ||
			!current.ready ||
			!current.overlay.online ||
			current.shown ||
			current.painting
		)
			return;
		const { win } = current.overlay;
		if (win.isDestroyed()) return;
		current.painting = true;
		clearTimeout(current.timer);
		// Resizing even to identical bounds can discard the warmed surface on Windows.
		const bounds = win.getBounds();
		const { x, y, width, height } = current.desktop;
		if (bounds.x !== x || bounds.y !== y || bounds.width !== width || bounds.height !== height) {
			win.setBounds(current.desktop, false);
		}
		const cursor = screen.getCursorScreenPoint();
		sendOverlay(current.overlay, {
			type: "begin",
			pointer: { x: cursor.x - x, y: cursor.y - y },
			guideShortcut: config.guideShortcut,
			eyedropperShortcut: config.eyedropperShortcut,
			generation: current.generation,
			autoPin: current.autoPin,
			bounds: current.desktop,
			displays: current.displays,
			nativeBackdrop: !!current.native,
		});
		// Wake Chromium's swapchain without exposing a frame or taking focus.
		if (process.platform === "win32") {
			win.setOpacity?.(0);
			win.showInactive?.();
		}
		current.showTimer = setTimeout(() => revealOverlay(current), 120);
	}

	function makeOverlay(desktop: Rectangle) {
		const win = new BrowserWindow({
			...desktop,
			...(process.platform === "win32" ? { opacity: 0 } : {}),
			frame: false,
			show: false,
			transparent: true,
			hasShadow: false,
			resizable: false,
			movable: false,
			skipTaskbar: true,
			enableLargerThanScreen: true,
			alwaysOnTop: true,
			roundedCorners: false,
			backgroundColor: "#00000000",
			webPreferences: {
				preload: path.join(here, "preload.mjs"),
				contextIsolation: true,
				nodeIntegration: false,
				backgroundThrottling: false,
			},
		});
		if (helper) void windowCommand(helper, "notransition", windowHandle(win));
		// Keep this alpha window in DWM composition over hardware video.
		win.setBounds(desktop, false);
		win.setAlwaysOnTop(true, "screen-saver");
		win.setMenuBarVisibility(false);
		const id = win.webContents.id;
		const overlay = {
			win,
			online: false,
		};
		if (helper) {
			// WM_ACTIVATE supplies the deactivated HWND even if the asynchronous
			// foreground query runs after show(). Ignore later focus changes.
			win.hookWindowMessage(0x0006, (state, other) => {
				if (
					!session ||
					session.overlay !== overlay ||
					session.activationHwnd ||
					!state.readUInt16LE()
				)
					return;
				const hwnd = String(other.length >= 8 ? other.readBigUInt64LE() : other.readUInt32LE());
				if (hwnd === "0" || hwnd === windowHandle(win)) return;
				if (owner && !owner.isDestroyed() && hwnd === windowHandle(owner)) return;
				session.activationHwnd = hwnd;
			});
		}
		win.on("closed", () => {
			handlers.delete(id);
			if (warmed === overlay) warmed = undefined;
			if (session?.overlay === overlay) void finish();
		});
		win.webContents.on("render-process-gone", () => win.destroy());
		handlers.set(id, (cmd) => handleOverlay(overlay, cmd));
		loadSnipWindow(win, "region-picker");
		return overlay;
	}

	function cursorRect(w: number, h: number, pixels = false): Rectangle {
		const cursor = screen.getCursorScreenPoint();
		const display = screen.getDisplayNearestPoint(cursor);
		const work = display.workArea;
		const factor = pixels ? display.scaleFactor : 1;
		const rawW = w / factor;
		const rawH = h / factor;
		const scale = Math.min(
			1,
			Math.floor(work.width * 0.85) / rawW,
			Math.floor(work.height * 0.85) / rawH,
		);
		const width = Math.max(32, Math.round(rawW * scale));
		const height = Math.max(32, Math.round(rawH * scale));
		const x = Math.round(cursor.x - width / 2);
		const y = Math.round(cursor.y - height / 2);
		return {
			x: Math.max(work.x, Math.min(x, work.x + work.width - width)),
			y: Math.max(work.y, Math.min(y, work.y + work.height - height)),
			width,
			height,
		};
	}

	function pinShortcut() {
		if (finishing) return;
		if (session) {
			if (session.rect && !session.gesture) session.overlay.win.webContents.send("pin-selection");
			return;
		}
		const clipImage = clipboard.readImage();
		if (!clipImage.isEmpty()) {
			const { width, height } = clipImage.getSize();
			open("pin", { image: clipImage, rect: cursorRect(width, height, true) });
			return;
		}
		const clipText = clipboard.readText().trim();
		if (clipText) open("pin", undefined, clipText);
		else start(true);
	}

	function prepareOverlay(desktop: Rectangle) {
		const mainWindow = main();
		if (mainWindow && mainWindow !== owner) {
			owner = mainWindow;
			mainWindow.once("closed", () => {
				if (owner !== mainWindow) return;
				owner = null;
				finish();
				warmed?.win.destroy();
			});
		}
		warmed ??= makeOverlay(desktop);
		return warmed;
	}

	async function freeze(targets: Electron.Display[], current: Session): Promise<Shot[]> {
		if (helper) {
			try {
				current.native = captureFrames(
					helper,
					targets.map((display) => screen.dipToScreenRect(null, display.bounds)),
				);
			} catch (error) {
				console.warn("GDI capture failed", error);
			}
			const native = current.native;
			if (native && (await native.ready)) {
				if (session !== current) return [];
				current.ready = true;
				begin(current);
				const frames = await native.frames;
				if (!frames) throw Error("GDI capture failed");
				return frames.map(({ bitmap, width, height }, index) => ({
					image: nativeImage.createFromBitmap(bitmap, { width, height }),
					rect: targets[index].bounds,
				}));
			}
			current.native = undefined;
			if (session !== current) return [];
		}
		const sources = await desktopCapturer.getSources({
			types: ["screen"],
			thumbnailSize: {
				width: Math.max(
					...targets.map((display) => Math.round(display.bounds.width * display.scaleFactor)),
				),
				height: Math.max(
					...targets.map((display) => Math.round(display.bounds.height * display.scaleFactor)),
				),
			},
		});
		return targets.map((display) => {
			const source =
				sources.find((item) => item.display_id === String(display.id)) ??
				(targets.length === 1 && sources.length === 1 ? sources[0] : undefined);
			if (!source || source.thumbnail.isEmpty()) throw Error("无法获取屏幕，请检查录屏权限");
			return {
				image: source.thumbnail,
				rect: display.bounds,
			};
		});
	}

	function start(pinImmediately = false) {
		if (session || finishing || getRegionPickerBounds()) return;
		const targets = screen.getAllDisplays();
		if (!targets.length) return;
		const desktop = virtualDesktopBounds();
		const overlay = prepareOverlay(desktop);
		const { win } = overlay;
		const own = helper ? [windowHandle(win)] : [];
		if (helper && owner && !owner.isDestroyed()) own.push(windowHandle(owner));
		const prevHwnd = helper
			? windowCommand(helper, "foreground").then((prev) =>
					prev !== "0" && !own.includes(prev) ? prev : "",
				)
			: undefined;
		let hud: BrowserWindow | undefined;
		if (
			owner?.webContents.getURL().includes("windowType=hud-overlay") &&
			owner.isVisible() &&
			!owner.isMinimized()
		) {
			hud = owner;
			owner.hide();
		}
		const current: Session = {
			generation: ++generation,
			autoPin: pinImmediately,
			desktop,
			overlay,
			displays: targets.map((display) => display.bounds),
			prevHwnd,
			hud,
			shots: Promise.resolve([]),
			scale: Math.max(...targets.map((display) => display.scaleFactor)),
			timer: setTimeout(() => {
				void finish();
				dialog.showErrorBox("截屏失败", "截屏预览加载超时");
			}, 10000),
		};
		session = current;
		if (process.platform === "win32") setWindowProbeOverlay(Number(windowHandle(win)));
		current.shots = freeze(targets, current);
		void current.shots
			.then((shots) => {
				if (session !== current) return;
				current.ready = true;
				current.scale = Math.max(
					...shots.flatMap(({ image, rect }) => {
						const size = image.getSize();
						return [size.width / rect.width, size.height / rect.height];
					}),
				);
				begin(current);
			})
			.catch((error) => {
				if (session !== current) return;
				void finish();
				dialog.showErrorBox("截屏失败", String(error));
			});
	}
	type Pin = { win: BrowserWindow; setVisible: (visible: boolean) => void };
	const groups = new PinGroupManager<Pin>();
	function applyGroups(change: ReturnType<typeof groups.switchToGroup>) {
		for (const pin of change.hide) pin.setVisible(false);
		for (const pin of change.show) pin.setVisible(true);
	}
	const bindings = {
		shortcut: start,
		pinShortcut,
		pinGroupShortcut: () => applyGroups(groups.switchNextGroup()),
		pinToggleShortcut: () => applyGroups(groups.toggleVisibility()),
	};
	const keys = Object.keys(bindings) as (keyof typeof bindings)[];
	const accelerator = (key: string) => key.replace(/\bCtrl(?=\+)/gi, "CommandOrControl");
	function bind(shortcut: string, callback: () => void = start) {
		try {
			return (
				Boolean(shortcut) &&
				!globalShortcut.isRegistered(accelerator(shortcut)) &&
				globalShortcut.register(accelerator(shortcut), callback)
			);
		} catch {
			return false;
		}
	}
	if (!bind(config.shortcut)) {
		config.shortcut = bind("Alt+Shift+A") ? "Alt+Shift+A" : "";
		dialog.showErrorBox("截屏快捷键", "快捷键被占用或无效，请在截屏设置中确认");
	}
	if (!bind(config.pinShortcut, pinShortcut)) {
		config.pinShortcut = "";
		dialog.showErrorBox("贴图快捷键", "快捷键被占用或无效，请在截屏设置中确认");
	}
	for (const key of ["pinGroupShortcut", "pinToggleShortcut"] as const) {
		if (config[key] && !bind(config[key], bindings[key])) {
			config[key] = "";
			dialog.showErrorBox("贴图组快捷键", "快捷键被占用或无效，请在截屏设置中确认");
		}
	}
	function configure(input: Preferences) {
		const next = { ...config, ...input };
		if (next.base) {
			const url = new URL(next.base);
			if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
				throw Error("请填写 HTTPS 地址");
		}
		const data = JSON.stringify({ ...next, key: protect(next.key), token: protect(next.token) });
		const changed = keys.filter(
			(key) =>
				accelerator(next[key] ?? "").toLowerCase() !== accelerator(config[key] ?? "").toLowerCase(),
		);
		const added: string[] = [];
		try {
			for (const key of changed) {
				const value = next[key] ?? "";
				if (!value && (key === "pinGroupShortcut" || key === "pinToggleShortcut")) continue;
				if (!bind(value, bindings[key]))
					throw Error(key === "pinShortcut" ? "贴图快捷键无效或已被占用" : "快捷键无效或已被占用");
				added.push(accelerator(value));
			}
			fs.writeFileSync(file, data, { mode: 0o600 });
		} catch (error) {
			for (const key of added) globalShortcut.unregister(key);
			throw error;
		}
		for (const key of changed) {
			const old = config[key];
			if (old) globalShortcut.unregister(accelerator(old));
		}
		Object.assign(config, next);
	}
	async function submit(win: BrowserWindow, cmd: SnipCommand) {
		if (cmd.engine === "ai" && (!config.base || !config.model))
			throw Error("请先在截屏设置中配置 AI 接口和模型");
		const targetLang = target(cmd.targetLang ?? config.targetLang);
		const options = { ...config, engine: cmd.engine ?? config.engine, targetLang };
		if (
			!cmd.ephemeral &&
			(options.engine !== config.engine || targetLang !== target(config.targetLang))
		)
			configure(options);
		const settings = cmd.ephemeral ? options : config;
		const engine = engineFor(settings);
		const id = cmd.requestId;
		const results = await translateBatch(
			cmd.batch ?? [cmd.text ?? ""],
			settings,
			(results) => {
				if (id && !win.isDestroyed())
					win.webContents.send("snip-progress", { id, results, engine });
			},
			request,
		);
		return { results, text: results.join("\n"), engine };
	}

	function decode(url: string) {
		if (!url.startsWith("data:image/png;base64,")) throw Error("需要 PNG 图片");
		const image = nativeImage.createFromDataURL(url);
		if (image.isEmpty()) throw Error("无法解码图片");
		return image;
	}
	async function output(win: BrowserWindow, image: NativeImage, action: SnipCommand["action"]) {
		if (action === "read")
			return {
				...(await recognize(image.toPNG())),
				engine: engineFor(config),
				targetLang: target(config.targetLang),
			};
		if (action === "copy") clipboard.writeImage(image);
		else if (action === "save") {
			const { filePath } = await dialog.showSaveDialog(win, {
				defaultPath: "截图-" + Date.now() + ".png",
				filters: [{ name: "PNG", extensions: ["png"] }],
			});
			if (!filePath) return {};
			await fs.promises.writeFile(filePath, image.toPNG());
		} else return {};
		return { done: true };
	}
	function loadSnipWindow(win: BrowserWindow, type: "snip" | "pin-toolbar" | "region-picker") {
		const query: Record<string, string> = { windowType: type };
		if (type === "region-picker") query.mode = "snip";
		const loading = process.env.VITE_DEV_SERVER_URL
			? win.loadURL(process.env.VITE_DEV_SERVER_URL + "?" + new URLSearchParams(query))
			: win.loadFile(path.join(here, "../dist/index.html"), { query });
		void loading.catch(() => {
			if (!win.isDestroyed()) win.destroy();
		});
	}
	function open(mode: SnipMode, shot?: Shot, pinText?: string) {
		const pin = mode === "pin";
		const rect = shot?.rect ?? (pin && pinText ? cursorRect(420, 180) : undefined);
		const width = pin ? (rect?.width ?? 480) : 524;
		const height = pin ? (rect?.height ?? 620) : 668;
		const position = pin && rect ? { x: rect.x, y: rect.y } : {};
		const iconPath = !pin && process.platform !== "darwin" ? getAppWindowIconPath() : undefined;
		const win = new BrowserWindow({
			...(iconPath ? { icon: iconPath } : {}),
			width,
			height,
			...position,
			frame: false,
			show: false,
			alwaysOnTop: true,
			hasShadow: pin,
			skipTaskbar: true,
			resizable: false,
			enableLargerThanScreen: pin,
			transparent: !pin,
			backgroundColor: pin ? "#10131d" : "#00000000",
			webPreferences: {
				preload: path.join(here, "preload.mjs"),
				contextIsolation: true,
				nodeIntegration: false,
			},
		});
		win.setAlwaysOnTop(true, "screen-saver");
		let opacity = 1;
		let shadow = true;
		let toolbar: BrowserWindow | undefined;
		let toolbarState: PinToolbarState | undefined;
		let toolbarLoaded = false;
		let toolbarHeight = 60;
		let pinReady = false;
		const entry: Pin = {
			win,
			setVisible(visible) {
				if (win.isDestroyed()) return;
				if (!visible) {
					if (toolbar && !toolbar.isDestroyed()) toolbar.hide();
					if (win.isVisible()) win.hide();
				} else if (pinReady && !win.isVisible()) {
					win.showInactive();
					positionToolbar();
				}
			},
		};
		let textSize: { width: number; height: number } | undefined;

		function showPin() {
			if (!pin || pinReady || win.isDestroyed()) return;
			pinReady = true;
			entry.setVisible(groups.isVisible(entry));
		}

		function positionToolbar() {
			if (!toolbar || toolbar.isDestroyed() || !toolbarLoaded || !toolbarState?.visible) return;
			if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) {
				toolbar.hide();
				return;
			}
			const pinBounds = win.getBounds();
			const work = screen.getDisplayMatching(pinBounds).workArea;
			const width = Math.min(680, work.width);
			const height = Math.min(toolbarHeight, work.height);
			const bottom = pinBounds.y + pinBounds.height + 4;
			const top = pinBounds.y - height - 4;
			const y = bottom + height <= work.y + work.height ? bottom : top;
			const centeredX = pinBounds.x + Math.round((pinBounds.width - width) / 2);
			toolbar.setBounds({
				x: Math.max(work.x, Math.min(centeredX, work.x + work.width - width)),
				y: Math.max(work.y, Math.min(y, work.y + work.height - height)),
				width,
				height,
			});
			if (!toolbar.isVisible()) toolbar.showInactive();
		}

		function updateToolbar(state: PinToolbarState) {
			toolbarState = state.crop ? { ...state, visible: false } : state;
			if (!toolbarState.visible) {
				if (toolbar?.isFocused() && !win.isDestroyed()) win.focus();
				toolbar?.hide();
				return;
			}
			if (toolbar && !toolbar.isDestroyed()) {
				if (toolbarLoaded) toolbar.webContents.send("pin-toolbar-state", state);
				positionToolbar();
				return;
			}
			const child = new BrowserWindow({
				parent: win,
				frame: false,
				show: false,
				transparent: true,
				backgroundColor: "#00000000",
				resizable: false,
				movable: false,
				hasShadow: false,
				skipTaskbar: true,
				webPreferences: {
					preload: path.join(here, "preload.mjs"),
					contextIsolation: true,
					nodeIntegration: false,
				},
			});
			toolbar = child;
			const id = child.webContents.id;
			handlers.set(id, async (cmd) => {
				if (cmd.action === "init") return { toolbarState };
				if (cmd.action === "pin-toolbar-height") {
					const height = cmd.toolbarHeight;
					if (typeof height === "number" && Number.isFinite(height)) {
						toolbarHeight = Math.max(60, Math.min(600, Math.ceil(height)));
						positionToolbar();
					}
					return;
				}
				if (cmd.action === "pin-control" && cmd.control && !win.isDestroyed())
					win.webContents.send("pin-control", cmd.control);
			});
			child.webContents.once("did-finish-load", () => {
				toolbarLoaded = true;
				child.webContents.send("pin-toolbar-state", toolbarState);
				positionToolbar();
			});
			child.on("closed", () => {
				handlers.delete(id);
				toolbar = undefined;
				toolbarLoaded = false;
			});
			loadSnipWindow(child, "pin-toolbar");
		}

		function popupPinMenu() {
			const run = (value: PinAction) =>
				win.webContents.send("pin-control", { action: "run", value });
			const item = (label: string, action: PinAction): MenuItemConstructorOptions => ({
				label,
				click: () => run(action),
			});
			const zoom = (cmd: SnipCommand) => () => void handle(cmd);
			const dimensions = win.getContentBounds();
			const list = groups.listGroups();
			const shortcutLabel = (key?: string) => (key ? " (" + key + ")" : "");
			const groupMenu: MenuItemConstructorOptions[] = [
				{ label: "当前组 · " + list.find((g) => g.active)?.name, enabled: false },
				...list.map((g) => ({
					label: g.name + " (" + g.count + ")",
					type: "radio" as const,
					checked: g.active,
					click: () => applyGroups(groups.switchToGroup(g.id)),
				})),
				{ type: "separator" },
				{
					label: "移动到分组",
					submenu: [
						...list
							.filter((g) => !g.active)
							.map((g) => ({
								label: g.name,
								click: () => applyGroups(groups.movePinToGroup(entry, g.id)),
							})),
						{
							label: "新建分组并移入",
							click: () => {
								const { activeGroup } = groups.createGroup();
								applyGroups(groups.movePinToGroup(entry, activeGroup.id));
							},
						},
					],
				},
				{ label: "新建贴图组", click: () => applyGroups(groups.createGroup()) },
				{
					label: "切换下一组" + shortcutLabel(config.pinGroupShortcut),
					click: bindings.pinGroupShortcut,
				},
				{
					label: "隐藏 / 显示当前组" + shortcutLabel(config.pinToggleShortcut),
					click: bindings.pinToggleShortcut,
				},
				{
					label: "关闭当前组",
					click: () => {
						for (const item of groups.listPins(groups.activeGroupId)) item.win.close();
					},
				},
			];
			Menu.buildFromTemplate([
				{ label: "贴图组", submenu: groupMenu },
				item("复制图片", "copy"),
				item("图片另存为…", "save"),
				{ type: "separator" },
				item(toolbarState?.visible ? "隐藏工具栏" : "显示工具栏", "toolbar"),
				{
					label: "窗口阴影",
					type: "checkbox",
					checked: shadow,
					click: ({ checked }) => void handle({ action: "shadow", enabled: checked }),
				},
				{
					label: "缩放",
					submenu: [
						{ label: "重置贴图（原始大小和不透明度 100%）", click: zoom({ action: "reset" }) },
						{ label: "放大", click: zoom({ action: "scale", y: 1 }) },
						{ label: "缩小", click: zoom({ action: "scale", y: -1 }) },
						...[0.25, 0.5, 0.75, 1.5, 2, 3, 4].map((factor) => ({
							label: factor * 100 + "%",
							click: zoom({ action: "scale", zoom: factor }),
						})),
					],
				},
				{
					label: "图像处理",
					submenu: [
						item("裁剪", "crop"),
						item("水平翻转", "flipX"),
						item("垂直翻转", "flipY"),
						item("顺时针旋转 90°", "rotate"),
						item("提取文字", "ocr"),
						item("翻译", "translate"),
					],
				},
				{ type: "separator" },
				{ label: "关闭", click: () => win.close() },
				{ label: "关闭全部贴图", click: () => void handle({ action: "closeAll" }) },
				{ label: `${dimensions.width} × ${dimensions.height}`, enabled: false },
			]).popup({ window: win });
		}
		// Never use a rounded native window measurement as the next requested size.
		let size = { width, height };
		if (pin) {
			applyGroups(groups.addPin(entry));
		}
		function original(image: NativeImage) {
			const [x, y] = win.getPosition();
			const factor = screen.getDisplayNearestPoint({ x, y }).scaleFactor;
			const pixels = image.getSize();
			return {
				width: Math.max(1, Math.round(pixels.width / factor)),
				height: Math.max(1, Math.round(pixels.height / factor)),
			};
		}
		function resize(w: number, h: number) {
			size = { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
			win.setSize(size.width, size.height, false);
		}

		async function handle(cmd: SnipCommand) {
			const { action } = cmd;
			if (action === "init")
				return {
					state: {
						mode,
						image: pin ? shot?.image.toDataURL() : undefined,
						pinText: pin ? pinText : undefined,
						config:
							mode === "settings"
								? config
								: pin
									? {
											...defaults,
											pinOpacityGesture: config.pinOpacityGesture,
											pinCloseGesture: config.pinCloseGesture,
											pinResetGesture: config.pinResetGesture,
										}
									: undefined,
					},
				};
			if (action === "close") {
				win.close();
				return;
			}
			if (mode === "settings" && action === "models" && cmd.provider)
				return { models: await discoverModels(cmd.provider.base, cmd.provider.key, request) };
			if (mode === "settings" && action === "configure" && cmd.config) {
				configure(cmd.config);
				win.close();
				return;
			}
			if (pin && action === "replace" && cmd.image) {
				const image = decode(cmd.image);
				if (!shot && pinText) {
					const { width, height } = cmd.rect ?? original(image);
					const bounds = cursorRect(width, height);
					shot = { image, rect: bounds };
					pinText = undefined;
					textSize = { width, height };
					size = { width: bounds.width, height: bounds.height };
					win.setBounds(bounds, false);
				} else if (shot) {
					shot.image = image;
					textSize = undefined;
					const base = original(image);
					resize(base.width, base.height);
				}
				return { done: true };
			}
			if (!shot) return;
			if (action === "text-menu" && cmd.reader) return popupTextMenu(win, cmd.reader);
			if (action === "submit") return submit(win, cmd);
			if (pin) {
				switch (action) {
					case "pin-ready":
						showPin();
						return;
					case "pin-menu":
						popupPinMenu();
						return;
					case "pin-toolbar-state":
						if (cmd.toolbarState) updateToolbar(cmd.toolbarState);
						return;
					case "closeAll":
						for (const item of groups.listPins()) item.win.close();
						return;
					case "shadow":
						shadow = !!cmd.enabled;
						win.setHasShadow(shadow);
						return;
					case "move":
						// Electron setPosition may round-trip the native bounds on Windows.
						win.setBounds({ x: Math.round(cmd.x ?? 0), y: Math.round(cmd.y ?? 0), ...size }, false);
						return;
					case "resize": {
						const r = cmd.rect;
						if (!r || r.width < 1 || r.height < 1) return;
						size = { width: Math.round(r.width), height: Math.round(r.height) };
						win.setBounds({ x: Math.round(r.x), y: Math.round(r.y), ...size }, false);
						return;
					}
					case "opacity":
						opacity = Math.max(0.15, Math.min(1, opacity + (cmd.y ?? 0) * 0.05));
						win.setOpacity(opacity);
						return;
					case "reset": {
						const base = textSize ?? original(shot.image);
						opacity = 1;
						win.setOpacity(1);
						resize(base.width, base.height);
						return;
					}
					case "scale": {
						const base = textSize ?? original(shot.image);
						const scale = pinScale(cmd.zoom ?? (size.width / base.width) * 1.1 ** (cmd.y ?? 0));
						resize(base.width * scale, base.height * scale);
						return;
					}
				}
			}
			return output(win, cmd.image ? decode(cmd.image) : shot.image, action);
		}
		const id = win.webContents.id;
		handlers.set(id, handle);
		if (pin) {
			win.on("move", positionToolbar);
			win.on("resize", positionToolbar);
			win.on("show", positionToolbar);
			win.on("restore", positionToolbar);
			win.on("hide", positionToolbar);
			win.on("minimize", positionToolbar);
			win.on("focus", () => {
				positionToolbar();
				if (toolbar?.isVisible()) toolbar.moveTop();
			});
		}
		win.on("closed", () => {
			if (toolbar && !toolbar.isDestroyed()) toolbar.destroy();
			groups.removePin(entry);

			handlers.delete(id);
		});
		if (!pin) win.once("ready-to-show", () => win.show());
		loadSnipWindow(win, "snip");
	}
	function popupTextMenu(win: BrowserWindow, reader: NonNullable<SnipCommand["reader"]>) {
		return new Promise<{ selectAll: boolean }>((resolve) => {
			const { selected, source, translated } = reader;
			const items: MenuItemConstructorOptions[] = [
				{ label: "复制", enabled: !!selected, click: () => clipboard.writeText(selected) },
			];
			if (source) items.push({ label: "复制全部原文", click: () => clipboard.writeText(source) });
			if (translated)
				items.push({ label: "复制全部译文", click: () => clipboard.writeText(translated) });
			items.push({ label: "全选", click: () => resolve({ selectAll: true }) });
			Menu.buildFromTemplate(items).popup({
				window: win,
				callback: () => resolve({ selectAll: false }),
			});
		});
	}

	async function handleOverlay(overlay: Overlay, cmd: SnipCommand) {
		const current = session;
		if (cmd.action === "overlay-online") {
			overlay.online = true;
			if (current?.overlay === overlay) begin(current);
			return {};
		}
		if (!current || current.overlay !== overlay) return {};
		if (cmd.action === "close") {
			if (cmd.generation === current.generation) await finish();
			return {};
		}
		if (cmd.generation !== current.generation) return {};
		if (cmd.action === "overlay-painted") {
			revealOverlay(current);
			return {};
		}
		if (cmd.action === "text-menu" && cmd.reader) return popupTextMenu(overlay.win, cmd.reader);
		const rect = current.desktop;
		if (cmd.action === "pixel-sample") {
			if (typeof cmd.x !== "number" || typeof cmd.y !== "number") return {};
			const shots = await current.shots;
			if (current !== session) return {};
			return { patch: samplePixelPatch(shots, rect.x + cmd.x, rect.y + cmd.y) };
		}
		async function windowAt(x: number, y: number) {
			if (process.platform !== "win32") return null;
			const point = screen.dipToScreenPoint({ x, y });
			const hit = await probeWindowAt(point.x, point.y);
			return hit && current === session ? screen.screenToDipRect(null, hit) : null;
		}
		if (cmd.action === "window-at") {
			if (current.gesture || current.rect || current.hoverProbe) return {};
			const probe = windowAt(rect.x + (cmd.x ?? 0), rect.y + (cmd.y ?? 0));
			current.hoverProbe = probe;
			const hit = await probe.finally(() => {
				current.hoverProbe = undefined;
			});
			return hit ? { windowBounds: intersectRegion(hit, current.desktop) } : {};
		}

		function publish(active: Session, candidate: Rectangle | null, settled: boolean) {
			const valid = !!candidate && toolbarDisplay(candidate, active.displays) >= 0;
			active.rect = settled && !valid ? undefined : (candidate ?? undefined);
			active.composite = undefined;
			sendOverlay(active.overlay, {
				type: "selection",
				rect: active.rect ?? null,
				settled,
				toolbar: settled && valid,
			});
		}

		if (cmd.action === "selection-start" || cmd.action === "selection-gesture") {
			if (current.gesture) return {};
			const creating = cmd.action === "selection-start";
			if (creating === !!current.rect) return {};
			if (!creating && !/^(move|n|ne|e|se|s|sw|w|nw)$/.test(cmd.edge ?? "")) return {};
			current.gesture = {
				origin:
					cmd.x === undefined || cmd.y === undefined
						? screen.getCursorScreenPoint()
						: { x: Math.round(rect.x + cmd.x), y: Math.round(rect.y + cmd.y) },
				start: current.rect,
				edge: cmd.edge,
			};
			return {};
		}

		if (
			cmd.action === "selection-move" ||
			cmd.action === "selection-end" ||
			cmd.action === "selection-release"
		) {
			const gesture = current.gesture;
			if (!gesture) return {};
			const point = screen.getCursorScreenPoint();
			const { origin, start, edge } = gesture;
			const candidate =
				start && edge
					? adjust(start, current.desktop, edge, point.x - origin.x, point.y - origin.y)
					: intersectRegion(rectFrom(origin, point), current.desktop);
			if (cmd.action === "selection-move") {
				publish(current, candidate, false);
				return {};
			}
			let result = cmd.action === "selection-release" ? (start ?? null) : candidate;
			if (
				cmd.action === "selection-end" &&
				!start &&
				Math.abs(point.x - origin.x) < 8 &&
				Math.abs(point.y - origin.y) < 8
			) {
				await current.hoverProbe;
				if (session !== current || current.gesture !== gesture) return {};
				const hit = await windowAt(point.x, point.y);
				if (session !== current || current.gesture !== gesture) return {};
				result = hit ? intersectRegion(hit, current.desktop) : null;
			}
			current.gesture = undefined;
			if (start && (!result || toolbarDisplay(result, current.displays) < 0)) result = start;
			publish(current, result, true);
			return {};
		}
		const r = current.rect;
		if (!r || (current.gesture && cmd.action !== "selection-source")) return {};
		async function composite(active: Session, region: Rectangle) {
			if (active.composite?.rect !== region) {
				const shots = await active.shots;
				if (session !== active || active.rect !== region) throw Error("截屏区域已更改");
				active.composite = { rect: region, image: composeSnip(region, shots, active.scale) };
			}
			return active.composite.image;
		}
		if (cmd.action === "selection-source") {
			const image = await composite(current, r);
			return { frame: { ...image.getSize(), bitmap: image.toBitmap() } };
		}
		if (cmd.action === "submit") return submit(overlay.win, cmd);
		if (
			cmd.action !== "copy" &&
			cmd.action !== "save" &&
			cmd.action !== "pin" &&
			cmd.action !== "read"
		)
			return {};
		const image = cmd.image ? decode(cmd.image) : await composite(current, r);
		if (cmd.action === "pin") {
			// A translated card can be much larger than the selection. Preserve the
			// selection position for ordinary snips, including same-size ink edits.
			const pixels = image.getSize();
			const resized =
				cmd.image &&
				(pixels.width !== Math.round(r.width * current.scale) ||
					pixels.height !== Math.round(r.height * current.scale));
			const rect = resized ? cursorRect(pixels.width, pixels.height, true) : r;
			await finish();
			open("pin", { image, rect });
			return { done: true };
		}
		const result = await output(overlay.win, image, cmd.action);
		if (current === session && "done" in result && result.done) await finish();
		return result;
	}
	if (main())
		queueMicrotask(() => {
			if (main() && !session) prepareOverlay(virtualDesktopBounds());
		});
	ipcMain.handle("snip", async (event, cmd: SnipCommand) => {
		if (event.sender === main()?.webContents) {
			if (cmd.action === "start") start();
			if (cmd.action === "settings") open("settings");
			return {};
		}
		return (await handlers.get(event.sender.id)?.(cmd)) ?? {};
	});
}
