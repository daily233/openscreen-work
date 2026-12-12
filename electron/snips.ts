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
	type NativeImage,
	type Rectangle,
	safeStorage,
	screen,
} from "electron";
import { activePicker, getRegionPickerBounds, openRegionPicker } from "./regionPicker";
import { type Preferences, pinScale, type SnipCommand, type SnipMode, translate } from "./snipCore";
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
			Object.assign(config, stored, { key: reveal(stored.key), token: reveal(stored.token) });
		} catch {
			dialog.showErrorBox("截屏设置", "无法读取设置，已使用默认值");
		}
	}
	let picking = false;
	let autoPin = false;
	let frozen: Shot[] = [];
	function pinShortcut() {
		const picker = activePicker();
		if (picker && frozen.length) picker.webContents.send("pin-selection");
		else start(true);
	}
	async function capture(pinImmediately: boolean) {
		if (picking || getRegionPickerBounds()) return;
		picking = true;
		const hud = main();
		const hide = hud?.isVisible() && hud.webContents.getURL().includes("windowType=hud-overlay");
		try {
			if (hide) hud?.hide();
			const displays = screen.getAllDisplays();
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
					(displays.length === 1 ? sources[0] : undefined);
				if (!source || source.thumbnail.isEmpty()) throw Error("无法获取屏幕，请检查录屏权限");
				return { image: source.thumbnail, rect: d.bounds };
			});
			autoPin = pinImmediately;
			await openRegionPicker("snip");
		} finally {
			picking = false;
			frozen = [];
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
		for (const value of [next.base, next.mirror]) {
			if (!value) continue;
			const url = new URL(value);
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
	function open(mode: SnipMode, shot?: Shot) {
		const pin = mode === "pin";
		const rect = shot?.rect;
		const width = pin && rect ? rect.width : 480;
		const height = pin && rect ? rect.height : mode === "settings" ? 620 : 452;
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
		let scale = 1,
			opacity = 1;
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
			if (mode === "settings" && action === "configure" && cmd.config) {
				configure(cmd.config);
				win.close();
				return;
			}
			if (!shot) return;
			if (action === "read") return { text: await recognize(shot.image.toPNG()) };
			if (action === "submit") return { text: await translate(cmd.text ?? "", config) };
			if (pin) {
				if (action === "move") {
					win.setPosition(Math.round(cmd.x ?? 0), Math.round(cmd.y ?? 0));
					return;
				}
				if (action === "opacity") {
					opacity = Math.max(0.15, Math.min(1, opacity + (cmd.y ?? 0) * 0.05));
					win.setOpacity(opacity);
					return;
				}
				if (action === "scale" || action === "reset") {
					scale = action === "reset" ? 1 : pinScale(scale * 1.1 ** (cmd.y ?? 0));
					win.setSize(Math.round(width * scale), Math.round(height * scale));
					return;
				}
			}
			if (action === "copy") clipboard.writeImage(shot.image);
			else if (action === "save") {
				const { filePath } = await dialog.showSaveDialog(win, {
					defaultPath: "截图-" + Date.now() + ".png",
					filters: [{ name: "PNG", extensions: ["png"] }],
				});
				if (!filePath) return;
				await fs.promises.writeFile(filePath, shot.image.toPNG());
			} else if (action === "pin" || action === "ocr" || action === "translate") open(action, shot);
			else return;
		}
		const id = win.webContents.id;
		handlers.set(id, handle);
		win.on("closed", () => handlers.delete(id));
		win.once("ready-to-show", () => win.show());
		if (pin)
			win.webContents.on("context-menu", () => {
				const items: [string, SnipCommand["action"]][] = [
					["复制图片", "copy"],
					["保存图片", "save"],
					["提取文字", "ocr"],
					["翻译", "translate"],
					["重置大小", "reset"],
					["关闭", "close"],
				];
				Menu.buildFromTemplate(
					items.map(([label, action]) => ({
						label,
						click: () =>
							void handle({ action }).catch((e) => dialog.showErrorBox(label, String(e))),
					})),
				).popup({ window: win });
			});
		const query = { windowType: "snip" };
		if (process.env.VITE_DEV_SERVER_URL)
			void win.loadURL(process.env.VITE_DEV_SERVER_URL + "?windowType=snip");
		else void win.loadFile(path.join(here, "../dist/index.html"), { query });
	}
	ipcMain.handle("snip", async (event, cmd: SnipCommand) => {
		const picker = activePicker();
		const desktop = getRegionPickerBounds();
		if (picker && desktop && event.sender === picker.webContents && frozen.length) {
			const frames = frozen.map(({ rect, image }) => ({
				...rect,
				x: rect.x - desktop.x,
				y: rect.y - desktop.y,
				image,
			}));
			if (cmd.action === "init")
				return {
					autoPin,
					frames: frames.map(({ image, ...rect }) => ({ ...rect, url: image.toDataURL() })),
				};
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
			const image = frame.image.crop({
				x,
				y,
				width: Math.min(size.width - x, Math.max(1, Math.round(r.width * sx))),
				height: Math.min(size.height - y, Math.max(1, Math.round(r.height * sy))),
			});
			const rect = { ...r, x: r.x + desktop.x, y: r.y + desktop.y };
			switch (cmd.action) {
				case "read":
					return { text: await recognize(image.toPNG()) };

				case "copy":
					clipboard.writeImage(image);
					break;
				case "save": {
					const { filePath } = await dialog.showSaveDialog(picker, {
						defaultPath: "截图-" + Date.now() + ".png",
						filters: [{ name: "PNG", extensions: ["png"] }],
					});
					if (!filePath) return {};
					await fs.promises.writeFile(filePath, image.toPNG());
					break;
				}
				case "pin":
				case "ocr":
					open(cmd.action, { image, rect });
					break;
				default:
					return {};
			}
			return { done: true };
		}
		if (event.sender === main()?.webContents) {
			if (cmd.action === "start") start();
			if (cmd.action === "settings") open("settings");
			return {};
		}
		return (await handlers.get(event.sender.id)?.(cmd)) ?? {};
	});
}
