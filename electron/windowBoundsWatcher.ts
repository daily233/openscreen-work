// Keeps the highlight frame on the window the user picked, BEFORE a take exists.
//
// The one-shot probe was not enough: it placed the frame once, so a window that moved between
// picking it and pressing record left the frame behind — and if that first probe failed for any
// reason the frame only appeared once recording started, because recording has its own cursor
// sampler feeding the same rect updates. This module keeps a sampler running at a low rate while
// a window source is selected, which is what "attached to the window" actually requires.
//
// It is stopped the moment a take starts: the recording session runs its own sampler at the
// capture rate, and two of them would fight over the same frame.
//
// Same source of truth as everything else here: the sampler prints `GetWindowRect` of its target
// window on every sample (`cursor-sampler.cpp`), which is the only window rect Electron exposes
// nothing of on Windows.

import { type ChildProcessByStdio, spawn } from "node:child_process";
import { appendFileSync, statSync, truncateSync } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { app } from "electron";
import { findCursorSamplerPath } from "./native-bridge/cursor/recording/windowsNativeRecordingSession";
import { hasArmedRegion, reportWindowBounds } from "./windowHighlight";

/**
 * How often the frame's rect is refreshed. A drag is judged by how well the outline keeps up, and
 * the sampler is a tiny GetWindowRect poll — 14 Hz is cheap enough to feel attached while the
 * window is being dragged.
 */
// 16 ms is one frame at 60 Hz. The frame around a moving window can never lead the compositor
// by more than a frame, so the only slack worth removing is the sampling gap: at 70 ms it read
// as visibly detached while dragging, and the sampler itself costs one GetWindowRect per tick.
// 16 keeps the outline on the window instead of three frames behind it.
const WATCH_INTERVAL_MS = 16;

const LOG_MAX_BYTES = 64 * 1024;

type Watcher = ChildProcessByStdio<null, Readable, null>;

let watcher: Watcher | null = null;
let watchedHandle: number | null = null;

/**
 * A few lines in the user data folder, so "the frame never appeared" can be answered from the
 * outside: whether the sampler was found, started, and whether it ever reported a rect.
 */
function log(message: string): void {
	try {
		const file = path.join(app.getPath("userData"), "window-highlight.log");
		try {
			if (statSync(file).size > LOG_MAX_BYTES) truncateSync(file, 0);
		} catch {
			// First line, or no file yet.
		}
		appendFileSync(file, `${new Date().toISOString()} ${message}\n`, "utf8");
	} catch {
		// Diagnostics must never be the reason something breaks.
	}
}

/** Same file, for the callers that decide whether to watch at all. */
export function logHighlightDecision(message: string): void {
	log(message);
}

function parseSample(line: string): { x: number; y: number; width: number; height: number } | null {
	try {
		const parsed = JSON.parse(line) as {
			type?: string;
			bounds?: { x: number; y: number; width: number; height: number } | null;
		};
		return parsed?.type === "sample" && parsed.bounds ? parsed.bounds : null;
	} catch {
		return null;
	}
}

/** Starts (or keeps) watching a window handle. Cheap to call repeatedly with the same handle. */
/**
 * Starts following a window's rect.
 *
 * Refuses while a region is armed: a region and a window source are mutually exclusive, and this
 * is the single entry point that starts the competing painter. Guarding the callers instead is
 * what let the window frame keep coming back and covering the region frame.
 */
export function watchWindowBounds(handle: number): void {
	if (process.platform !== "win32") return;
	// A region is armed: its frame owns the overlay, and starting a window follower here would
	// repaint over it on every sample. Refusing at the single entry point is what makes the two
	// mutually exclusive everywhere, instead of at each caller that happens to be on my list.
	if (hasArmedRegion()) return;
	if (!Number.isFinite(handle) || handle <= 0) return;
	if (watchedHandle === handle && watcher && !watcher.killed) return;
	stopWindowBoundsWatcher();

	const exe = findCursorSamplerPath();
	if (!exe) {
		log(`no cursor-sampler for handle ${handle}`);
		return;
	}
	watchedHandle = handle;
	const child = spawn(exe, [String(WATCH_INTERVAL_MS), String(handle)], {
		stdio: ["ignore", "pipe", "ignore"],
		windowsHide: true,
	}) as Watcher;
	watcher = child;
	log(`watching handle=${handle} exe=${exe}`);

	let buffered = "";
	child.stdout.on("data", (chunk: Buffer) => {
		if (watcher !== child) return;
		buffered += chunk.toString("utf8");
		let newline = buffered.indexOf("\n");
		while (newline !== -1) {
			const line = buffered.slice(0, newline).trim();
			buffered = buffered.slice(newline + 1);
			newline = buffered.indexOf("\n");
			if (!line) continue;
			const bounds = parseSample(line);
			if (bounds) {
				reportWindowBounds(bounds);
				// The first rect is the one that matters for "did it ever attach"; logging every
				// 180 ms sample would be noise.
				if (loggedFirstBounds === false) {
					loggedFirstBounds = true;
					log(`first bounds ${JSON.stringify(bounds)}`);
				}
			}
		}
	});
	child.on("error", (error) => {
		log(`watcher error: ${error.message}`);
		if (watcher === child) {
			watcher = null;
			watchedHandle = null;
		}
	});
	child.on("close", (code) => {
		log(`watcher closed (${code})`);
		if (watcher === child) {
			watcher = null;
			watchedHandle = null;
		}
	});
	loggedFirstBounds = false;
}

let loggedFirstBounds = false;

export function stopWindowBoundsWatcher(): void {
	watchedHandle = null;
	const child = watcher;
	watcher = null;
	if (child && !child.killed) {
		try {
			child.kill();
		} catch {
			// Already gone.
		}
	}
}

export function isWatchingWindowBounds(handle?: number): boolean {
	return Boolean(watcher && !watcher.killed && (handle === undefined || watchedHandle === handle));
}
