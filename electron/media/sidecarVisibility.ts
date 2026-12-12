import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Sidecars (cursor telemetry, session bookkeeping) are the app's own files, not the user's video.
 * They pile up next to every take and make a recordings folder read as noise, so they are marked
 * hidden on Windows: Explorer leaves them out of the normal listing while the app still opens them
 * by path. Best-effort by design — a failed `attrib` must never fail a take.
 */
function markHidden(target: string): void {
	if (process.platform !== "win32") return;
	execFile("attrib", ["+h", target], () => undefined);
}

/** Hide the sidecars that belong to one finished take. No-op for a missing path. */
export function hideRecordingSidecars(videoPath: string | null | undefined): void {
	if (!videoPath) return;
	markHidden(`${videoPath}.cursor.json`);
	// The session manifest is named after the video's *stem* — `take.session.json` for
	// `take.mp4` — so the straight concatenation above never matched it and every take left one
	// visible file behind. Both spellings are hidden to stay right whichever one is written.
	markHidden(`${videoPath}.session.json`);
	markHidden(`${path.join(path.dirname(videoPath), `${path.parse(videoPath).name}.session.json`)}`);
}

/** Hide every sidecar already sitting in a recordings folder — one pass at startup. */
export function sweepRecordingSidecars(directory: string | null | undefined): void {
	if (process.platform !== "win32" || !directory) return;
	const pending = listSidecars(directory);
	if (pending.length === 0) return;
	execFile("attrib", ["+h", ...pending.map((name) => path.join(directory, name))], () => undefined);
}

/** The sidecar suffixes this app writes next to a take. */
const SIDECAR_SUFFIXES = [".cursor.json", ".session.json"] as const;

function listSidecars(directory: string): string[] {
	try {
		return fs
			.readdirSync(directory)
			.filter((name) => SIDECAR_SUFFIXES.some((suffix) => name.endsWith(suffix)));
	} catch {
		return [];
	}
}

/** The take a sidecar belongs to: `t.mp4.cursor.json` and `t.session.json` both map to `t`. */
function videoBaseName(sidecarName: string): string | null {
	if (sidecarName.endsWith(".cursor.json")) {
		return sidecarName.slice(0, -".cursor.json".length);
	}
	if (sidecarName.endsWith(".session.json")) {
		return sidecarName.slice(0, -".session.json".length);
	}
	return null;
}

/**
 * Delete sidecars whose video is gone. Deleting a take in Explorer (or by hand) leaves its
 * telemetry behind, and a hidden file is still a file that never gets cleaned up: this is what
 * ties the sidecar's life to the video's.
 */
export function pruneOrphanSidecars(directory: string | null | undefined): number {
	if (!directory) return 0;
	let removed = 0;
	for (const name of listSidecars(directory)) {
		const base = videoBaseName(name);
		if (!base) continue;
		const full = path.join(directory, name);
		// `.mp4.cursor.json` -> the video is `t.mp4`; `.session.json` -> `t.mp4` by prefix match.
		const candidates = fs
			.readdirSync(directory)
			.filter((other) => other === base || other.startsWith(`${base}.`))
			.filter((other) => !SIDECAR_SUFFIXES.some((suffix) => other.endsWith(suffix)));
		if (candidates.length > 0) continue;
		try {
			fs.unlinkSync(full);
			removed += 1;
		} catch {
			// Locked or already gone: the next pass gets it.
		}
	}
	return removed;
}
