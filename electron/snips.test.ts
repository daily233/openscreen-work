import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaults, type SnipCommand } from "./snipCore";
import { registerSnips } from "./snips";

const secondary = { id: 1, bounds: { x: -800, y: 0, width: 800, height: 600 }, scaleFactor: 1.5 };
const primary = { id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };

const mocks = vi.hoisted(() => ({
	bounds: vi.fn(),
	size: vi.fn(),
	decoded: { isEmpty: () => false, getSize: () => ({ width: 825, height: 366 }) },
	shortcuts: new Map<string, () => void>(),
	crop: vi.fn(() => "frozen crop"),
	copy: vi.fn(),
	capture: vi.fn(),
	handle: vi.fn(),
	buildMenu: vi.fn(),
	popup: vi.fn(),
}));

class TestWindow {
	static instances: TestWindow[] = [];
	webContents = { id: TestWindow.instances.length + 1, send: vi.fn(), on: vi.fn() };
	on = vi.fn();
	once = vi.fn();
	loadURL = vi.fn(async () => undefined);
	loadFile = vi.fn(async () => undefined);
	setAlwaysOnTop = vi.fn();
	setMenuBarVisibility = vi.fn();
	isDestroyed = () => false;
	showInactive = vi.fn();
	focus = vi.fn();
	hide = vi.fn();
	getNativeWindowHandle = () => Buffer.alloc(8);
	getPosition = () => [-500, 0];
	getContentBounds = () => ({ x: -500, y: 0, width: 550, height: 244 });
	setBounds = mocks.bounds;
	setSize = mocks.size;

	constructor(readonly options: Record<string, unknown>) {
		TestWindow.instances.push(this);
	}
}

beforeEach(() => {
	vi.clearAllMocks();
	TestWindow.instances = [];
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
});
afterEach(() => vi.unstubAllGlobals());

vi.mock("electron", () => ({
	app: { getPath: () => "/unused" },
	get BrowserWindow() {
		return TestWindow;
	},
	Menu: { buildFromTemplate: mocks.buildMenu },
	nativeImage: { createFromDataURL: () => mocks.decoded },
	screen: {
		getCursorScreenPoint: () => ({ x: 400, y: 300 }),
		getDisplayNearestPoint: (point: { x: number }) => (point.x < 0 ? secondary : primary),
		getAllDisplays: () => [secondary, primary],
	},
	desktopCapturer: { getSources: mocks.capture },
	clipboard: { writeImage: mocks.copy },
	globalShortcut: {
		isRegistered: () => false,
		register: (key: string, callback: () => void) => {
			mocks.shortcuts.set(key, callback);
			return true;
		},
	},
	ipcMain: { handle: mocks.handle },
}));
vi.mock("./regionPicker", () => ({ getRegionPickerBounds: () => null }));
vi.mock("./regionWindowProbe", () => ({
	probeWindowAt: vi.fn(),
	setWindowProbeOverlay: vi.fn(),
}));

const invoke = (sender: TestWindow["webContents"], cmd: SnipCommand) =>
	mocks.handle.mock.calls[0][1]({ sender }, cmd);

async function capture() {
	const toPNG = vi.fn();
	const bitmap = Buffer.from([1, 2, 3, 255]);
	const thumbnail = (width: number, height: number) => ({
		isEmpty: () => false,
		getSize: () => ({ width, height }),
		crop: mocks.crop,
		toBitmap: () => bitmap,
		toPNG,
	});
	mocks.capture.mockResolvedValue([
		{ display_id: "2", thumbnail: thumbnail(1920, 1080) },
		{ display_id: "1", thumbnail: thumbnail(1200, 900) },
	]);
	registerSnips({ ...defaults }, () => null);
	mocks.shortcuts.get("F1")?.();
	const [second, first] = TestWindow.instances;
	await invoke(second.webContents, { action: "overlay-online" });
	await invoke(first.webContents, { action: "overlay-online" });
	return { second, first, toPNG };
}

