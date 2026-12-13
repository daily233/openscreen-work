import { expect, it } from "vitest";
import { intersectRegion } from "./regionIntersection";
import { adjust, desktopBounds, localRect, rectFrom, toolbarDisplay } from "./snipGeometry";

const left = { x: -800, y: -100, width: 800, height: 600 };
const right = { x: 0, y: 0, width: 1200, height: 800 };
const desktop = desktopBounds([left, right]);

it("projects a reverse drag across negative-origin displays without adding a seam edge", () => {
	const selection = rectFrom({ x: 150, y: 300 }, { x: -200, y: 100 });
	expect(selection).toEqual({ x: -200, y: 100, width: 350, height: 200 });
	expect(localRect(selection, left)).toEqual({ x: 600, y: 200, width: 350, height: 200 });
	expect(localRect(selection, right)).toEqual({ x: -200, y: 100, width: 350, height: 200 });
	expect(intersectRegion(selection, left)?.width).toBe(200);
	expect(intersectRegion(selection, right)?.width).toBe(150);
	expect(toolbarDisplay(selection, [left, right])).toBe(1);
});

it("moves and resizes over the full virtual desktop and clamps its outside edges", () => {
	expect(desktop).toEqual({ x: -800, y: -100, width: 2000, height: 900 });
	const start = { x: -50, y: 100, width: 100, height: 200 };
	expect(adjust(start, desktop, "move", 500, 10)).toEqual({ ...start, x: 450, y: 110 });
	expect(adjust(start, desktop, "w", -900, 0)).toEqual({ ...start, x: -800, width: 850 });
	expect(adjust(start, desktop, "se", 2000, 900)).toEqual({ ...start, width: 1250, height: 700 });
});

it("uses the largest visible piece when the bottom-right is in a monitor gap", () => {
	const other = { ...right, y: -400, height: 500 };
	expect(toolbarDisplay({ x: -100, y: 0, width: 150, height: 200 }, [left, other])).toBe(0);
	expect(toolbarDisplay({ x: 150, y: 200, width: 150, height: 200 }, [left, other])).toBe(-1);
});
