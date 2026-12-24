import { expect, it, vi } from "vitest";
import { defaults } from "../../../electron/snipCore";
import { translateBatch } from "../../../electron/snipTranslation";
import { resizePin } from "./PinWindow";
import { adjust, cleanSnipError, computeTranslationCardLayout, toolCursor } from "./SnipSelection";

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

it("centers circular cursors and limits their diameters", () => {
	const cursor = (tool: "brush" | "highlight" | "erase", width: number) =>
		decodeURIComponent(toolCursor(tool, width, "#ff0000", false));
	expect(cursor("brush", 1)).toContain('r="3"');
	expect(cursor("brush", 13)).toContain(") 9 9, crosshair");
	expect(cursor("highlight", 4)).toContain('r="10"');
	expect(cursor("erase", 30)).toContain('r="60"');
	expect(cursor("brush", 1000)).toContain('width="124"');
	expect(toolCursor("brush", 8, "#ff0000", true)).toBe("crosshair");
});

it("only falls back to MyMemory in fast mode", async () => {
	const request = vi.fn(async (url: Parameters<typeof fetch>[0]) =>
		String(url).includes("googleapis.com")
			? new Response(null, { status: 503 })
			: Response.json({ responseData: { translatedText: "世界" } }),
	);
	const translate = (engine: "google" | "fast") =>
		translateBatch(["你好 world"], { ...defaults, engine }, vi.fn(), request);
	await expect(translate("google")).rejects.toThrow(/Google.*503/);
	expect(request).toHaveBeenCalledTimes(1);
	expect(request).toHaveBeenCalledWith(
		expect.stringContaining("sl=en"),
		expect.objectContaining({ body: new URLSearchParams({ q: "world" }) }),
	);
	await expect(translate("fast")).resolves.toEqual(["你好 世界"]);
});

it.each([
	[0, 0],
	[1180, 765],
	[560, 415],
])("keeps a growing card and toolbar apart near %i,%i", (x, y) => {
	const bounds = { x: -1200, y: 60, width: 1200, height: 800 };
	const card = computeTranslationCardLayout(
		{ x: x - 1200, y: y + 60, width: 90, height: 28 },
		bounds,
		600,
	);
	if (!card) throw Error("expected a floating card");
	expect(card.width).toBe(300);
	expect(card.minHeight).toBe(120);
	expect(card.height).toBe(340);
	expect(card.x).toBeGreaterThanOrEqual(-1188);
	expect(card.x + card.width).toBeLessThanOrEqual(-12);
	expect(card.y).toBeGreaterThanOrEqual(72);
	expect(card.y + card.height).toBeLessThanOrEqual(848);
	expect(card.toolbarTop >= card.y + card.height + 10 || card.toolbarTop + 62 <= card.y).toBe(true);
});
it("keeps a 260 by 96 document in place and shrinks cards for small displays", () => {
	expect(computeTranslationCardLayout({ ...rect, width: 260, height: 96 }, display)).toBeNull();
	expect(computeTranslationCardLayout(rect, display)?.width).toBe(176);
});

it("strips repeated Electron snip error prefixes only at the start", () => {
	expect(cleanSnipError(new Error("Error invoking remote method 'snip': Error: 请稍后重试"))).toBe(
		"请稍后重试",
	);
	expect(cleanSnipError("Error: 服务 Error: 503")).toBe("服务 Error: 503");
});
