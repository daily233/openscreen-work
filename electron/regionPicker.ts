// The full-desktop region picker: drag a rectangle anywhere across all monitors, record it.
//
// One transparent, always-on-top window covering the UNION of every display, not one monitor's
// worth. A region is a property of the desktop, not of whichever screen the last source pick
// happened to name — opening it per-display made the overlay land on the wrong monitor.
//
// A selection may be dragged across monitors, but a take can only encode ONE display's surface
// (the helper captures a single WGC item), so on confirm the rectangle is attributed to the
// display holding its centre and clamped to that display's bounds. The trade-off is explicit here
// and invisible in the UI: the overlay covers everything, the file covers the display under the
// drag.
//
// The result is a PHYSICAL screen rectangle, the space `NativeWindowsRecordingRequest.region` and
// the window highlight speak: the helpers are per-monitor-v2 DPI aware, so everything reaching
// them is physical, and everything above that is DIPs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, screen } from "electron";
import { setWindowProbeOverlay } from "./regionWindowProbe";

const REGION_PICKER_WINDOW_TYPE = "region-picker";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const APP_ROOT = path.join(__dirname, "..");
const RENDERER_DIST = path.join(APP_ROOT, "dist");
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];

type RegionRect = {
	x: number;
	y: number;
	width: number;
	height: number;
	displayId: number;
	/** The frame to draw: the full rect clipped to every display. May differ from the capture. */
	visual: { x: number; y: number; width: number; height: number };
};
type Rect = { x: number; y: number; width: number; height: number };

let pickerWindow: BrowserWindow | null = null;
export function activePicker() {
	return settlePick ? pickerWindow : null;
}
let pickerGeneration = 0;
let awaitingFrame = false;
let frameTimeout: ReturnType<typeof setTimeout> | undefined;

export function showSnipPicker(generation: number): boolean {
	const win = activePicker();
	if (!awaitingFrame || generation !== pickerGeneration || !win || win.isDestroyed()) {
		return false;
	}
	awaitingFrame = false;
	clearTimeout(frameTimeout);
	win.show();
	win.moveTop();
	win.focus();
	return true;
}

export function getRegionPickerGeneration(): number {
	return pickerGeneration;
}
/** Resolves the promise `openRegionPicker` handed out; null while no pick is in flight. */
let settlePick: ((rect: RegionRect | null) => void) | null = null;
/** The virtual desktop the picker covers, in DIPs, so a window-relative rect can be made absolute. */
let pickerBounds: Rect | null = null;

/** Smallest selection worth recording: 16x16 physical pixels. */
const MIN_REGION_PX = 16;

/** Diagnostics: append-only, small, next to the app's other user data. */
function logRegion(message: string): void {
	if (process.env.OPENSCREEN_REGION_LOG !== "1") return;
	try {
		fs.appendFileSync(
			path.join(app.getPath("userData"), "region-picker.log"),
			`${new Date().toISOString()} ${message}\n`,
		);
	} catch {
		// A diagnostic that throws would be worse than the bug it is watching for.
	}
}

function finish(rect: RegionRect | null) {
	logRegion("finish: called");
	const resolve = settlePick;
	settlePick = null;
	const win = pickerWindow;
	pickerBounds = null;
	awaitingFrame = false;
	clearTimeout(frameTimeout);
	setWindowProbeOverlay(null);
	if (win && !win.isDestroyed()) {
		// Hide, never destroy: a full-desktop transparent window being created and torn down is a
		// DWM repaint of every monitor (visible as a flicker), and creating it again costs the
		// renderer load all over. Hidden, it takes no clicks and draws nothing.
		win.hide();
		win.webContents.send("region-picker-reset", "record");
	}
	resolve?.(rect);
}

