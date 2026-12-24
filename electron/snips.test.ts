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
	decoded: {
		toDataURL: () => "data:image/png;base64,fixture",
		isEmpty: () => false,
		getSize: () => ({ width: 825, height: 366 }),
	},
	shortcuts: new Map<string, () => void>(),
	crop: vi.fn(() => "frozen crop"),
	copy: vi.fn(),
	capture: vi.fn(),
	fetch: vi.fn(),
	handle: vi.fn(),
	buildMenu: vi.fn(),
	popup: vi.fn(),
}));

class TestWindow {
	static instances: TestWindow[] = [];
	webContents = { id: TestWindow.instances.length + 1, send: vi.fn(), on: vi.fn() };
	on = vi.fn();
	once = vi.fn();
	close = vi.fn();
	loadURL = vi.fn(async () => undefined);
	loadFile = vi.fn(async () => undefined);
	setAlwaysOnTop = vi.fn();
	setMenuBarVisibility = vi.fn();
	isDestroyed = () => false;
	setOpacity = vi.fn();
	visible = false;
	show = vi.fn(() => {
		this.visible = true;
	});
	showInactive = vi.fn(() => {
		this.visible = true;
	});
	isVisible = vi.fn(() => this.visible);
	hookWindowMessage = vi.fn();
	setContentProtection = vi.fn();
	focus = vi.fn();
	isFocused = () => this.focus.mock.calls.length > 0;
	hide = vi.fn(() => {
		this.visible = false;
	});
	getNativeWindowHandle = () => Buffer.alloc(8);
	getPosition = () => [-500, 0];
	getContentBounds = () => ({ x: -500, y: 0, width: 550, height: 244 });
	getBounds = () => ({ x: -800, y: 0, width: 2720, height: 1080 });
	setBounds = mocks.bounds;
	setSize = mocks.size;

	constructor(readonly options: Record<string, unknown>) {
		TestWindow.instances.push(this);
	}
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.shortcuts.clear();
	mocks.cursor = { x: 400, y: 300 };
	TestWindow.instances = [];
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	vi.spyOn(gdi, "snipGdiHelperPath").mockReturnValue(undefined);
});
afterEach(() => {
	vi.mocked(gdi.snipGdiHelperPath).mockRestore();
	vi.unstubAllGlobals();
});

vi.mock("electron", () => ({
	app: { getPath: () => "/unused" },
	get BrowserWindow() {
		return TestWindow;
	},
	Menu: { buildFromTemplate: mocks.buildMenu },
	nativeImage: { createFromDataURL: () => mocks.decoded },
	net: { fetch: mocks.fetch },
	screen: {
		dipToScreenRect: (_: null, rect: unknown) => rect,
		getCursorScreenPoint: () => mocks.cursor,
		getDisplayNearestPoint: (point: { x: number }) => (point.x < 0 ? secondary : primary),
		getAllDisplays: () => [secondary, primary],
	},
	desktopCapturer: { getSources: mocks.capture },
	clipboard: { writeImage: mocks.copy, writeText: mocks.copy },
	globalShortcut: {
		isRegistered: (key: string) => mocks.shortcuts.has(key),
		unregister: (key: string) => mocks.shortcuts.delete(key),
		register: (key: string, callback: () => void) => {
			mocks.shortcuts.set(key, callback);
			return true;
		},
	},
	ipcMain: { handle: mocks.handle },
}));
vi.mock("./regionPicker", () => ({
	getRegionPickerBounds: () => null,
	virtualDesktopBounds: () => ({ x: -800, y: 0, width: 2720, height: 1080 }),
}));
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
	const [first] = TestWindow.instances;
	await invoke(first.webContents, { action: "overlay-online" });
	return { first, toPNG };
}

