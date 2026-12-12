import { expect, it, vi } from "vitest";
import { defaults, type SnipCommand } from "./snipCore";
import { registerSnips } from "./snips";

const mocks = vi.hoisted(() => ({
	shortcuts: new Map<string, () => void>(),
	sender: { send: vi.fn() },
	crop: vi.fn(() => "frozen crop"),
	copy: vi.fn(),
	capture: vi.fn(),
	open: vi.fn(),
	handle: vi.fn(),
}));
vi.mock("electron", () => ({
	app: { getPath: () => "/unused" },
	screen: {
		getAllDisplays: () => [
			{ id: 1, bounds: { x: -800, y: 0, width: 800, height: 600 }, scaleFactor: 1.5 },
		],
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
				toDataURL: () => "still",
			},
		},
	]);
	registerSnips({ ...defaults }, () => null);
	const invoke = (cmd: SnipCommand) => mocks.handle.mock.calls[0][1]({ sender: mocks.sender }, cmd);
	mocks.shortcuts.get("F1")?.();
	await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledWith("snip"));
	expect(mocks.capture).toHaveBeenCalledBefore(mocks.open);
	expect(await invoke({ action: "init" })).toMatchObject({
		autoPin: false,
		frames: [{ x: 0, url: "still" }],
	});
	mocks.shortcuts.get("F3")?.();
	expect(mocks.sender.send).toHaveBeenCalledWith("pin-selection");
	await invoke({ action: "copy", rect: { x: 20, y: 10, width: 200, height: 100 } });
	expect(mocks.capture).toHaveBeenCalledOnce();
	expect(mocks.crop).toHaveBeenCalledWith({ x: 30, y: 15, width: 300, height: 150 });
	expect(mocks.copy).toHaveBeenCalledWith("frozen crop");
	finish();
});