/** The union of every display, in DIPs — the whole desktop, not one monitor. */
export function virtualDesktopBounds(): Rect {
	const displays = screen.getAllDisplays();
	const left = Math.min(...displays.map((display) => display.bounds.x));
	const top = Math.min(...displays.map((display) => display.bounds.y));
	const right = Math.max(...displays.map((display) => display.bounds.x + display.bounds.width));
	const bottom = Math.max(...displays.map((display) => display.bounds.y + display.bounds.height));
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Opens the picker across every display and resolves with the chosen rectangle in physical screen
 * pixels of the display it belongs to, or null when it was dismissed.
 */
export function openRegionPicker(
	mode: "record" | "snip" = "record",
	displayBounds?: Rect,
): Promise<RegionRect | null> {
	// A second click on the button while a pick is in flight must not orphan the first promise.
	logRegion("open: requested");
	if (settlePick) {
		logRegion("open: previous pick still pending, cancelling it");
		finish(null);
	}

	pickerGeneration++;
	const desktop = displayBounds ?? virtualDesktopBounds();

	return new Promise((resolve) => {
		settlePick = resolve;
		pickerBounds = desktop;
		awaitingFrame = mode === "snip";
		if (awaitingFrame) frameTimeout = setTimeout(() => finish(null), 10000);
		if (pickerWindow && !pickerWindow.isDestroyed()) {
			// Warm reuse: same window, new bounds, no window construction and no DWM repaint.
			pickerWindow.setBounds(desktop, false);
			setWindowProbeOverlay(getRegionPickerHandle());
			pickerWindow.webContents.send("region-picker-reset", mode);
			if (!awaitingFrame) {
				pickerWindow.show();
				pickerWindow.focus();
			}
			return;
		}
		const win = new BrowserWindow({
			x: desktop.x,
			y: desktop.y,
			width: desktop.width,
			height: desktop.height,
			frame: false,
			show: false,
			transparent: true,
			resizable: false,
			movable: false,
			skipTaskbar: true,
			alwaysOnTop: true,
			hasShadow: false,
			roundedCorners: false,
			backgroundColor: "#00000000",
			// Bigger than any single screen on purpose: this window is the whole desktop.
			enableLargerThanScreen: true,
			webPreferences: {
				preload: path.join(__dirname, "preload.mjs"),
				nodeIntegration: false,
				contextIsolation: true,
				backgroundThrottling: false,
			},
		});
		win.setBounds(desktop, false);
		win.setAlwaysOnTop(true, "screen-saver");
		win.setMenuBarVisibility(false);
		win.on("closed", () => {
			if (pickerWindow === win) {
				pickerWindow = null;
				finish(null);
			}
		});
		if (VITE_DEV_SERVER_URL) {
			void win.loadURL(
				`${VITE_DEV_SERVER_URL}?windowType=${REGION_PICKER_WINDOW_TYPE}&mode=${mode}`,
			);
		} else {
			void win.loadFile(path.join(RENDERER_DIST, "index.html"), {
				query: { windowType: REGION_PICKER_WINDOW_TYPE, mode },
			});
		}
		win.once("ready-to-show", () => {
			if (pickerWindow !== win || !settlePick || mode === "snip") return;
			win.show();
			win.focus();
		});
		pickerWindow = win;
		setWindowProbeOverlay(getRegionPickerHandle());
	});
}

/** Registers the picker's two answers. Called once, from the main process's IPC setup. */
export function registerRegionPickerIpc(): void {
	ipcMain.handle("region-picker-confirm", (_event, rect: Rect) => {
		logRegion(`confirm: ${JSON.stringify(rect)}`);
		const bounds = pickerBounds;
		if (!bounds || !(rect.width > 0) || !(rect.height > 0)) {
			finish(null);
			return;
		}
		// Convert the renderer's client coordinates using the window's current DIP origin.
		const origin = pickerWindow && !pickerWindow.isDestroyed() ? pickerWindow.getBounds() : bounds;
		const absolute = {
			x: Math.round(origin.x + rect.x),
			y: Math.round(origin.y + rect.y),
			width: Math.round(rect.width),
			height: Math.round(rect.height),
		};
		// Attribute the selection to the display holding its centre: a drag across monitors is
		// allowed, a take is one surface. Then clamp into that display so the crop always fits.
		const display = screen.getDisplayNearestPoint({
			x: absolute.x + Math.floor(absolute.width / 2),
			y: absolute.y + Math.floor(absolute.height / 2),
		});
		// INTERSECTION with the display, not "clamp the origin and keep the size". Clamping only the
		// origin slides the rectangle sideways instead of trimming it, which left half the frame past
		// the window's real edge: a window at -227 with width 1612 became 0..1612, not 0..1385.
		const db = display.bounds;
		const left = Math.max(db.x, absolute.x);
		const top = Math.max(db.y, absolute.y);
		const right = Math.min(db.x + db.width, absolute.x + absolute.width);
		const bottom = Math.min(db.y + db.height, absolute.y + absolute.height);
		const dipRect = {
			x: Math.round(left),
			y: Math.round(top),
			width: Math.round(Math.max(2, right - left)),
			height: Math.round(Math.max(2, bottom - top)),
		};
		const physical = process.platform === "win32" ? screen.dipToScreenRect(null, dipRect) : dipRect;
		if (physical.width < MIN_REGION_PX || physical.height < MIN_REGION_PX) {
			finish(null);
			return;
		}
		// Visual: what the user selected, clipped to the union of every display. A window running off
		// the edge then gets a frame on the edge rather than one drawn outside all screens, and a
		// window straddling two monitors gets its frame in full.
		const all = virtualDesktopBounds();
		const visLeft = Math.max(all.x, Math.min(absolute.x, all.x + all.width - 2));
		const visTop = Math.max(all.y, Math.min(absolute.y, all.y + all.height - 2));
		const visualDip = {
			x: visLeft,
			y: visTop,
			width: Math.max(2, Math.min(absolute.width, all.x + all.width - visLeft)),
			height: Math.max(2, Math.min(absolute.height, all.y + all.height - visTop)),
		};
		const visual =
			process.platform === "win32" ? screen.dipToScreenRect(null, visualDip) : visualDip;
		finish({ ...physical, displayId: display.id, visual });
	});
	ipcMain.handle("region-picker-cancel", (event) => {
		if (event.sender !== activePicker()?.webContents) return;
		logRegion("cancel");
		finish(null);
	});
}

/** The overlay window's bounds in DIPs, or null when it is not open. */
export function getRegionPickerBounds(): Electron.Rectangle | null {
	const win = pickerWindow;
	if (!settlePick || !win || win.isDestroyed()) return null;
	return win.getBounds();
}

/** The overlay's native window handle, for the window-at probe's process filter. */
function getRegionPickerHandle(): number | null {
	const win = pickerWindow;
	if (!win || win.isDestroyed()) return null;
	const buffer = win.getNativeWindowHandle();
	return buffer.length >= 8 ? Number(buffer.readBigUInt64LE(0)) : buffer.readUInt32LE(0);
}