it("reveals once at 120 ms if the hidden renderer misses the paint deadline", async () => {
	vi.useFakeTimers();
	try {
		const { first } = await capture();
		first.isVisible.mockReturnValueOnce(false);
		vi.advanceTimersByTime(119);
		expect(first.setOpacity.mock.calls).toEqual([[0]]);
		expect(first.show).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(first.show).toHaveBeenCalledOnce();
		await invoke(first.webContents, { action: "overlay-painted", generation: 1 });
		expect(first.focus).toHaveBeenCalledOnce();
		await invoke(first.webContents, { action: "close", generation: 1 });
	} finally {
		vi.useRealTimers();
	}
});

it("uses Electron networking for translation to respect the system proxy", async () => {
	const fallback = vi.fn();
	vi.stubGlobal("fetch", fallback);
	mocks.fetch.mockResolvedValueOnce(Response.json([[["你好"]]]));
	const { first } = await capture();
	await invoke(first.webContents, { action: "selection-start", generation: 1 });
	mocks.cursor = { x: 600, y: 400 };
	await invoke(first.webContents, { action: "selection-end", generation: 1 });
	const result = await invoke(first.webContents, {
		action: "submit",
		generation: 1,
		text: "hello",
	});
	expect(mocks.fetch).toHaveBeenCalledWith(
		expect.stringContaining("https://translate.googleapis.com/"),
		expect.objectContaining({ method: "POST" }),
	);
	expect(fallback).not.toHaveBeenCalled();
	expect(result).toMatchObject({ text: "你好" });
});

it("shows one transparent desktop and crops the secondary at its own scale", async () => {
	const { first, toPNG } = await capture();
	expect(first.options).toMatchObject({
		x: -800,
		y: 0,
		width: 2720,
		height: 1080,
		frame: false,
		movable: false,
		resizable: false,
		skipTaskbar: true,
		enableLargerThanScreen: true,
		roundedCorners: false,
		alwaysOnTop: true,
		webPreferences: { backgroundThrottling: false },
		show: false,
		opacity: 0,
		transparent: true,
		backgroundColor: "#00000000",
		hasShadow: false,
	});
	expect(first.setAlwaysOnTop).toHaveBeenCalledWith(true, "screen-saver");
	expect(first.setContentProtection).not.toHaveBeenCalled();
	expect(mocks.capture).toHaveBeenCalledWith({
		types: ["screen"],
		thumbnailSize: { width: 1920, height: 1080 },
	});
	expect(first.webContents.send).toHaveBeenCalledWith(
		"snip-overlay",
		expect.objectContaining({
			type: "begin",
			generation: 1,
			nativeBackdrop: false,
			guideShortcut: "G",
			eyedropperShortcut: "C",
		}),
	);
	expect(toPNG).not.toHaveBeenCalled();
	// Only makeOverlay sets the initial bounds. begin must preserve the warmed surface.
	expect(first.setBounds).toHaveBeenCalledOnce();
	expect(first.setBounds).toHaveBeenCalledWith({ x: -800, y: 0, width: 2720, height: 1080 }, false);
	expect(first.showInactive).toHaveBeenCalledOnce();
	expect(first.setOpacity.mock.invocationCallOrder[0]).toBeLessThan(
		first.showInactive.mock.invocationCallOrder[0],
	);
	expect(first.show).not.toHaveBeenCalled();
	await invoke(first.webContents, { action: "overlay-painted", generation: 0 });
	expect(first.setOpacity.mock.calls).toEqual([[0]]);
	expect(first.focus).not.toHaveBeenCalled();
	await invoke(first.webContents, { action: "overlay-painted", generation: 1 });
	expect(first.show).not.toHaveBeenCalled();
	expect(first.setOpacity.mock.calls).toEqual([[0], [1]]);
	expect(first.setOpacity.mock.invocationCallOrder[1]).toBeLessThan(
		first.focus.mock.invocationCallOrder[0],
	);
	expect(first.focus).toHaveBeenCalledOnce();
	mocks.cursor = { x: -780, y: 10 };
	await invoke(first.webContents, { action: "selection-start", generation: 1 });
	mocks.cursor = { x: -580, y: 110 };
	await invoke(first.webContents, { action: "selection-end", generation: 1 });
	mocks.shortcuts.get("F3")?.();
	expect(first.webContents.send).toHaveBeenCalledWith("pin-selection");
	await invoke(first.webContents, { action: "copy", generation: 0 });
	expect(mocks.copy).not.toHaveBeenCalled();
	await invoke(first.webContents, { action: "copy", generation: 1 });
	expect(mocks.crop).toHaveBeenCalledWith({ x: 30, y: 15, width: 300, height: 150 });
	expect(mocks.copy).toHaveBeenCalledWith("frozen crop");
	expect(first.setOpacity.mock.calls).toEqual([[0], [1], [0]]);
	expect(first.setOpacity.mock.invocationCallOrder[2]).toBeLessThan(
		first.hide.mock.invocationCallOrder[0],
	);
	expect(first.hide).toHaveBeenCalledOnce();

	mocks.shortcuts.get("F1")?.();
	await vi.waitFor(() =>
		expect(first.webContents.send).toHaveBeenCalledWith(
			"snip-overlay",
			expect.objectContaining({ type: "begin", generation: 2 }),
		),
	);
	expect(TestWindow.instances).toHaveLength(1);
	// No paint acknowledgement for the second capture. The fallback must reveal it.
	await vi.waitFor(() => expect(first.focus).toHaveBeenCalledTimes(2));
	expect(first.showInactive).toHaveBeenCalledTimes(2);
	expect(first.setOpacity.mock.calls).toEqual([[0], [1], [0], [0], [1]]);
	await invoke(first.webContents, { action: "close", generation: 2 });
	expect(first.hide).toHaveBeenCalledTimes(2);
});

