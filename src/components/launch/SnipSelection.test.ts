import { expect, it } from "vitest";
import { resizePin } from "./PinWindow";
import { adjust } from "./SnipSelection";

const rect = { x: 50, y: 70, width: 80, height: 90 };
const display = { x: 10, y: 20, width: 200, height: 200 };
it.each(["n", "ne", "e", "se", "s", "sw", "w", "nw"])("resizes only the %s edges", (edge) => {
	const moved = adjust(rect, display, edge, 10, 10);
	expect(moved.x).toBe(edge.includes("w") ? 60 : 50);
	expect(moved.y).toBe(edge.includes("n") ? 80 : 70);
	expect(moved.x + moved.width).toBe(edge.includes("e") ? 140 : 130);
	expect(moved.y + moved.height).toBe(edge.includes("s") ? 170 : 160);
});
it("keeps moves and resizes within the frozen display", () => {
	expect(adjust(rect, display, "move", -500, 500)).toEqual({ ...rect, x: 10, y: 130 });
	expect(adjust(rect, display, "se", -500, -500)).toEqual({ ...rect, width: 8, height: 8 });
});
it.each([
	"nw",
	"n",
	"ne",
	"e",
	"se",
	"s",
	"sw",
	"w",
])("anchors opposite sides of a pin resized from %s", (edge) => {
	const result = resizePin(rect, edge, -20, -20);
	expect(result.x).toBe(edge.includes("w") ? 30 : 50);
	expect(result.y).toBe(edge.includes("n") ? 50 : 70);
	expect(result.width + result.x).toBe(edge.includes("e") ? 110 : 130);
	expect(result.height + result.y).toBe(edge.includes("s") ? 140 : 160);
});
