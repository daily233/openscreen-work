import fs from "node:fs";
import path from "node:path";

/**
 * The rectangle a region take will encode, in physical screen pixels.
 *
 * Kept on disk because a region is the user's answer to "what am I recording", and the same
 * answer is still right on the next launch: the previous session remembered the window it was
 * told to record, so a remembered region has to outlive the process too, or reopening the app
 * silently switches the take back to that window.
 */
export type CaptureRegion = { x: number; y: number; width: number; height: number };

export const CAPTURE_REGION_FILE = "capture-region.json";

export function captureRegionPath(directory: string): string {
	return path.join(directory, CAPTURE_REGION_FILE);
}

/**
 * Reads a stored rectangle, rejecting anything that cannot be recorded.
 *
 * A half-written file, a hand-edited one, or a rectangle dragged to zero width are all "no
 * remembered region": a frame at 0x0 is worse than falling back to the remembered window.
 */
export function parseCaptureRegion(text: string | null): CaptureRegion | null {
	if (!text) return null;
	try {
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object") return null;
		const candidate = parsed as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
		const { x, y, width, height } = candidate;
		if (typeof x !== "number" || typeof y !== "number") return null;
		if (typeof width !== "number" || typeof height !== "number") return null;
		if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
		if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
		if (width <= 0 || height <= 0) return null;
		return { x, y, width, height };
	} catch {
		return null;
	}
}

export function loadCaptureRegion(directory: string | null): CaptureRegion | null {
	if (!directory) return null;
	try {
		return parseCaptureRegion(fs.readFileSync(captureRegionPath(directory), "utf8"));
	} catch {
		return null;
	}
}

/** Writes the rectangle, or deletes the file when there is no region to remember. */
export function saveCaptureRegion(directory: string | null, region: CaptureRegion | null): void {
	if (!directory) return;
	const file = captureRegionPath(directory);
	try {
		if (!region) {
			fs.rmSync(file, { force: true });
			return;
		}
		fs.mkdirSync(directory, { recursive: true });
		fs.writeFileSync(
			file,
			JSON.stringify(
				{
					x: Math.round(region.x),
					y: Math.round(region.y),
					width: Math.round(region.width),
					height: Math.round(region.height),
				},
				null,
				2,
			),
			"utf8",
		);
	} catch {
		// Losing the remembered rectangle costs a redraw, not a recording: never fail a take here.
	}
}