it("locks pin size during repeated moves and resets to the source at 150% scale", async () => {
	const { first } = await capture();
	mocks.cursor = { x: -780, y: 20 };
	await invoke(first.webContents, { action: "selection-start", generation: 1 });
	mocks.cursor = { x: -230, y: 264 };
	await invoke(first.webContents, { action: "selection-end", generation: 1 });
	const image = "data:image/png;base64,fixture";
	const rect = { x: 20, y: 20, width: 550, height: 244 };
	await invoke(first.webContents, { action: "pin", image, generation: 1 });
	const send = (cmd: SnipCommand) => invoke(TestWindow.instances[1].webContents, cmd);
	await send({ action: "resize", rect: { ...rect, width: 551, height: 245 } });
	for (let x = 0; x < 30; x++) {
		await send({ action: "move", x, y: 100 });
		expect(mocks.bounds).toHaveBeenLastCalledWith({ x, y: 100, width: 551, height: 245 }, false);
	}
	await send({ action: "scale", zoom: 2 });
	expect(mocks.size).toHaveBeenLastCalledWith(1100, 488, false);
	expect(await send({ action: "init" })).toMatchObject({
		state: {
			config: {
				pinOpacityGesture: "ctrl+wheel",
				pinCloseGesture: "dblclick",
				pinResetGesture: "middle",
			},
		},
	});
	const pinWindow = TestWindow.instances[1];
	await send({ action: "opacity", y: -4 });
	expect(pinWindow.setOpacity).toHaveBeenLastCalledWith(0.8);
	await send({ action: "reset" });
	expect(pinWindow.setOpacity).toHaveBeenLastCalledWith(1);
	await send({ action: "opacity", y: -1 });
	expect(pinWindow.setOpacity).toHaveBeenLastCalledWith(0.95);
	expect(mocks.size).toHaveBeenLastCalledWith(550, 244, false);
	await send({ action: "copy" });
	expect(mocks.copy).toHaveBeenLastCalledWith(mocks.decoded);
	mocks.buildMenu.mockReturnValue({ popup: mocks.popup });
	await send({ action: "pin-menu" });
	const pin = TestWindow.instances[1];
	mocks.shortcuts.get("CommandOrControl+F3")?.();
	await send({ action: "pin-ready" });
	expect(pin.visible).toBe(false);
	mocks.shortcuts.get("CommandOrControl+F3")?.();
	expect(pin.showInactive).toHaveBeenCalledOnce();
	mocks.shortcuts.get("Shift+F3")?.();
	expect(pin.visible).toBe(false);
	mocks.shortcuts.get("Shift+F3")?.();
	expect(pin.visible).toBe(true);
	expect(mocks.popup).toHaveBeenCalledWith({ window: expect.any(Object) });
	expect(mocks.buildMenu).toHaveBeenCalledWith(
		expect.arrayContaining([
			expect.objectContaining({ label: "贴图组", submenu: expect.any(Array) }),
			expect.objectContaining({ label: "图像处理", submenu: expect.any(Array) }),
			expect.objectContaining({ label: "缩放", submenu: expect.any(Array) }),
			{ label: "550 × 244", enabled: false },
		]),
	);
});

