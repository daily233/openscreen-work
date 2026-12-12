// Where the HUD bar was left, and how it snaps to the screen edges.
//
// The HUD is a keep-on-top bar the user drags around during a demo; losing it to the
// bottom-centre default on every launch was the first thing anyone noticed. What is
// persisted is the *bar's* rect, not the window's bounds: the window is several times
// taller than the bar (the reserve above it is transparent, see hudWindowBounds.ts) and
// is resized whenever the renderer's stack changes, so window bounds are not a stable
// thing to remember.
//
// Pure geometry and plain JSON, so the rules can be tested without an Electron runtime.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DisplayWorkArea, EditorWindowRect } from "./editorWindowState";

/** The bar's own rect, in screen coordinates. */
export type HudPlacement = EditorWindowRect;

/**
 * How close (in DIPs) a dragged bar must come to a work-area edge before it snaps.
 * Small enough that a deliberate stop a few pixels short still lands where it was put;
 * large enough to catch a drag the user meant to take to the edge.
 */
export const HUD_SNAP_THRESHOLD = 16;

export function hudPlacementPath(userData: string): string {
	return path.join(userData, "hud-placement.json");
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

export function parseHudPlacement(raw: unknown): HudPlacement | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const rec = raw as Record<string, unknown>;
	if (!isFiniteNumber(rec.x) || !isFiniteNumber(rec.y)) return null;
	if (!isFiniteNumber(rec.width) || !isFiniteNumber(rec.height)) return null;
	if (rec.width <= 0 || rec.height <= 0) return null;
	return { x: rec.x, y: rec.y, width: rec.width, height: rec.height };
}

export function loadHudPlacement(userData: string): HudPlacement | null {
	const file = hudPlacementPath(userData);
	if (!existsSync(file)) return null;
	try {
		return parseHudPlacement(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		return null;
	}
}

export function saveHudPlacement(userData: string, placement: HudPlacement): void {
	try {
		writeFileSync(hudPlacementPath(userData), `${JSON.stringify(placement)}\n`, "utf8");
	} catch {
		// Best-effort: a failed write only costs the next launch the default position.
	}
}

function workAreaRight(workArea: DisplayWorkArea): number {
	return workArea.x + workArea.width;
}

function workAreaBottom(workArea: DisplayWorkArea): number {
	return workArea.y + workArea.height;
}

/**
 * The display a remembered bar belongs to: the one whose work area holds the bar's
 * centre, else the nearest one by centre distance. A remembered position must survive a
 * monitor being unplugged, and must come back on the display it was actually on.
 */
export function displayForPlacement(
	placement: HudPlacement,
	workAreas: DisplayWorkArea[],
): DisplayWorkArea | null {
	if (workAreas.length === 0) return null;
	const centreX = placement.x + placement.width / 2;
	const centreY = placement.y + placement.height / 2;
	const inside = workAreas.find(
		(area) =>
			centreX >= area.x &&
			centreX <= workAreaRight(area) &&
			centreY >= area.y &&
			centreY <= workAreaBottom(area),
	);
	if (inside) return inside;
	let best = workAreas[0];
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const area of workAreas) {
		const dx = centreX - (area.x + area.width / 2);
		const dy = centreY - (area.y + area.height / 2);
		const distance = dx * dx + dy * dy;
		if (distance < bestDistance) {
			bestDistance = distance;
			best = area;
		}
	}
	return best;
}

/**
 * Keeps the remembered bar inside the display it belongs to. A saved rect with its size
 * preserved but its position clamped: on a smaller monitor the bar returns at the nearest
 * legal spot rather than half off screen.
 */
export function clampPlacementToWorkArea(
	placement: HudPlacement,
	workArea: DisplayWorkArea,
): HudPlacement {
	const width = Math.min(placement.width, workArea.width);
	const height = Math.min(placement.height, workArea.height);
	return {
		x: Math.min(Math.max(placement.x, workArea.x), workAreaRight(workArea) - width),
		y: Math.min(Math.max(placement.y, workArea.y), workAreaBottom(workArea) - height),
		width,
		height,
	};
}

/**
 * Puts the bar on the nearest edge when a drag releases close to one. Each axis is
 * decided independently, so a bar in a corner snaps on both; the closer of the two edges
 * wins when a bar is thinner than twice the threshold.
 */
export function snapBarToEdges(
	bar: EditorWindowRect,
	workArea: DisplayWorkArea,
	threshold: number = HUD_SNAP_THRESHOLD,
): EditorWindowRect {
	let { x, y } = bar;
	const { width, height } = bar;
	const right = workAreaRight(workArea);
	const bottom = workAreaBottom(workArea);

	const toLeft = Math.abs(x - workArea.x);
	const toRight = Math.abs(x + width - right);
	if (toLeft <= threshold || toRight <= threshold) {
		x = toLeft <= toRight ? workArea.x : right - width;
	}

	const toTop = Math.abs(y - workArea.y);
	const toBottom = Math.abs(y + height - bottom);
	if (toTop <= threshold || toBottom <= threshold) {
		y = toTop <= toBottom ? workArea.y : bottom - height;
	}

	return { x, y, width, height };
}
