// The frame drawn around the window being recorded.
//
// It is a separate, transparent, click-through, always-on-top window the size of the recorded
// window, with a border in its renderer. Why a window and not something in the recording: the
// frame must be visible to the person recording and absent from the take, so it cannot be part
// of the captured surface by construction.
//
// Where its rectangle comes from: the Windows cursor sampler already reports the target
// window's `GetWindowRect` on every sample (`cursor-sampler.cpp`, the `bounds` field), because
// it needs the window rect to normalize cursor coordinates. That is the only place in the app
// that knows a foreign window's on-screen rect — Electron's own desktopCapturer reports no
// bounds on Windows, and the WGC helper does not send one. So the frame appears when a window
// take starts and follows the window as it moves or resizes; before recording there is no rect
// to draw around.
//
// Not recorded, two ways: `setContentProtection(true)` keeps it out of any WGC capture of a
// display, and a window-targeted WGC capture only ever sees the target window's own surface.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, screen } from "electron";
import { type CaptureRegion, loadCaptureRegion, saveCaptureRegion } from "./captureRegionStore";

const HIGHLIGHT_WINDOW_TYPE = "window-highlight";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let highlightWindow: BrowserWindow | null = null;
let highlightReady = false;
/** Last applied bounds, in DIPs, so a 30 Hz sample stream does not move the window 30 times a second. */
let appliedBounds: Electron.Rectangle | null = null;

/** One pixel is a visible slip of the outline on a dragged window; only identical rects are skipped. */
const MIN_CHANGE_PX = 1;

const APP_ROOT = path.join(__dirname, "..");
const RENDERER_DIST = path.join(APP_ROOT, "dist");
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];

function sameBounds(a: Electron.Rectangle, b: Electron.Rectangle): boolean {
	return (
		Math.abs(a.x - b.x) < MIN_CHANGE_PX &&
		Math.abs(a.y - b.y) < MIN_CHANGE_PX &&
		Math.abs(a.width - b.width) < MIN_CHANGE_PX &&
		Math.abs(a.height - b.height) < MIN_CHANGE_PX
	);
}

function ensureWindow(): BrowserWindow {
	if (highlightWindow && !highlightWindow.isDestroyed()) return highlightWindow;
	const win = new BrowserWindow({
		width: 200,
		height: 200,
		frame: false,
		transparent: true,
		resizable: true,
		movable: false,
		// Never take the user's clicks: the frame sits on top of the very window being used.
		focusable: false,
		skipTaskbar: true,
		alwaysOnTop: true,
		hasShadow: false,
		show: false,
		roundedCorners: false,
		backgroundColor: "#00000000",
		webPreferences: {
			preload: path.join(__dirname, "preload.mjs"),
			nodeIntegration: false,
			contextIsolation: true,
			backgroundThrottling: false,
		},
	});
	// Keep it out of every capture (see the header). Same call the HUD uses for itself.
	win.setContentProtection(true);
	// `floating` rather than `screen-saver`: the frame belongs above the window it outlines, not
	// above dialogs and system UI the user may need to reach while the take runs.
	win.setAlwaysOnTop(true, "floating");
	win.setIgnoreMouseEvents(true);
	if (VITE_DEV_SERVER_URL) {
		void win.loadURL(`${VITE_DEV_SERVER_URL}?windowType=${HIGHLIGHT_WINDOW_TYPE}`);
	} else {
		void win.loadFile(path.join(RENDERER_DIST, "index.html"), {
			query: { windowType: HIGHLIGHT_WINDOW_TYPE },
		});
	}
	win.once("ready-to-show", () => {
		if (highlightWindow !== win) return;
		highlightReady = true;
		if (appliedBounds && !win.isVisible()) {
			win.setAlwaysOnTop(true, "floating");
			win.showInactive();
		}
	});
	win.on("closed", () => {
		if (highlightWindow === win) {
			highlightWindow = null;
			highlightReady = false;
			appliedBounds = null;
		}
	});
	highlightWindow = win;
	return win;
}

/**
 * Puts the frame around a window rect reported in PHYSICAL pixels (Win32), converting to the
 * DIPs `setBounds` expects. Cheap to call at the sampler's rate: identical rects return early.
 */
