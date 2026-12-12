import fs from "node:fs/promises";
import path from "node:path";

/**
 * Cursor telemetry lives inside the video file on NTFS, as an alternate data stream:
 * `take.mp4:openscreen.cursor`. Explorer shows no such entry (the stream is not a file), the
 * stream travels with the video when it is copied or moved on the same volume, and it dies with
 * the video when it is deleted — which is exactly what "hidden, and gone when the video is gone"
 * has to mean. Everything else (exFAT, network shares, macOS, Linux) has no ADS, so those keep
 * the old visible `<video>.cursor.json` and the rest of the app is none the wiser.
 */
export const CURSOR_STREAM = "openscreen.cursor";

const ADS_SUPPORTED = process.platform === "win32";

export function cursorStreamPath(videoPath: string): string {
	return `${videoPath}:${CURSOR_STREAM}`;
}

export function legacyCursorPath(videoPath: string): string {
	return `${videoPath}.cursor.json`;
}

async function statStatus(target: string): Promise<"exists" | "missing" | "error"> {
	try {
		await fs.stat(target);
		return "exists";
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
			return "missing";
		}
		return "error";
	}
}

async function exists(target: string): Promise<boolean> {
	return (await statStatus(target)) === "exists";
}

/** True when the take has telemetry, in whichever place this volume can hold it. */
export async function cursorSidecarExists(videoPath: string): Promise<boolean> {
	return (await cursorSidecarPath(videoPath)) !== null;
}

/** The path telemetry actually lives at right now, or null when the take has none. */
export async function cursorSidecarPath(videoPath: string): Promise<string | null> {
	if (ADS_SUPPORTED && (await exists(cursorStreamPath(videoPath)))) {
		return cursorStreamPath(videoPath);
	}
	if (await exists(legacyCursorPath(videoPath))) return legacyCursorPath(videoPath);
	return null;
}

/**
 * Write the telemetry into the video's own stream. A volume without ADS (exFAT, a network share)
 * or a locked file falls back to the visible sidecar rather than losing the data — every reader
 * looks in both places, including the native compositor (`CursorTrack::load` retries the stream
 * when `<video>.cursor.json` is missing, see `crates/compositor/src/cursor.rs`).
 */
export async function writeCursorSidecar(
	videoPath: string,
	payload: string,
): Promise<"stream" | "file"> {
	if (ADS_SUPPORTED) {
		try {
			await fs.writeFile(cursorStreamPath(videoPath), payload, "utf-8");
			// A take re-recorded under the same name may still have the sidecar an earlier version
			// left behind; drop it so nothing visible remains.
			await fs.rm(legacyCursorPath(videoPath), { force: true }).catch(() => undefined);
			return "stream";
		} catch (error) {
			console.warn("[sidecar] ADS write failed; falling back to a visible sidecar:", error);
		}
	}
	await fs.writeFile(legacyCursorPath(videoPath), payload, "utf-8");
	return "file";
}

/** Remove both forms; used when a take is discarded. */
export async function deleteCursorSidecar(videoPath: string): Promise<void> {
	await Promise.all([
		fs.rm(cursorStreamPath(videoPath), { force: true }).catch(() => undefined),
		fs.rm(legacyCursorPath(videoPath), { force: true }).catch(() => undefined),
	]);
}

/**
 * One pass over a recordings folder: move every visible `<video>.cursor.json` into its video's
 * stream, so the sidecar stops being a file at all, and delete the sidecars whose video is gone
 * (an invisible stream cannot outlive the video it lives in). A failed move leaves the file where
 * it is — the data matters more than the tidiness.
 */
export async function migrateVisibleCursorSidecars(
	directory: string | null | undefined,
): Promise<{ moved: number; removed: number }> {
	if (!ADS_SUPPORTED || !directory) return { moved: 0, removed: 0 };
	let names: string[];
	try {
		names = await fs.readdir(directory);
	} catch {
		return { moved: 0, removed: 0 };
	}
	let moved = 0;
	let removed = 0;
	for (const name of names) {
		if (!name.endsWith(".cursor.json")) continue;
		const full = path.join(directory, name);
		const videoPath = full.slice(0, -".cursor.json".length);
		try {
			const videoStatus = await statStatus(videoPath);
			if (videoStatus === "error") {
				// Transient/permission error: leave the sidecar untouched.
				continue;
			}
			if (videoStatus === "missing") {
				// Keep orphaned sidecars untouched rather than risking data loss on renamed/moved videos.
				continue;
			}
			const streamPath = cursorStreamPath(videoPath);
			if ((await statStatus(streamPath)) === "exists") {
				// Do not overwrite an already-existing ADS stream; leave legacy file intact for safety.
				continue;
			}
			const payload = await fs.readFile(full, "utf-8");
			await fs.writeFile(streamPath, payload, "utf-8");
			await fs.rm(full, { force: true });
			moved += 1;
		} catch (error) {
			console.warn("[sidecar] could not move", name, "into its video:", error);
		}
	}
	return { moved, removed };
}
