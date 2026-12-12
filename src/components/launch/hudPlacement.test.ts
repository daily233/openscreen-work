import { describe, expect, it } from "vitest";
import { hudPlacement } from "./hudPlacement";

describe("HUD placement inside a partially off-screen window", () => {
	const area = { left: 100, top: 200, right: 1100, bottom: 900 };

	it.each([
		{ side: "bottom", vertical: false, left: 100, top: 200 },
		{ side: "top", vertical: false, left: 500, top: 850 },
		{ side: "right", vertical: true, left: 100, top: 200 },
		{ side: "left", vertical: true, left: 1050, top: 300 },
	])("opens on the $side without clipping", ({ side, vertical, left, top }) => {
		const right = left + (vertical ? 50 : 600);
		const bottom = top + (vertical ? 600 : 50);
		const layout = hudPlacement({ left, top, right, bottom }, area, vertical);
		expect(layout.side).toBe(side);
		const point = layout.position(448, 420);
		expect(point.left).toBeGreaterThanOrEqual(area.left);
		expect(point.left + 448).toBeLessThanOrEqual(area.right);
		expect(point.top).toBeGreaterThanOrEqual(area.top);
		expect(point.top + 420).toBeLessThanOrEqual(area.bottom);
	});
});
