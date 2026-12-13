import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaults, type SnipCommand } from "./snipCore";
import { registerSnips } from "./snips";

const target = { id: 1, bounds: { x: -800, y: 0, width: 800, height: 600 }, scaleFactor: 1.5 };

beforeEach(() =>
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } })),
);
afterEach(() => vi.unstubAllGlobals());

const mocks = vi.hoisted(() => ({
	bounds: vi.fn(),
	size: vi.fn(),
	decoded: { isEmpty: () => false, getSize: () => ({ width: 825, height: 366 }) },
	shortcuts: new Map<string, () => void>(),
	sender: { send: vi.fn() },
	crop: vi.fn(() => "frozen crop"),
	copy: vi.fn(),
	capture: vi.fn(),
	open: vi.fn(),
	handle: vi.fn(),
	buildMenu: vi.fn(),
	popup: vi.fn(),
}));
vi.mock("electron", () => ({
	app: { getPath: () => "/unused" },
	BrowserWindow: class {
		webContents = { id: 11 };
		on = vi.fn();
		once = vi.fn();
		loadURL = vi.fn();
		loadFile = vi.fn();
		setAlwaysOnTop = vi.fn();
		getPosition = () => [-500, 0];
		getContentBounds = () => ({ x: -500, y: 0, width: 550, height: 244 });
		setBounds = mocks.bounds;
		setSize = mocks.size;
	},
	Menu: { buildFromTemplate: mocks.buildMenu },
	nativeImage: { createFromDataURL: () => mocks.decoded },
	screen: {
		getCursorScreenPoint: () => ({ x: -400, y: 300 }),
		getDisplayNearestPoint: () => target,
		getAllDisplays: () => [target],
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
vi.mock("./regionPicker", () => ({
	activePicker: () => ({ webContents: mocks.sender }),
	getRegionPickerBounds: () =>
		mocks.open.mock.calls.length ? { x: -800, y: 0, width: 800, height: 600 } : null,
	openRegionPicker: mocks.open,
	getRegionPickerGeneration: () => 1,
	showSnipPicker: (generation: number) => generation === 1,
}));
it("freezes before opening the picker and copies the original pixels at display scale", async () => {
	let finish: () => void = () => undefined;
	const picker = new Promise<null>((resolve) => {
		finish = () => resolve(null);
	});
	mocks.open.mockReturnValue(picker);
	mocks.capture.mockResolvedValue([
		{
			display_id: "1",
			thumbnail: {
				isEmpty: () => false,
				getSize: () => ({ width: 1200, height: 900 }),
				crop: mocks.crop,
				toPNG: () => Buffer.from("still"),
			},
		},
	]);
	registerSnips({ ...defaults }, () => null);
	const invoke = (cmd: SnipCommand) => mocks.handle.mock.calls[0][1]({ sender: mocks.sender }, cmd);
	mocks.shortcuts.get("F1")?.();
	await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledWith("snip", target.bounds));
	expect(mocks.capture).toHaveBeenCalledBefore(mocks.open);
	expect(mocks.capture).toHaveBeenCalledWith({
		types: ["screen"],
		thumbnailSize: { width: 1200, height: 900 },
	});
	expect(await invoke({ action: "init" })).toMatchObject({
		autoPin: false,
		generation: 1,
		frames: [{ x: 0, png: Buffer.from("still") }],
	});
	await invoke({ action: "frame-ready", generation: 0 });
	mocks.shortcuts.get("F3")?.();
	expect(mocks.sender.send).not.toHaveBeenCalled();
	await invoke({ action: "frame-ready", generation: 1 });
	mocks.shortcuts.get("F3")?.();
	expect(mocks.sender.send).toHaveBeenCalledWith("pin-selection");
	await invoke({ action: "copy", rect: { x: 20, y: 10, width: 200, height: 100 } });
	expect(mocks.capture).toHaveBeenCalledOnce();
	expect(mocks.crop).toHaveBeenCalledWith({ x: 30, y: 15, width: 300, height: 150 });
	expect(mocks.copy).toHaveBeenCalledWith("frozen crop");
	finish();
	await vi.waitFor(async () => expect(await invoke({ action: "init" })).toEqual({}));
});

it("locks pin size during repeated moves and resets to the source at 150% scale", async () => {
	mocks.open.mockClear();
	mocks.handle.mockClear();
	const thumbnail = { isEmpty: () => false, getSize: () => ({ width: 1200, height: 900 }) };
	mocks.capture.mockResolvedValue([{ display_id: "1", thumbnail }]);
	let finish: () => void = () => undefined;
	mocks.open.mockReturnValue(
		new Promise<null>((resolve) => {
			finish = () => resolve(null);
		}),
	);
	registerSnips({ ...defaults }, () => null);
	mocks.shortcuts.get("F1")?.();
	await vi.waitFor(() => expect(mocks.open).toHaveBeenCalled());
	const invoke = mocks.handle.mock.calls[0][1];
	const image = "data:image/png;base64,fixture";
	const rect = { x: 20, y: 20, width: 550, height: 244 };
	await invoke({ sender: mocks.sender }, { action: "frame-ready", generation: 1 });
	await invoke({ sender: mocks.sender }, { action: "pin", image, rect });
	const send = (cmd: SnipCommand) => invoke({ sender: { id: 11 } }, cmd);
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
	finish();
});