export function updateWindowHighlight(physicalRect: {
	x: number;
	y: number;
	width: number;
	height: number;
}): void {
	if (!(physicalRect.width > 0) || !(physicalRect.height > 0)) return;
	const dip = screen.screenToDipRect(null, {
		x: Math.round(physicalRect.x),
		y: Math.round(physicalRect.y),
		width: Math.round(physicalRect.width),
		height: Math.round(physicalRect.height),
	});
	if (appliedBounds && sameBounds(appliedBounds, dip)) {
		const win = ensureWindow();
		if (highlightReady && !win.isVisible()) {
			win.setAlwaysOnTop(true, "floating");
			win.showInactive();
		}
		return;
	}
	// Logged only when the frame actually moves, and only when diagnostics were asked for: a follower
	// repainting one window would otherwise flood the file at 60 lines a second.
	if (process.env.OPENSCREEN_REGION_LOG === "1")
		try {
			fs.appendFileSync(
				path.join(app.getPath("userData"), "region-picker.log"),
				`${new Date().toISOString()} highlight: physical ${JSON.stringify(physicalRect)} -> dip ${JSON.stringify(dip)}\n`,
			);
		} catch {
			// Diagnostics only.
		}
	appliedBounds = dip;
	const win = ensureWindow();
	const current = win.getBounds();
	if (current.width !== dip.width || current.height !== dip.height) {
		win.setBounds(dip, false);
	} else if (current.x !== dip.x || current.y !== dip.y) {
		win.setPosition(dip.x, dip.y, false);
	}
	if (highlightReady && !win.isVisible()) {
		win.setAlwaysOnTop(true, "floating");
		win.showInactive();
	}
	highlightBoundsChanged?.(dip);
}

let highlightBoundsChanged: ((bounds: Electron.Rectangle) => void) | undefined;

export function onWindowHighlightBoundsChanged(callback: (bounds: Electron.Rectangle) => void) {
	highlightBoundsChanged = callback;
}

/** The rect the frame is currently on, in DIPs, or null when nothing is outlined. */
export function getWindowHighlightRect(): Electron.Rectangle | null {
	return appliedBounds ? { ...appliedBounds } : null;
}

/**
 * The region the user dragged, in physical screen pixels, while it is armed.
 *
 * A region take targets the display that contains the selected pixels. Keep the frame visible
 * across takes until the user explicitly changes the selection.
 */
type HighlightMode = "none" | "window" | "region";
let mode: HighlightMode = "none";
let regionRect: CaptureRegion | null = null;

/** Where a remembered region lives; null in tests, where Electron's app has no userData path. */
function regionStoreDirectory(): string | null {
	try {
		return app.getPath("userData");
	} catch {
		return null;
	}
}

/** What the overlay is currently describing. The single source of truth for who may draw. */
export function highlightMode(): HighlightMode {
	return mode;
}

/** The armed rectangle, for callers that need to know what the take will encode. */
export function armedRegion(): CaptureRegion | null {
	return regionRect;
}

/**
 * Selects the region and draws it. Mutually exclusive with the window follower by construction:
 * while this is armed, reportWindowBounds() paints nothing.
 *
 * The rectangle is also written to disk, because a region is the user's answer to what is being
 * recorded and reopening the app must not quietly fall back to the window it remembered instead.
 */
export function setArmedRegion(region: CaptureRegion | null): void {
	regionRect = region;
	saveCaptureRegion(regionStoreDirectory(), region);
	if (region) {
		mode = "region";
		updateWindowHighlight(region);
		return;
	}
	if (mode === "region") {
		mode = "none";
	}
	hideWindowHighlight();
}

/** Re-arms the region remembered from the last session, if there is one. */
export function loadArmedRegion(): CaptureRegion | null {
	const remembered = loadCaptureRegion(regionStoreDirectory());
	if (remembered) setArmedRegion(remembered);
	return remembered;
}

export function hasArmedRegion(): boolean {
	return mode === "region";
}

/** The follower reports a window rect; ignored unless a window is the selected thing. */
export function reportWindowBounds(rect: {
	x: number;
	y: number;
	width: number;
	height: number;
}): void {
	if (mode === "region") return;
	if (rect.width <= 0 || rect.height <= 0) return;
	mode = "window";
	updateWindowHighlight(rect);
}

/** Reset the frame when starting to follow a newly selected window. */
export function selectWindowHighlight(): void {
	hideWindowHighlight();
	mode = "window";
}

/** Nothing is selected: no frame at all. */
export function clearHighlightSelection(): void {
	regionRect = null;
	mode = "none";
	hideWindowHighlight();
}

/** Takes the frame down. Called when a take ends, however it ends. */
export function hideWindowHighlight(): void {
	if (mode === "region") return;
	appliedBounds = null;
	const win = highlightWindow;
	if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

/**
 * Builds the frame window up front, hidden.
 *
 * `updateWindowHighlight` used to construct it on first use, which put Electron window
 * initialization plus a renderer load (tens to hundreds of ms) between the user's gesture and the
 * first outline. Creating it at startup moves that cost off the interaction: showing it is then
 * one setBounds and one showInactive.
 */
export function prewarmWindowHighlight(): void {
	const win = ensureWindow();
	win.setBounds({ x: 0, y: 0, width: 1, height: 1 }, false);
}

export function isWindowHighlightOpen(): boolean {
	return Boolean(highlightWindow && !highlightWindow.isDestroyed() && highlightWindow.isVisible());
}
