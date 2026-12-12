import fs from "node:fs/promises";
import path from "node:path";

/**
 * Session manifests (`<stem>.session.json`) ride inside the video file as the
 * `openscreen.session` NTFS alternate data stream, so a recordings folder holds
 * nothing but media. Only this app reads a manifest, so the stream is enough —
 * unlike the cursor sidecar, no native reader looks for the file.
 *
 * Windows-only. Elsewhere the manifest stays a plain sibling file.
 */

const SESSION_SUFFIX = ".session.json";
const SESSION_STREAM = "openscreen.session";

const ADS_SUPPORTED = process.platform === "win32";

/** Video extensions a manifest may belong to, most likely first. */
const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mkv", ".mov", ".avi"];

/** Legacy sibling path: `take.mp4` -> `take.session.json`. */
export function sessionManifestPath(videoPath: string): string {
	const parsed = path.parse(videoPath);
	return path.join(parsed.dir, `${parsed.name}${SESSION_SUFFIX}`);
}

/** `<video>:openscreen.session`. */
export function sessionStreamPath(videoPath: string): string {
	return `${videoPath}:${SESSION_STREAM}`;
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

/** The video a legacy `take.session.json` belongs to, or null when there is none. */
async function videoForManifestPath(manifestPath: string): Promise<string | null> {
	const parsed = path.parse(manifestPath);
	const fileName = path.basename(manifestPath);
	const stem = fileName.endsWith(SESSION_SUFFIX)
		? fileName.slice(0, -SESSION_SUFFIX.length)
		: parsed.name;
	for (const extension of VIDEO_EXTENSIONS) {
		const candidate = path.join(parsed.dir, `${stem}${extension}`);
		if (await exists(candidate)) {
			return candidate;
		}
	}
	return null;
}

/**
 * Writes the manifest into the video's own stream when possible, otherwise to
 * the legacy sibling file. Returns which of the two happened.
 */
export async function writeSessionManifest(
	videoPath: string,
	contents: string,
): Promise<"stream" | "file"> {
	const legacy = sessionManifestPath(videoPath);
	if (ADS_SUPPORTED) {
		try {
			await fs.writeFile(sessionStreamPath(videoPath), contents, "utf-8");
			await fs.rm(legacy, { force: true });
			return "stream";
		} catch (error) {
			console.warn("session manifest stream write failed; falling back to a file:", error);
		}
	}
	await fs.writeFile(legacy, contents, "utf-8");
	return "file";
}

/**
 * Reads a manifest given its legacy sibling path: the stream of the video it
 * names first, then the file itself. Throws ENOENT when neither is there, which
 * is what callers already expect from `fs.readFile`.
 */
export async function readSessionManifest(manifestPath: string): Promise<string> {
	if (ADS_SUPPORTED) {
		const videoPath = await videoForManifestPath(manifestPath);
		if (videoPath) {
			try {
				return await fs.readFile(sessionStreamPath(videoPath), "utf-8");
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
					throw error;
				}
			}
		}
	}
	return fs.readFile(manifestPath, "utf-8");
}

/** Removes both copies, when present. */
export async function deleteSessionManifest(videoPath: string): Promise<void> {
	const legacy = sessionManifestPath(videoPath);
	if (ADS_SUPPORTED) {
		await fs.rm(sessionStreamPath(videoPath), { force: true });
	}
	await fs.rm(legacy, { force: true });
}

async function namesIn(dir: string): Promise<string[]> {
	try {
		return await fs.readdir(dir);
	} catch {
		return [];
	}
}

/**
 * Startup migration: moves every visible `<stem>.session.json` in `dir` into its
 * video's stream and deletes the file. A manifest whose video is gone is
 * deleted outright — it can never be loaded again.
 */
export async function migrateSessionManifests(
	dir: string,
): Promise<{ moved: number; removed: number }> {
	const result = { moved: 0, removed: 0 };
	if (!ADS_SUPPORTED || !dir) return result;
	for (const name of await namesIn(dir)) {
		if (!name.endsWith(SESSION_SUFFIX)) {
			continue;
		}
		const manifestPath = path.join(dir, name);
		try {
			const videoPath = await videoForManifestPath(manifestPath);
			if (!videoPath) {
				// Keep orphaned manifests untouched rather than risking data loss on transient errors.
				continue;
			}
			const streamPath = sessionStreamPath(videoPath);
			if ((await statStatus(streamPath)) !== "missing") {
				// Migrate only when the stream is confirmed missing.
				continue;
			}
			const contents = await fs.readFile(manifestPath, "utf-8");
			await fs.writeFile(streamPath, contents, { encoding: "utf-8", flag: "wx" });
			await fs.rm(manifestPath, { force: true });
			result.moved += 1;
		} catch (error) {
			console.warn("[session-manifest] migration skipped for", name, ":", error);
		}
	}
	return result;
}