it("paints both displays before showing either and crops the secondary at its own scale", async () => {
	const { second, first, toPNG } = await capture();
	expect(second.options).toMatchObject({
		...secondary.bounds,
		show: false,
		transparent: false,
		fullscreenable: false,
	});
	expect(first.options).toMatchObject(primary.bounds);
	expect(mocks.capture).toHaveBeenCalledWith({
		types: ["screen"],
		thumbnailSize: { width: 1920, height: 1080 },
	});
	expect(second.webContents.send).toHaveBeenCalledWith(
		"snip-overlay",
		expect.objectContaining({
			type: "frame",
			pixelWidth: 1200,
			bitmap: Buffer.from([1, 2, 3, 255]),
		}),
	);
	expect(toPNG).not.toHaveBeenCalled();
	await invoke(second.webContents, { action: "frame-ready", generation: 1 });
	await invoke(first.webContents, { action: "frame-ready", generation: 0 });
	expect(second.showInactive).not.toHaveBeenCalled();
	expect(first.showInactive).not.toHaveBeenCalled();
	await invoke(first.webContents, { action: "frame-ready", generation: 1 });
	expect(second.showInactive).toHaveBeenCalledOnce();
	expect(first.showInactive).toHaveBeenCalledOnce();
	expect(first.focus).toHaveBeenCalledOnce();
	await invoke(second.webContents, { action: "selection-start", generation: 1 });
	expect(first.webContents.send).toHaveBeenCalledWith("snip-overlay", {
		type: "lock",
		locked: true,
	});
	mocks.shortcuts.get("F3")?.();
	expect(second.webContents.send).toHaveBeenCalledWith("pin-selection");
	const rect = { x: 20, y: 10, width: 200, height: 100 };
	await invoke(first.webContents, { action: "copy", rect });
	expect(mocks.copy).not.toHaveBeenCalled();
	await invoke(second.webContents, { action: "copy", rect });
	expect(mocks.crop).toHaveBeenCalledWith({ x: 30, y: 15, width: 300, height: 150 });
	expect(mocks.copy).toHaveBeenCalledWith("frozen crop");
	expect(second.hide).toHaveBeenCalledOnce();
	expect(first.hide).toHaveBeenCalledOnce();

	mocks.shortcuts.get("F1")?.();
	await vi.waitFor(() =>
		expect(second.webContents.send).toHaveBeenCalledWith(
			"snip-overlay",
			expect.objectContaining({ type: "frame", generation: 2 }),
		),
	);
	expect(TestWindow.instances).toHaveLength(2);
	await invoke(first.webContents, { action: "close", generation: 2 });
	expect(first.hide).toHaveBeenCalledTimes(2);
});

it("locks pin size during repeated moves and resets to the source at 150% scale", async () => {
	const { second, first } = await capture();
	await invoke(second.webContents, { action: "frame-ready", generation: 1 });
	await invoke(first.webContents, { action: "frame-ready", generation: 1 });
	await invoke(second.webContents, { action: "selection-start", generation: 1 });
	const image = "data:image/png;base64,fixture";
	const rect = { x: 20, y: 20, width: 550, height: 244 };
	await invoke(second.webContents, { action: "pin", image, rect });
	const send = (cmd: SnipCommand) => invoke(TestWindow.instances[2].webContents, cmd);
	await send({ action: "resize", rect: { ...rect, width: 551, height: 245 } });
	for (let x = 0; x < 30; x++) {
		await send({ action: "move", x, y: 100 });
		expect(mocks.bounds).toHaveBeenLastCalledWith({ x, y: 100, width: 551, height: 245 }, false);
	}
	await send({ action: "scale", zoom: 2 });
	expect(mocks.size).toHaveBeenLastCalledWith(1100, 488, false);
	await send({ action: "reset" });
	expect(mocks.size).toHaveBeenLastCalledWith(550, 244, false);
	await send({ action: "copy" });
	expect(mocks.copy).toHaveBeenLastCalledWith(mocks.decoded);
	mocks.buildMenu.mockReturnValue({ popup: mocks.popup });
	await send({ action: "pin-menu" });
	expect(mocks.popup).toHaveBeenCalledWith({ window: expect.any(Object) });
	expect(mocks.buildMenu).toHaveBeenCalledWith(
		expect.arrayContaining([
			expect.objectContaining({ label: "图像处理", submenu: expect.any(Array) }),
			expect.objectContaining({ label: "缩放", submenu: expect.any(Array) }),
			{ label: "550 × 244", enabled: false },
		]),
	);
});