it("drags and moves a global selection across displays", async () => {
	const { first } = await capture();
	async function command(window: TestWindow, action: SnipCommand["action"], edge?: string) {
		await invoke(window.webContents, { action, generation: 1, edge });
	}
	mocks.cursor = { x: -100, y: 50 };
	await command(first, "selection-start");
	mocks.cursor = { x: 200, y: 250 };
	await command(first, "selection-move");
	const rect = { x: -100, y: 50, width: 300, height: 200 };
	expect(first.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
		type: "selection",
		rect,
		settled: false,
		toolbar: false,
	});
	await command(first, "selection-end");
	expect(first.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
		type: "selection",
		rect,
		settled: true,
		toolbar: true,
	});
	await command(first, "selection-gesture", "move");
	mocks.cursor = { x: -100, y: 250 };
	await command(first, "selection-end");
	expect(first.webContents.send).toHaveBeenLastCalledWith("snip-overlay", {
		type: "selection",
		rect: { ...rect, x: -400 },
		settled: true,
		toolbar: true,
	});
	await command(first, "close");
});

it("shows on native READY before editing pixels arrive and closes the backdrop on exit", async () => {
	vi.mocked(gdi.snipGdiHelperPath).mockReturnValue("/resources/snip-gdi.exe");
	const exists = vi.spyOn(fs, "existsSync").mockImplementation((file) => {
		return String(file).endsWith("snip-gdi.exe");
	});
	const configure = vi.spyOn(gdi, "configureOverlay").mockResolvedValue(primary.bounds);
	let release!: () => void;
	const close = vi.fn();
	const frames = vi.spyOn(gdi, "captureFrames").mockReturnValue({
		ready: new Promise<boolean>((resolve) => {
			release = () => resolve(true);
		}),
		frames: new Promise(() => undefined),
		close,
	});
	const command = vi.spyOn(gdi, "windowCommand").mockResolvedValue("0");
	try {
		const { first } = await capture();
		expect(configure).not.toHaveBeenCalled();
		expect(frames).toHaveBeenCalledOnce();
		expect(first.showInactive).not.toHaveBeenCalled();
		release();
		await vi.waitFor(() => expect(first.focus).toHaveBeenCalledOnce());
		expect(first.showInactive).toHaveBeenCalledOnce();
		expect(first.webContents.send).toHaveBeenCalledWith(
			"snip-overlay",
			expect.objectContaining({ type: "begin", nativeBackdrop: true }),
		);
		expect(mocks.capture).not.toHaveBeenCalled();
		expect(close).not.toHaveBeenCalled();
		expect(frames.mock.invocationCallOrder[0]).toBeLessThan(
			first.showInactive.mock.invocationCallOrder[0],
		);
		expect(first.setOpacity.mock.calls).toEqual([[0], [1]]);
		const [message, activate] = first.hookWindowMessage.mock.calls[0];
		expect(message).toBe(6);
		activate(Buffer.from([1, 0]), Buffer.from([123, 0, 0, 0]));
		await invoke(first.webContents, { action: "close", generation: 1 });
		expect(command.mock.calls.map((args) => args.slice(1))).toEqual([
			["notransition", "0"],
			["foreground"],
			["restore", "123"],
			["redraw", "123"],
		]);
		const [, before, restore, redraw] = command.mock.invocationCallOrder;
		expect(before).toBeLessThan(first.showInactive.mock.invocationCallOrder[0]);
		expect(close).toHaveBeenCalledOnce();
		expect(first.hide.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]);
		expect(close.mock.invocationCallOrder[0]).toBeLessThan(restore);
		expect(restore).toBeLessThan(redraw);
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
	const { first } = await capture();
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

it("prewarms a hidden window before F1 and reuses the ready renderer", async () => {
	const owner = {
		once: vi.fn(),
		webContents: { getURL: () => "" },
	} as unknown as Electron.BrowserWindow;
	registerSnips({ ...defaults }, () => owner);
	await Promise.resolve();
	expect(TestWindow.instances).toHaveLength(1);
	const [win] = TestWindow.instances;
	await invoke(win.webContents, { action: "overlay-online" });
	expect(win.show).not.toHaveBeenCalled();
	mocks.capture.mockReturnValueOnce(new Promise(() => undefined));
	mocks.shortcuts.get("F1")?.();
	expect(TestWindow.instances).toHaveLength(1);
	expect(win.show).not.toHaveBeenCalled();
	expect(win.webContents.send).not.toHaveBeenCalledWith(
		"snip-overlay",
		expect.objectContaining({ type: "begin" }),
	);
	await invoke(win.webContents, { action: "close", generation: 1 });
	expect(win.webContents.send).toHaveBeenLastCalledWith("snip-overlay", { type: "clear" });
});

it("rolls back partial registrations, saves friendly names and supports disabled group keys", async () => {
	const owner = {
		once: vi.fn(),
		webContents: { id: 99, getURL: () => "" },
	} as unknown as Electron.BrowserWindow;
	const config = { ...defaults };
	const save = vi.spyOn(fs, "writeFileSync").mockImplementation(() => undefined);
	try {
		registerSnips(config, () => owner);
		await Promise.resolve();
		await mocks.handle.mock.calls[0][1]({ sender: owner.webContents }, { action: "settings" });
		const win = TestWindow.instances[TestWindow.instances.length - 1];
		const configure = (pinGroupShortcut: string, pinToggleShortcut: string) =>
			invoke(win.webContents, {
				action: "configure",
				config: {
					...config,
					pinGroupShortcut,
					pinOpacityGesture: "none",
					pinCloseGesture: "ctrl+w",
					pinResetGesture: "ctrl+0",
					pinToggleShortcut,
					guideShortcut: "Alt+G",
					eyedropperShortcut: "F2",
				},
			});
		await expect(configure("Ctrl+F4", "F1")).rejects.toThrow("占用");
		expect(mocks.shortcuts.has("CommandOrControl+F4")).toBe(false);
		expect(mocks.shortcuts.has("CommandOrControl+F3")).toBe(true);
		expect(save).not.toHaveBeenCalled();
		save.mockImplementationOnce(() => {
			throw Error("disk");
		});
		await expect(configure("Ctrl+F4", "")).rejects.toThrow("disk");
		expect(mocks.shortcuts.has("CommandOrControl+F4")).toBe(false);
		expect(mocks.shortcuts.has("Shift+F3")).toBe(true);
		await configure("Ctrl+F4", "");
		expect(mocks.shortcuts.has("Shift+F3")).toBe(false);
		expect(mocks.shortcuts.has("CommandOrControl+F4")).toBe(true);
		expect(JSON.parse(String(save.mock.calls[1][1]))).toMatchObject({
			pinGroupShortcut: "Ctrl+F4",
			pinOpacityGesture: "none",
			pinCloseGesture: "ctrl+w",
			pinResetGesture: "ctrl+0",
			pinToggleShortcut: "",
			guideShortcut: "Alt+G",
			eyedropperShortcut: "F2",
		});
	} finally {
		save.mockRestore();
	}
});
