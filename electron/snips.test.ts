import fs from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as gdi from "./gdi";
import { defaults, type SnipCommand } from "./snipCore";
import { registerSnips } from "./snips";

const secondary = { id: 1, bounds: { x: -800, y: 0, width: 800, height: 600 }, scaleFactor: 1.5 };
const primary = { id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };

const mocks = vi.hoisted(() => ({
	bounds: vi.fn(),
	cursor: { x: 400, y: 300 },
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
	setOpacity = vi.fn();
	showInactive = vi.fn();
	focus = vi.fn();
	isFocused = () => this.focus.mock.calls.length > 0;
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
	mocks.cursor = { x: 400, y: 300 };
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
		getCursorScreenPoint: () => mocks.cursor,
		getDisplayNearestPoint: (point: { x: number }) => (point.x < 0 ? secondary : primary),
		getAllDisplays: () => [secondary, primary],
	},
	desktopCapturer: { getSources: mocks.capture },
	clipboard: { writeImage: mocks.copy, writeText: mocks.copy },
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
		transparent: true,
		backgroundColor: "#00000000",
		hasShadow: false,
		fullscreenable: false,
	});
	expect(first.options).toMatchObject(primary.bounds);
	expect(first.setAlwaysOnTop).toHaveBeenCalledWith(true, "pop-up-menu");
	expect(second.setAlwaysOnTop).toHaveBeenCalledWith(true, "pop-up-menu");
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
	mocks.cursor = { x: -780, y: 10 };
	await invoke(second.webContents, { action: "selection-start", generation: 1 });
	mocks.cursor = { x: -580, y: 110 };
	await invoke(second.webContents, { action: "selection-end", generation: 1 });
	expect(first.webContents.send).toHaveBeenCalledWith("snip-overlay", {
		type: "lock",
		locked: true,
	});
	mocks.shortcuts.get("F3")?.();
	expect(second.webContents.send).toHaveBeenCalledWith("pin-selection");
	await invoke(first.webContents, { action: "copy", generation: 0 });
	expect(mocks.copy).not.toHaveBeenCalled();
	await invoke(second.webContents, { action: "copy", generation: 1 });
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
	mocks.cursor = { x: -780, y: 20 };
	await invoke(second.webContents, { action: "selection-start", generation: 1 });
	mocks.cursor = { x: -230, y: 264 };
	await invoke(second.webContents, { action: "selection-end", generation: 1 });
	const image = "data:image/png;base64,fixture";
	const rect = { x: 20, y: 20, width: 550, height: 244 };
	await invoke(second.webContents, { action: "pin", image, generation: 1 });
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

it("broadcasts a global rectangle while dragging and moves the toolbar across displays", async () => {
	const { second, first } = await capture();
	async function command(window: TestWindow, action: SnipCommand["action"], edge?: string) {
		await invoke(window.webContents, { action, generation: 1, edge });
	}
	await command(second, "frame-ready");
	await command(first, "frame-ready");
	mocks.cursor = { x: -100, y: 50 };
	await command(second, "selection-start");
	mocks.cursor = { x: 200, y: 250 };
	await command(second, "selection-move");
	const rect = { x: -100, y: 50, width: 300, height: 200 };
	for (const window of [first, second]) {
		expect(window.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
			type: "selection",
			rect,
			settled: false,
			toolbar: false,
		});
	}
	await command(second, "selection-end");
	expect(first.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
		type: "selection",
		rect,
		settled: true,
		toolbar: true,
	});
	const ink = {
		history: [[]],
		index: 0,
		tool: "brush",
		color: "#ff4949",
		width: 4,
		fontSize: 20,
		font: "system",
		bold: false,
	} as const;
	const shared = { ...ink, history: [[]] };
	await invoke(first.webContents, { action: "ink", generation: 1, ink: shared });
	expect(second.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
		type: "ink",
		ink: shared,
	});
	await command(first, "selection-gesture", "move");
	mocks.cursor = { x: -100, y: 250 };
	await command(first, "selection-end");
	expect(second.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
		type: "selection",
		rect: { ...rect, x: -400 },
		settled: true,
		toolbar: true,
	});
	await command(first, "close");
});

it("restores foreground before hiding both overlays and redraws afterwards", async () => {
	vi.stubGlobal("process", Object.create(process, { resourcesPath: { value: "/resources" } }));
	const exists = vi.spyOn(fs, "existsSync").mockImplementation((file) => {
		return String(file).endsWith("snip-gdi.exe");
	});
	const configure = vi.spyOn(gdi, "configureOverlay").mockResolvedValue(primary.bounds);
	const frames = vi.spyOn(gdi, "captureFrames").mockResolvedValue(undefined);
	const command = vi.spyOn(gdi, "windowCommand").mockResolvedValue("123");
	try {
		const { first, second } = await capture();
		await vi.waitFor(() => expect(first.webContents.send).toHaveBeenCalled());
		expect(configure).toHaveBeenCalledTimes(2);
		await invoke(first.webContents, { action: "frame-ready", generation: 1 });
		await invoke(second.webContents, { action: "frame-ready", generation: 1 });
		await invoke(first.webContents, { action: "close", generation: 1 });
		expect(command.mock.calls.map((args) => args.slice(1))).toEqual([
			["foreground"],
			["restore", "123"],
			["redraw", "123"],
		]);
		const [before, restore, redraw] = command.mock.invocationCallOrder;
		for (const win of [first, second]) {
			expect(win.setOpacity.mock.calls).toEqual([[0], [1], [0]]);
			const [invisible, reveal, conceal] = win.setOpacity.mock.invocationCallOrder;
			const [show] = win.showInactive.mock.invocationCallOrder;
			expect(invisible).toBeLessThan(show);
			expect(show).toBeLessThan(reveal);
			expect(reveal).toBeLessThan(conceal);
			expect(conceal).toBeLessThan(win.hide.mock.invocationCallOrder[0]);
			expect(before).toBeLessThan(win.showInactive.mock.invocationCallOrder[0]);
			expect(restore).toBeLessThan(win.hide.mock.invocationCallOrder[0]);
			expect(redraw).toBeGreaterThan(win.hide.mock.invocationCallOrder[0]);
		}
	} finally {
		command.mockRestore();
		frames.mockRestore();
		configure.mockRestore();
		exists.mockRestore();
	}
});

it.each([
	"",
	"译文",
])("copies reader text without ending capture (translation: %s)", async (translated) => {
	const { first, second } = await capture();
	await vi.waitFor(() => expect(first.webContents.send).toHaveBeenCalled());
	for (const win of [first, second])
		await invoke(win.webContents, { action: "frame-ready", generation: 1 });
	mocks.buildMenu.mockReturnValue({ popup: mocks.popup });
	const reply = invoke(first.webContents, {
		action: "text-menu",
		generation: 1,
		reader: { selected: "原", source: "原文", translated },
	});
	expect(mocks.popup).toHaveBeenCalledWith(expect.objectContaining({ window: first }));
	const items = mocks.buildMenu.mock.calls[0][0];
	expect(items.map((item: { label: string }) => item.label)).toEqual([
		"复制",
		"复制全部原文",
		...(translated ? ["复制全部译文"] : []),
		"全选",
	]);
	for (const item of items) item.click();
	expect(mocks.copy.mock.calls).toEqual([["原"], ["原文"], ...(translated ? [[translated]] : [])]);
	await expect(reply).resolves.toEqual({ selectAll: true });
	expect(first.hide).not.toHaveBeenCalled();
	await invoke(first.webContents, { action: "close", generation: 1 });
});
