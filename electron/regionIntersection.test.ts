import { describe, expect, it } from "vitest";
import { intersectRegion } from "./regionIntersection";

const display = { x: -1280, y: -200, width: 1280, height: 1024 };

describe("intersectRegion", () => {
	it("trims the part above and to the left of a display with a negative origin", () => {
		expect(intersectRegion({ x: -1400, y: -250, width: 320, height: 150 }, display)).toEqual({
			x: -1280,
			y: -200,
			width: 200,
			height: 100,
		});
	});

	it("trims the part beyond the right and bottom edges", () => {
		expect(intersectRegion({ x: -100, y: 800, width: 240, height: 100 }, display)).toEqual({
			x: -100,
			y: 800,
			width: 100,
			height: 24,
		});
	});

	it("rejects a region that only touches the display edge", () => {
		expect(intersectRegion({ x: 0, y: 0, width: 100, height: 100 }, display)).toBeNull();
	});
});
