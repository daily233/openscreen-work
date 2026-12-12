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
import { getRegionPickerBounds, openRegionPicker } from "./regionPicker";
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
	async function capture() {
		if (picking || getRegionPickerBounds()) return;
		picking = true;
		const hud = main();
		const hide = hud?.isVisible() && hud.webContents.getURL().includes("windowType=hud-overlay");
		try {
			if (hide && hud) hud.hide();
			const selection = await openRegionPicker("snip");
			if (!selection) return;
			await new Promise((resolve) => setTimeout(resolve, 100));
			const display = screen.getAllDisplays().find((d) => d.id === selection.displayId);
			if (!display) throw Error("显示器已断开");
			const bounds = display.bounds;
			const rect =
				process.platform === "win32" ? screen.screenToDipRect(null, selection) : selection;
			const sources = await desktopCapturer.getSources({
				types: ["screen"],
				thumbnailSize: {
					width: Math.round(bounds.width * display.scaleFactor),
					height: Math.round(bounds.height * display.scaleFactor),
				},
			});
			const source =
				sources.find((s) => s.display_id === String(display.id)) ??
				(sources.length === 1 ? sources[0] : null);
			if (!source || source.thumbnail.isEmpty()) throw Error("无法获取屏幕，请检查录屏权限");
			const size = source.thumbnail.getSize();
			const sx = size.width / bounds.width,
				sy = size.height / bounds.height;
			const x = Math.max(0, Math.round((rect.x - bounds.x) * sx)),
				y = Math.max(0, Math.round((rect.y - bounds.y) * sy));
			const image = source.thumbnail.crop({
				x,
				y,
				width: Math.min(size.width - x, Math.round(rect.width * sx)),
				height: Math.min(size.height - y, Math.round(rect.height * sy)),
			});
			open("toolbar", { image, rect });
		} finally {
			picking = false;
			if (hide && hud && !hud.isDestroyed()) hud.showInactive();
		}
	}
	function start() {
		void capture().catch((error) => dialog.showErrorBox("截屏失败", String(error)));
	}
	function bind(shortcut: string) {
		try {
			return (
				Boolean(shortcut) &&
				!globalShortcut.isRegistered(shortcut) &&
				globalShortcut.register(shortcut, start)
			);
		} catch {
			return false;
		}
	}
	if (!bind(config.shortcut)) {
		config.shortcut = bind("Alt+Shift+A") ? "Alt+Shift+A" : "";
		dialog.showErrorBox("截屏快捷键", "快捷键被占用或无效，请在截屏设置中确认");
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
		try {
			fs.writeFileSync(file, data, { mode: 0o600 });
		} catch (error) {
			if (changed) globalShortcut.unregister(next.shortcut);
			throw error;
		}
		if (changed && config.shortcut) globalShortcut.unregister(config.shortcut);
		Object.assign(config, next);
	}
	function open(mode: SnipMode, shot?: Shot) {
		const pin = mode === "pin",
			toolbar = mode === "toolbar";
		const rect = shot?.rect;
		const width = pin && rect ? rect.width : toolbar ? 398 : 480;
		const height = pin && rect ? rect.height : toolbar ? 52 : mode === "settings" ? 600 : 452;
		const area = screen.getDisplayNearestPoint(rect ?? screen.getCursorScreenPoint()).workArea;
		const position =
			rect && (toolbar || pin)
				? {
						x: pin
							? rect.x
							: Math.max(
									area.x,
									Math.min(rect.x + rect.width - width, area.x + area.width - width),
								),
						y: pin
							? rect.y
							: Math.max(area.y, Math.min(rect.y + rect.height + 6, area.y + area.height - height)),
					}
				: {};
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
			if (toolbar) win.close();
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
		if (event.sender === main()?.webContents) {
			if (cmd.action === "start") start();
			if (cmd.action === "settings") open("settings");
			return {};
		}
		return (await handlers.get(event.sender.id)?.(cmd)) ?? {};
	});
}
