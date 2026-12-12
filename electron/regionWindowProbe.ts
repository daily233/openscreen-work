// "Which top-level window is under this point?" for the region picker's snap preview.
//
// Electron has no such API, so this drives the one native piece that can answer it: the
// cursor-sampler's `--window-at` mode, which walks the Z order and skips the overlay's own
// process. One long-lived child, one line in / one line out — spawning a process per pointer move
// would cost more than the answer.
//
// Answers are best-effort by design: a dropped probe returns null and the picker simply shows no
// snap for that frame. A missing preview must never break free-hand dragging.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { findCursorSamplerPath } from "./native-bridge/cursor/recording/windowsNativeRecordingSession";

type Rect = { x: number; y: number; width: number; height: number };

function logProbe(message: string): void {
	if (process.env.OPENSCREEN_REGION_LOG !== "1") return;
	try {
		fs.appendFileSync(
			path.join(app.getPath("userData"), "region-picker.log"),
			`${new Date().toISOString()} probe: ${message}\n`,
		);
	} catch {
		// Diagnostics must not be the thing that breaks.
	}
}

let child: ChildProcessWithoutNullStreams | null = null;
let overlayHandle = "0";
let pending: ((rect: Rect | null) => void) | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let buffer = "";

/** The overlay window whose process must be skipped, so the picker does not find itself. */
export function setWindowProbeOverlay(handle: number | null): void {
	const next = String(handle ?? 0);
	if (next === overlayHandle) return;
	stopWindowProbe();
	overlayHandle = next;
}

function clearPending(result: Rect | null) {
	if (pendingTimer) {
		clearTimeout(pendingTimer);
		pendingTimer = null;
	}
	const resolve = pending;
	pending = null;
	resolve?.(result);
}

function resolvePending(line: string) {
	if (!pending) return;
	try {
		const parsed = JSON.parse(line) as { bounds: Rect | null };
		clearPending(parsed.bounds ?? null);
	} catch {
		clearPending(null);
	}
}

function ensureChild(): ChildProcessWithoutNullStreams | null {
	if (child && !child.killed) return child;
	const exe = findCursorSamplerPath();
	if (!exe) return null;
	try {
		logProbe(`spawn ${exe} --window-at ${overlayHandle}`);
		const spawned = spawn(exe, ["--window-at", overlayHandle], {
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		spawned.stderr?.resume();
		spawned.stdout.on("data", (chunk: Buffer) => {
			if (child !== spawned) return;
			buffer += chunk.toString("utf8");
			let newline = buffer.indexOf("\n");
			while (newline >= 0) {
				const line = buffer.slice(0, newline).trim();
				buffer = buffer.slice(newline + 1);
				if (line) resolvePending(line);
				newline = buffer.indexOf("\n");
			}
		});
		const onError = (error: Error) => {
			logProbe(`child error: ${String(error)}`);
			if (child === spawned) stopWindowProbe();
		};
		spawned.on("error", onError);
		spawned.stdin.on("error", onError);
		spawned.on("exit", (code) => {
			logProbe(`child exit code=${String(code)}`);
			if (child === spawned) {
				child = null;
				buffer = "";
				clearPending(null);
			}
		});
		child = spawned;
		return spawned;
	} catch {
		return null;
	}
}

/** The window under a physical screen point, or null when nothing was found in time. */
export function probeWindowAt(x: number, y: number): Promise<Rect | null> {
	// One probe in flight: the picker asks at pointer speed, and a queue would answer stale points.
	if (pending) return Promise.resolve(null);
	const process_ = ensureChild();
	if (!process_) {
		logProbe("no sampler available");
		return Promise.resolve(null);
	}
	return new Promise((resolve) => {
		pending = resolve;
		// A wedged child must not leave the caller hanging: the preview is optional.
		pendingTimer = setTimeout(() => {
			if (pending === resolve) stopWindowProbe();
		}, 200);
		try {
			process_.stdin.write(`${Math.round(x)} ${Math.round(y)}\n`);
		} catch {
			stopWindowProbe();
		}
	});
}

/** Stops the probe process; called when the picker closes. */
export function stopWindowProbe(): void {
	clearPending(null);
	buffer = "";
	const running = child;
	child = null;
	if (running && !running.killed) running.kill();
}
