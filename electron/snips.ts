import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	app,
	BrowserWindow,
	clipboard,
	type Display,
	desktopCapturer,
	dialog,
	globalShortcut,
	ipcMain,
	Menu,
	type MenuItemConstructorOptions,
	type NativeImage,
	nativeImage,
	type Point,
	type Rectangle,
	safeStorage,
	screen,
} from "electron";
import { captureFrames, configureOverlay, windowCommand, windowHandle } from "./gdi";
import { intersectRegion } from "./regionIntersection";
import { getRegionPickerBounds } from "./regionPicker";
import { probeWindowAt, setWindowProbeOverlay } from "./regionWindowProbe";
import { composeSnip, type Shot } from "./snipComposite";
import {
	discoverModels,
	type PinAction,
	type PinToolbarState,
	type Preferences,
	pinScale,
	type SnipCommand,
	type SnipMode,
	type SnipOverlayEvent,
} from "./snipCore";
import { adjust, desktopBounds, rectFrom, toolbarDisplay } from "./snipGeometry";
import { engineFor, translateBatch } from "./snipTranslation";
import { recognize } from "./winOcr";

const here = path.dirname(fileURLToPath(import.meta.url));
export function registerSnips(config: Preferences, main: () => BrowserWindow | null) {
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
	if (fs.existsSync(file)) {
		try {
			const stored = JSON.parse(fs.readFileSync(file, "utf8"));
			Object.assign(config, {
				shortcut: stored.shortcut ?? config.shortcut,
				pinShortcut: stored.pinShortcut ?? config.pinShortcut,
				base: stored.base ?? config.base,
				engine: stored.engine,
				model: stored.model ?? config.model,
				key: reveal(stored.key),
				token: reveal(stored.token),
			});
		} catch {
			dialog.showErrorBox("截屏设置", "无法读取设置，已使用默认值");
		}
	}
	const exe =
		process.platform === "win32" && process.resourcesPath
			? path.join(process.resourcesPath, "snip-gdi.exe")
			: undefined;
	const helper = exe && fs.existsSync(exe) ? exe : undefined;
	let finishing = false;
	type Overlay = {
		physical?: Promise<Rectangle | undefined>;
		win: BrowserWindow;
		bounds: Rectangle;
		scale: number;
		online: boolean;
	};
	type ScreenShot = {
		rect: Rectangle;
		size: { width: number; height: number };
		image: NativeImage | (() => Promise<NativeImage>);
		rgba?: Buffer;
		overlay: Overlay;
		sent: boolean;
		painted: boolean;
	};
	type Session = {
		generation: number;
		autoPin: boolean;
		shots: ScreenShot[];
		selected?: Overlay;
		rect?: Rectangle;
		gesture?: { overlay: Overlay; origin: Point; start?: Rectangle; edge?: string };
		desktop: Rectangle;
		scale: number;
		hoverProbe?: Promise<Rectangle | null>;
		composite?: { rect: Rectangle; image: NativeImage };
		prevHwnd?: string;
		hud?: BrowserWindow;
		visible: boolean;
		timer: ReturnType<typeof setTimeout>;
	};
	const overlays = new Map<number, Overlay>();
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
		if (ended.visible) setWindowProbeOverlay(null);
		// Launch from the foreground process while the overlay still owns activation.
		finishing = true;
		if (helper && ended.prevHwnd) await windowCommand(helper, "restore", ended.prevHwnd);
		const windows = ended.shots.map(({ overlay }) => overlay);
		const focused = windows.find(({ win }) => !win.isDestroyed() && win.isFocused());
		for (const overlay of [
			...windows.filter((item) => item !== focused),
			...(focused ? [focused] : []),
		]) {
			if (overlay.win.isDestroyed()) continue;
			overlay.win.setOpacity(0);
			overlay.win.hide();
			sendOverlay(overlay, { type: "clear" });
		}
		if (helper && ended.prevHwnd) await windowCommand(helper, "redraw", ended.prevHwnd);
		finishing = false;
		if (ended.hud && !ended.hud.isDestroyed()) ended.hud.showInactive();
		ended.shots.length = 0;
		ended.composite = undefined;
	}

	function sendFrame(shot: ScreenShot, current: Session) {
		if (!shot.overlay.online || shot.sent) return;
		const bitmap =
			shot.rgba ?? (typeof shot.image === "function" ? undefined : shot.image.toBitmap());
		if (!bitmap) throw Error("Missing frame");
		shot.sent = true;
		const size = shot.size;
		sendOverlay(shot.overlay, {
			type: "frame",
			generation: current.generation,
			autoPin: current.autoPin,
			bounds: shot.rect,
			desktop: current.desktop,
			width: shot.rect.width,
			height: shot.rect.height,
			pixelWidth: size.width,
			pixelHeight: size.height,
			rgba: !!shot.rgba,
			bitmap,
		});
		shot.rgba = undefined;
	}

	function makeOverlay(display: Display) {
		const win = new BrowserWindow({
			...display.bounds,
			frame: false,
			show: false,
			transparent: true,
			hasShadow: false,
			resizable: false,
			movable: false,
			skipTaskbar: true,
			enableLargerThanScreen: true,
			fullscreenable: false,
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
		// Keep this alpha window in DWM composition over hardware video.
		win.setAlwaysOnTop(true, "pop-up-menu");
		win.setMenuBarVisibility(false);
		const id = win.webContents.id;
		const overlay = {
			physical: helper ? configureOverlay(helper, win) : undefined,
			win,
			bounds: { ...display.bounds },
			scale: display.scaleFactor,
			online: false,
		};
		win.on("closed", () => {
			handlers.delete(id);
			if (overlays.get(display.id) === overlay) overlays.delete(display.id);
			if (session?.shots.some((shot) => shot.overlay === overlay)) finish();
		});
		win.webContents.on("render-process-gone", () => win.destroy());
		handlers.set(id, (cmd) => handleOverlay(overlay, cmd));
		loadSnipWindow(win, "region-picker");
		return overlay;
	}

	function syncOverlays() {
		const displays = screen.getAllDisplays();
		for (const [id, overlay] of overlays) {
			const display = displays.find((item) => item.id === id);
			const bounds = display?.bounds;
			const old = overlay.bounds;
			if (
				!display ||
				!bounds ||
				display.scaleFactor !== overlay.scale ||
				bounds.x !== old.x ||
				bounds.y !== old.y ||
				bounds.width !== old.width ||
				bounds.height !== old.height
			) {
				overlay.win.destroy();
			}
		}
		return displays.map((display) => {
			const overlay = overlays.get(display.id) ?? makeOverlay(display);
			overlays.set(display.id, overlay);
			return { display, overlay };
		});
	}

	function pinShortcut() {
		const active = session?.selected;
		if (active && session?.visible) active.win.webContents.send("pin-selection");
		else start(true);
	}

	function prepareOverlays() {
		const mainWindow = main();
		if (mainWindow && mainWindow !== owner) {
			owner = mainWindow;
			mainWindow.once("closed", () => {
				if (owner !== mainWindow) return;
				owner = null;
				finish();
				for (const { win } of overlays.values()) win.destroy();
			});
		}
		return syncOverlays();
	}
	async function capture(pinImmediately: boolean) {
		if (session || finishing || getRegionPickerBounds()) return;
		const targets = prepareOverlays();
		if (!targets.length) return;
		const current: Session = {
			generation: ++generation,
			autoPin: pinImmediately,
			shots: [],
			desktop: desktopBounds(targets.map(({ overlay }) => overlay.bounds)),
			scale: 1,
			visible: false,
			timer: setTimeout(() => {
				finish();
				dialog.showErrorBox("截屏失败", "截屏预览加载超时");
			}, 10000),
		};
		session = current;
		try {
			const rects = helper
				? await Promise.all(
						targets.map(async ({ display, overlay }) => {
							return (await overlay.physical) ?? screen.dipToScreenRect(null, display.bounds);
						}),
					)
				: [];
			const frames = await captureFrames(helper, rects);
			const sources = frames
				? []
				: await desktopCapturer.getSources({
						types: ["screen"],
						thumbnailSize: {
							width: Math.max(
								...targets.map(({ display }) =>
									Math.round(display.bounds.width * display.scaleFactor),
								),
							),
							height: Math.max(
								...targets.map(({ display }) =>
									Math.round(display.bounds.height * display.scaleFactor),
								),
							),
						},
					});
			if (session !== current) return;
			if (getRegionPickerBounds()) {
				finish();
				return;
			}
			current.shots = targets.map(({ display, overlay }, index) => {
				const frame = frames?.[index];
				if (frame) {
					const { width, height, bitmap, rgba, complete } = frame;
					const size = { width, height };
					async function image() {
						if (!(await complete)) throw Error("GDI editing frame incomplete");
						return nativeImage.createFromBitmap(bitmap, size);
					}
					return { image, size, rgba, rect: overlay.bounds, overlay, sent: false, painted: false };
				}
				const source =
					sources.find((item) => item.display_id === String(display.id)) ??
					(targets.length === 1 && sources.length === 1 ? sources[0] : undefined);
				if (!source || source.thumbnail.isEmpty()) throw Error("无法获取屏幕，请检查录屏权限");
				return {
					image: source.thumbnail,
					size: source.thumbnail.getSize(),
					rect: overlay.bounds,
					overlay,
					sent: false,
					painted: false,
				};
			});
			current.scale = Math.max(
				...current.shots.flatMap(({ size, rect }) => {
					return [size.width / rect.width, size.height / rect.height];
				}),
			);
			for (const shot of current.shots) sendFrame(shot, current);
		} catch (error) {
			if (session !== current) return;
			finish();
			throw error;
		}
	}
	function start(pinImmediately = false) {
		void capture(pinImmediately).catch((error) => dialog.showErrorBox("截屏失败", String(error)));
	}
	function bind(shortcut: string, callback: () => void = start) {
		try {
			return (
				Boolean(shortcut) &&
				!globalShortcut.isRegistered(shortcut) &&
				globalShortcut.register(shortcut, callback)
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
	function configure(next: Preferences) {
		if (next.base) {
			const url = new URL(next.base);
			if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
				throw Error("请填写 HTTPS 地址");
		}
		const data = JSON.stringify({ ...next, key: protect(next.key), token: protect(next.token) });
		const changed = next.shortcut !== config.shortcut;
		if (changed && !bind(next.shortcut)) throw Error("快捷键无效或已被占用");
		const pinChanged = next.pinShortcut !== config.pinShortcut;
		let registered = false;
		try {
			if (pinChanged) registered = bind(next.pinShortcut, pinShortcut);
			if (pinChanged && !registered) throw Error("贴图快捷键无效或已被占用");
			fs.writeFileSync(file, data, { mode: 0o600 });
		} catch (error) {
			if (registered) globalShortcut.unregister(next.pinShortcut);
			if (changed) globalShortcut.unregister(next.shortcut);
			throw error;
		}
		if (changed && config.shortcut) globalShortcut.unregister(config.shortcut);
		if (pinChanged && config.pinShortcut) globalShortcut.unregister(config.pinShortcut);
		Object.assign(config, next);
	}
	async function submit(win: BrowserWindow, cmd: SnipCommand) {
		if (cmd.engine === "ai" && (!config.base || !config.model))
			throw Error("请先在截屏设置中配置 AI 接口和模型");
		if (cmd.engine && cmd.engine !== config.engine) configure({ ...config, engine: cmd.engine });
		const engine = engineFor(config);
		const id = cmd.requestId;
		const results = await translateBatch(cmd.batch ?? [cmd.text ?? ""], config, (results) => {
			if (id && !win.isDestroyed()) win.webContents.send("snip-progress", { id, results, engine });
		});
		return { results, text: results.join("\n"), engine };
	}
	const pins = new Set<BrowserWindow>();
	function decode(url: string) {
		if (!url.startsWith("data:image/png;base64,")) throw Error("需要 PNG 图片");
		const image = nativeImage.createFromDataURL(url);
		if (image.isEmpty()) throw Error("无法解码图片");
		return image;
	}
	async function output(win: BrowserWindow, image: NativeImage, action: SnipCommand["action"]) {
		if (action === "read")
			return { ...(await recognize(image.toPNG())), engine: engineFor(config) };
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
	function open(mode: SnipMode, shot?: Shot) {
		const pin = mode === "pin";
		const rect = shot?.rect;
		const width = pin && rect ? rect.width : 480;
		const height = pin && rect ? rect.height : 620;
		const position = pin && rect ? { x: rect.x, y: rect.y } : {};
		const win = new BrowserWindow({
			width,
			height,
			...position,
			frame: false,
			show: false,
			alwaysOnTop: true,
			hasShadow: true,
			skipTaskbar: true,
			resizable: false,
			enableLargerThanScreen: pin,
			backgroundColor: "#17202d",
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

		function positionToolbar() {
			if (!toolbar || toolbar.isDestroyed() || !toolbarLoaded || !toolbarState?.visible) return;
			if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) {
				toolbar.hide();
				return;
			}
			const pinBounds = win.getBounds();
			const work = screen.getDisplayMatching(pinBounds).workArea;
			const width = Math.min(740, work.width);
			const height = 94;
			const bottom = pinBounds.y + pinBounds.height + 4;
			const top = pinBounds.y - height - 4;
			const y = bottom + height <= work.y + work.height ? bottom : top;
			toolbar.setBounds({
				x: Math.max(work.x, Math.min(pinBounds.x, work.x + work.width - width)),
				y: Math.max(work.y, Math.min(y, work.y + work.height - height)),
				width,
				height,
			});
			if (!toolbar.isVisible()) toolbar.showInactive();
		}

		function updateToolbar(state: PinToolbarState) {
			toolbarState = state;
			if (!state.visible) {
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
			Menu.buildFromTemplate([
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
						{ label: "重置大小 (100%)", click: zoom({ action: "reset" }) },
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
		if (pin) pins.add(win);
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
						config: mode === "settings" ? config : undefined,
					},
				};
			if (action === "close") {
				win.close();
				return;
			}
			if (mode === "settings" && action === "models" && cmd.provider)
				return { models: await discoverModels(cmd.provider.base, cmd.provider.key) };
			if (mode === "settings" && action === "configure" && cmd.config) {
				configure(cmd.config);
				win.close();
				return;
			}
			if (!shot) return;
			if (action === "text-menu" && cmd.reader) return popupTextMenu(win, cmd.reader);
			if (action === "submit") return submit(win, cmd);
			if (pin) {
				switch (action) {
					case "pin-menu":
						popupPinMenu();
						return;
					case "pin-toolbar-state":
						if (cmd.toolbarState) updateToolbar(cmd.toolbarState);
						return;
					case "closeAll":
						for (const item of pins) item.close();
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
					case "reset":
					case "scale": {
						const base = original(shot.image);
						const scale =
							action === "reset"
								? 1
								: pinScale(cmd.zoom ?? (size.width / base.width) * 1.1 ** (cmd.y ?? 0));
						resize(base.width * scale, base.height * scale);
						return;
					}
					case "replace": {
						if (!cmd.image) return;
						shot.image = decode(cmd.image);
						const base = original(shot.image);
						resize(base.width, base.height);
						return { done: true };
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
			pins.delete(win);
			handlers.delete(id);
		});
		win.once("ready-to-show", () => win.show());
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
		const shot = current?.shots.find((item) => item.overlay === overlay);
		if (cmd.action === "overlay-online") {
			overlay.online = true;
			if (shot && current && !current.visible) sendFrame(shot, current);
			return {};
		}
		if (!shot || !current) return {};
		if (cmd.action === "frame-ready") {
			if (cmd.generation !== current.generation || current.visible || shot.painted || !shot.sent)
				return {};
			shot.painted = true;
			if (current.shots.every((item) => item.painted)) {
				if (getRegionPickerBounds()) {
					finish();
					return {};
				}
				clearTimeout(current.timer);
				if (helper) {
					const prev = await windowCommand(helper, "foreground");
					if (current !== session) return {};
					const own = current.shots.map((item) => windowHandle(item.overlay.win));
					if (owner && !owner.isDestroyed()) own.push(windowHandle(owner));
					if (prev && prev !== "0" && !own.includes(prev)) current.prevHwnd = prev;
				}
				const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
				const focused = overlays.get(cursor.id) ?? overlay;
				if (process.platform === "win32") {
					const hwnd = focused.win.getNativeWindowHandle();
					setWindowProbeOverlay(
						hwnd.length >= 8 ? Number(hwnd.readBigUInt64LE()) : hwnd.readUInt32LE(),
					);
				}
				current.visible = true;
				for (const {
					overlay: { win },
				} of current.shots) {
					win.setOpacity(0);
					win.showInactive();
					win.setOpacity(1);
				}
				if (
					owner?.webContents.getURL().includes("windowType=hud-overlay") &&
					owner.isVisible() &&
					!owner.isMinimized()
				) {
					current.hud = owner;
					owner.hide();
				}
				focused.win.focus();
			}
			return {};
		}
		if (cmd.action === "close") {
			if (cmd.generation === current.generation) await finish();
			return {};
		}
		if (!current.visible || cmd.generation !== current.generation) return {};
		if (cmd.action === "text-menu" && cmd.reader) return popupTextMenu(overlay.win, cmd.reader);
		const { rect } = shot;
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
			const index = candidate
				? toolbarDisplay(
						candidate,
						active.shots.map((item) => item.rect),
					)
				: -1;
			active.rect = settled && index < 0 ? undefined : (candidate ?? undefined);
			active.selected = settled ? active.shots[index]?.overlay : undefined;
			if (active.composite?.rect !== active.rect) active.composite = undefined;
			for (const item of active.shots) {
				sendOverlay(item.overlay, {
					type: "selection",
					rect: active.rect ?? null,
					settled,
					toolbar: active.selected === item.overlay,
				});
			}
		}

		if (cmd.action === "selection-start" || cmd.action === "selection-gesture") {
			if (current.gesture) return {};
			const creating = cmd.action === "selection-start";
			if (creating === !!current.rect) return {};
			if (!creating && !/^(move|n|ne|e|se|s|sw|w|nw)$/.test(cmd.edge ?? "")) return {};
			current.gesture = {
				overlay,
				origin:
					cmd.x === undefined || cmd.y === undefined
						? screen.getCursorScreenPoint()
						: { x: Math.round(rect.x + cmd.x), y: Math.round(rect.y + cmd.y) },
				start: current.rect,
				edge: cmd.edge,
			};
			if (creating) {
				for (const item of current.shots) {
					if (item.overlay !== overlay) sendOverlay(item.overlay, { type: "lock", locked: true });
				}
			}
			return {};
		}

		if (
			cmd.action === "selection-move" ||
			cmd.action === "selection-end" ||
			cmd.action === "selection-release"
		) {
			const gesture = current.gesture;
			if (gesture?.overlay !== overlay) return {};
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
			if (
				start &&
				(!result ||
					toolbarDisplay(
						result,
						current.shots.map((item) => item.rect),
					) < 0)
			)
				result = start;
			publish(current, result, true);
			return {};
		}
		const r = current.rect;
		if (!r || current.gesture) return {};
		if (cmd.action === "ink" && cmd.ink) {
			for (const item of current.shots) {
				if (item.overlay !== overlay) sendOverlay(item.overlay, { type: "ink", ink: cmd.ink });
			}
			return {};
		}
		if (cmd.action === "ink-preview") {
			for (const item of current.shots) {
				if (item.overlay !== overlay)
					sendOverlay(item.overlay, { type: "ink-preview", mark: cmd.mark ?? null });
			}
			return {};
		}
		async function composite(active: Session, region: Rectangle) {
			if (active.composite?.rect !== region) {
				const shots: Shot[] = [];
				for (const item of active.shots) {
					if (!intersectRegion(item.rect, region)) continue;
					if (typeof item.image === "function") item.image = await item.image();
					shots.push({ rect: item.rect, image: item.image });
				}
				if (session !== active) throw Error("截屏已结束");
				active.composite = { rect: region, image: composeSnip(region, shots, active.scale) };
			}
			return active.composite.image;
		}
		if (cmd.action === "selection-source") {
			const image = await composite(current, r);
			return { frame: { ...image.getSize(), bitmap: image.toBitmap() } };
		}
		if (!current.selected) return {};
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
			await finish();
			open("pin", { image, rect: r });
			return { done: true };
		}
		const result = await output(overlay.win, image, cmd.action);
		if (current === session && "done" in result && result.done) await finish();
		return result;
	}

	// Register IPC before loading the hidden renderers so their online handshake is safe.
	if (process.platform === "win32" && main())
		queueMicrotask(() => {
			if (main() && !session) prepareOverlays();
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
