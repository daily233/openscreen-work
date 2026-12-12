import { EventEmitter } from "node:events";
import { beforeEach, expect, it, vi } from "vitest";
import {
	armedRegion,
	clearHighlightSelection,
	getWindowHighlightRect,
	hideWindowHighlight,
	reportWindowBounds,
	selectWindowHighlight,
	setArmedRegion,
} from "./windowHighlight";

type Overlay = EventEmitter & {
	bounds: Electron.Rectangle;
	visible: boolean;
	setBounds: ReturnType<typeof vi.fn>;
	setPosition: ReturnType<typeof vi.fn>;
	showInactive: ReturnType<typeof vi.fn>;
};

const { overlays } = vi.hoisted(() => ({ overlays: [] as Overlay[] }));

vi.mock("electron", () => ({
	app: {
		getPath: () => {
			throw new Error("no user data in tests");
		},
	},
	screen: { screenToDipRect: (_window: unknown, rect: Electron.Rectangle) => rect },
	BrowserWindow: class extends EventEmitter {
		bounds = { x: 0, y: 0, width: 200, height: 200 };
		visible = false;
		setBounds = vi.fn((bounds: Electron.Rectangle) => {
			this.bounds = bounds;
		});
		setPosition = vi.fn((x: number, y: number) => {
			this.bounds = { ...this.bounds, x, y };
		});
		showInactive = vi.fn(() => {
			this.visible = true;
		});
		hide = vi.fn(() => {
			this.visible = false;
		});
		getBounds = () => this.bounds;
		isVisible = () => this.visible;
		isDestroyed = () => false;
		setContentProtection = vi.fn();
		setAlwaysOnTop = vi.fn();
		setIgnoreMouseEvents = vi.fn();
		loadURL = vi.fn();
		loadFile = vi.fn();

		constructor() {
			super();
			overlays.push(this);
		}
	},
}));

beforeEach(() => {
	overlays.pop()?.emit("closed");
	clearHighlightSelection();
});

const bounds = { x: 10, y: 20, width: 600, height: 400 };

it("waits for paint, deduplicates samples and moves the existing highlight without resizing", () => {
	selectWindowHighlight();
	reportWindowBounds(bounds);
	const overlay = overlays[0];
	expect(overlay).toMatchObject({ visible: false });
	overlay.emit("ready-to-show");

	reportWindowBounds(bounds);
	reportWindowBounds({ ...bounds, x: 40 });
	expect(overlay).toMatchObject({ visible: true });
	expect(overlay).toHaveProperty("bounds.x", 40);
	expect(overlay.setBounds).toHaveBeenCalledTimes(1);
	expect(overlay.showInactive).toHaveBeenCalledTimes(1);
	expect(overlay.setPosition).toHaveBeenCalledWith(40, 20, false);
});

it("keeps an armed region through a stop and clears the frame when it is disarmed", () => {
	setArmedRegion(bounds);
	const overlay = overlays[0];
	overlay.emit("ready-to-show");
	hideWindowHighlight();
	reportWindowBounds({ ...bounds, y: 70 });
	expect(getWindowHighlightRect()).toEqual(bounds);
	expect(overlay).toMatchObject({ visible: true });

	setArmedRegion(null);
	expect(armedRegion()).toBeNull();
	expect(getWindowHighlightRect()).toBeNull();
	expect(overlay).toMatchObject({ visible: false });
});
