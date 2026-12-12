import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	HUD_SNAP_THRESHOLD,
	clampPlacementToWorkArea,
	displayForPlacement,
	hudPlacementPath,
	loadHudPlacement,
	parseHudPlacement,
	saveHudPlacement,
	snapBarToEdges,
} from "./hudWindowPlacement";

const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 };
const SECONDARY = { x: 1920, y: 0, width: 1280, height: 1024 };

describe("hud placement persistence", () => {
	it("round-trips a bar rect through the file", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "openscreen-hud-"));
		saveHudPlacement(dir, { x: 100, y: 200, width: 640, height: 56 });
		expect(loadHudPlacement(dir)).toEqual({ x: 100, y: 200, width: 640, height: 56 });
		expect(readFileSync(hudPlacementPath(dir), "utf8")).toContain('"width":640');
	});

	it("reads a missing file as no placement", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "openscreen-hud-"));
		expect(loadHudPlacement(dir)).toBeNull();
	});

	it("reads a corrupt file as no placement rather than throwing", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "openscreen-hud-"));
		writeFileSync(hudPlacementPath(dir), "{not json", "utf8");
		expect(loadHudPlacement(dir)).toBeNull();
	});

	it("rejects records that are not a positive-size rect", () => {
		expect(parseHudPlacement(null)).toBeNull();
		expect(parseHudPlacement({ x: 1, y: 2 })).toBeNull();
		expect(parseHudPlacement({ x: 1, y: 2, width: 0, height: 56 })).toBeNull();
		expect(parseHudPlacement({ x: Number.NaN, y: 2, width: 640, height: 56 })).toBeNull();
		expect(parseHudPlacement({ x: 1, y: 2, width: 640, height: 56 })).toEqual({
			x: 1,
			y: 2,
			width: 640,
			height: 56,
		});
	});
});

describe("displayForPlacement", () => {
	it("picks the display whose work area holds the bar's centre", () => {
		const bar = { x: 2500, y: 900, width: 640, height: 56 };
		expect(displayForPlacement(bar, [PRIMARY, SECONDARY])).toBe(SECONDARY);
	});

	it("falls back to the nearest display when the remembered one is gone", () => {
		// Remembered on a monitor to the left that is no longer attached.
		const bar = { x: -1200, y: 500, width: 640, height: 56 };
		expect(displayForPlacement(bar, [PRIMARY, SECONDARY])).toBe(PRIMARY);
	});

	it("returns null only for an empty display list", () => {
		expect(displayForPlacement({ x: 0, y: 0, width: 1, height: 1 }, [])).toBeNull();
	});
});

describe("clampPlacementToWorkArea", () => {
	it("keeps a remembered bar inside a smaller display", () => {
		const bar = { x: 1700, y: 1000, width: 640, height: 56 };
		expect(clampPlacementToWorkArea(bar, PRIMARY)).toEqual({
			x: 1280,
			y: 984,
			width: 640,
			height: 56,
		});
	});

	it("shrinks a bar that is wider than the display", () => {
		const bar = { x: 0, y: 0, width: 4000, height: 56 };
		const clamped = clampPlacementToWorkArea(bar, SECONDARY);
		expect(clamped.width).toBe(SECONDARY.width);
		expect(clamped.x).toBe(SECONDARY.x);
	});
});

describe("snapBarToEdges", () => {
	it("snaps to the bottom edge from just above it", () => {
		const bar = { x: 700, y: 1040 - 56 - 4, width: 640, height: 56 };
		expect(snapBarToEdges(bar, PRIMARY)).toEqual({ ...bar, y: 1040 - 56 });
	});

	it("snaps to the left edge without touching the other axis", () => {
		const bar = { x: 6, y: 500, width: 640, height: 56 };
		expect(snapBarToEdges(bar, PRIMARY)).toEqual({ ...bar, x: 0 });
	});

	it("snaps to the right and to the top in one drag", () => {
		const bar = { x: 1920 - 640 - 3, y: 8, width: 640, height: 56 };
		expect(snapBarToEdges(bar, PRIMARY)).toEqual({ x: 1920 - 640, y: 0, width: 640, height: 56 });
	});

	it("leaves a bar that is not near any edge exactly where it is", () => {
		const bar = { x: 500, y: 500, width: 640, height: 56 };
		expect(snapBarToEdges(bar, PRIMARY)).toEqual(bar);
	});

	it("does not snap beyond the threshold", () => {
		const bar = { x: HUD_SNAP_THRESHOLD + 1, y: 500, width: 640, height: 56 };
		expect(snapBarToEdges(bar, PRIMARY)).toEqual(bar);
	});

	it("snaps to the closer edge when both are within reach", () => {
		// A tiny window-wide bar: both left and right are close; left is closer.
		const bar = { x: 2, y: 500, width: 1914, height: 56 };
		expect(snapBarToEdges(bar, PRIMARY).x).toBe(0);
	});
});
