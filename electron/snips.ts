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
	type Rectangle,
	safeStorage,
	screen,
} from "electron";
import {
	activePicker,
	getRegionPickerBounds,
	getRegionPickerGeneration,
	openRegionPicker,
	showSnipPicker,
} from "./regionPicker";
import {
	discoverModels,
	type PinAction,
	type PinToolbarState,
	type Preferences,
	pinScale,
	type SnipCommand,
	type SnipMode,
	translate,
} from "./snipCore";
import { recognize } from "./winOcr";

const here = path.dirname(fileURLToPath(import.meta.url));
type Shot = { image: NativeImage; rect: Rectangle };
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
				model: stored.model ?? config.model,
				key: reveal(stored.key),
				token: reveal(stored.token),
			});
		} catch {
			dialog.showErrorBox("截屏设置", "无法读取设置，已使用默认值");
		}
	}
	let picking = false;
	let autoPin = false;
	let frameReady = false;
	let frozen: Shot[] = [];
	function pinShortcut() {
		const picker = activePicker();
		if (picker && frameReady) picker.webContents.send("pin-selection");
		else start(true);
	}
	async function capture(pinImmediately: boolean) {
		if (picking || getRegionPickerBounds()) return;
		picking = true;
		const hud = main();
		const hide = hud?.isVisible() && hud.webContents.getURL().includes("windowType=hud-overlay");
		try {
			if (hide) hud?.hide();
			// A Windows HWND has one DPI. Use the display under the cursor so a
			// mixed-DPI virtual desktop cannot stretch the frozen frame.
			const target =
				process.platform === "win32"
					? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
					: undefined;
			const displays = target ? [target] : screen.getAllDisplays();
			const sources = await desktopCapturer.getSources({
				types: ["screen"],
				thumbnailSize: {
					width: Math.max(...displays.map((d) => Math.round(d.bounds.width * d.scaleFactor))),
					height: Math.max(...displays.map((d) => Math.round(d.bounds.height * d.scaleFactor))),
				},
			});
			if (getRegionPickerBounds()) return;
			frozen = displays.map((d) => {
				const source =
					sources.find((s) => s.display_id === String(d.id)) ??
					(sources.length === 1 ? sources[0] : undefined);
				if (!source || source.thumbnail.isEmpty()) throw Error("无法获取屏幕，请检查录屏权限");
				return { image: source.thumbnail, rect: d.bounds };
			});
			autoPin = pinImmediately;
			if (target) await openRegionPicker("snip", target.bounds);
			else await openRegionPicker("snip");
		} finally {
			picking = false;
			frozen = [];
			frameReady = false;
			autoPin = false;
			if (hide && hud && !hud.isDestroyed()) hud.showInactive();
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
	const pins = new Set<BrowserWindow>();
	function decode(url: string) {
		if (!url.startsWith("data:image/png;base64,")) throw Error("需要 PNG 图片");
		const image = nativeImage.createFromDataURL(url);
		if (image.isEmpty()) throw Error("无法解码图片");
		return image;
	}
	async function output(win: BrowserWindow, image: NativeImage, action: SnipCommand["action"]) {
		if (action === "read") return recognize(image.toPNG());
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
	function loadSnipWindow(win: BrowserWindow, type: "snip" | "pin-toolbar") {
		if (process.env.VITE_DEV_SERVER_URL)
			void win.loadURL(process.env.VITE_DEV_SERVER_URL + "?windowType=" + type);
		else void win.loadFile(path.join(here, "../dist/index.html"), { query: { windowType: type } });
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
			if (action === "submit") return { text: await translate(cmd.text ?? "", config) };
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
	ipcMain.handle("snip", async (event, cmd: SnipCommand) => {
		const picker = activePicker();
		const desktop = getRegionPickerBounds();
		if (picker && desktop && event.sender === picker.webContents && frozen.length) {
			if (cmd.action === "frame-ready") {
				frameReady = showSnipPicker(cmd.generation ?? -1) || frameReady;
				return {};
			}
			const frames = frozen.map(({ rect, image }) => ({
				...rect,
				x: rect.x - desktop.x,
				y: rect.y - desktop.y,
				image,
			}));
			if (cmd.action === "init")
				return {
					autoPin,
					generation: getRegionPickerGeneration(),
					frames: frames.map(({ image, ...rect }) => ({ ...rect, png: image.toPNG() })),
				};
			if (!frameReady) return {};
			if (cmd.action === "submit") return { text: await translate(cmd.text ?? "", config) };
			const r = cmd.rect;
			if (!r) return {};
			const frame = frames.find(
				(f) =>
					r.x >= f.x &&
					r.y >= f.y &&
					r.x + r.width <= f.x + f.width &&
					r.y + r.height <= f.y + f.height,
			);
			if (!frame || r.width < 1 || r.height < 1) throw Error("请选择单个显示器内的区域");
			const size = frame.image.getSize();
			const sx = size.width / frame.width,
				sy = size.height / frame.height;
			const x = Math.floor((r.x - frame.x) * sx),
				y = Math.floor((r.y - frame.y) * sy);
			const image = cmd.image
				? decode(cmd.image)
				: frame.image.crop({
						x,
						y,
						width: Math.min(size.width - x, Math.max(1, Math.round(r.width * sx))),
						height: Math.min(size.height - y, Math.max(1, Math.round(r.height * sy))),
					});
			const rect = { ...r, x: r.x + desktop.x, y: r.y + desktop.y };
			if (cmd.action === "pin") {
				open("pin", { image, rect });
				return { done: true };
			}
			return output(picker, image, cmd.action);
		}
		if (event.sender === main()?.webContents) {
			if (cmd.action === "start") start();
			if (cmd.action === "settings") open("settings");
			return {};
		}
		return (await handlers.get(event.sender.id)?.(cmd)) ?? {};
	});
}
