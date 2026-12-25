import { afterEach, expect, it, vi } from "vitest";
import { renderTranslatedScreenshot, wrapCanvasText } from "./snipTranslateExport";

const metrics = { measureText: (s: string) => ({ width: Array.from(s).length }) as TextMetrics };
it.each([
	["one two three", 7, ["one two", "three"]],
	["你好世界日本語", 3, ["你好世", "界日本", "語"]],
	["中文 hello世界", 5, ["中文", "hello", "世界"]],
	["a\r\n\nb\n", 5, ["a", "", "b", ""]],
	["abcde", 2, ["ab", "cd", "e"]],
	["🙂🙂", 0, ["🙂", "🙂"]],
	["", 5, [""]],
	["a  b", 4, ["a  b"]],
] as [string, number, string[]][])("wraps %s at measured width", (text, width, expected) => {
	expect(wrapCanvasText(metrics, text, width)).toEqual(expected);
});
afterEach(() => vi.unstubAllGlobals());
function setup(width: number, height: number) {
	const sourceCanvas = { width: width * 2, height: height * 2 } as HTMLCanvasElement;
	const ctx = {
		...metrics,
		drawImage: vi.fn(),
		scale: vi.fn(),
		fillRect: vi.fn(),
		fillText: vi.fn(),
		beginPath: vi.fn(),
		roundRect: vi.fn(),
		fill: vi.fn(),
		fillStyle: "",
	};
	const out = { width: 0, height: 0, getContext: () => ctx, toDataURL: vi.fn(() => "png") };
	vi.stubGlobal("document", { createElement: () => out });
	const rect = { width, height, x: 0, y: 0 };
	const translation = {
		source: "hello",
		result: "译".repeat(400),
		results: ["译".repeat(400)],
		lines: [{ text: "hello", box: { x: 0.95, y: 0.95, width: 0.05, height: 0.05 } }],
	};
	return {
		ctx,
		out,
		options: { sourceCanvas, rect, translation, comparison: false, theme: "glass-light" as const },
	};
}
it("expands both native axes for wrapped phrases at the boundary", () => {
	const { ctx, out, options } = setup(220, 64);
	expect(renderTranslatedScreenshot(options)).toBe("png");
	expect(ctx.drawImage).toHaveBeenCalledWith(options.sourceCanvas, 0, 0);
	expect(ctx.scale).toHaveBeenCalledWith(2, 2);
	expect(ctx.roundRect).toHaveBeenCalledOnce();
	expect(out.width).toBeGreaterThan(440);
	expect(out.height).toBeGreaterThan(128);
	expect(ctx.fillText.mock.calls.map(([text]) => text).join("")).toBe(options.translation.result);
	expect(out.toDataURL).toHaveBeenCalledWith("image/png");
});
it.each([
	[90, 28],
	[219, 96],
	[300, 63],
])("renders a legible compact card at %i by %i", (w, h) => {
	const { ctx, out, options } = setup(w, h);
	renderTranslatedScreenshot(options);
	expect(out.width).toBe(840);
	expect(ctx.fillStyle).toBe("#0f172a");
	expect(ctx.fillText).toHaveBeenCalledTimes(2);
	expect(ctx.drawImage).toHaveBeenCalledOnce();
});
it("stacks wrapped originals above translations in the same screenshot pill", () => {
	const { ctx, options } = setup(220, 64);
	const original = "a".repeat(300);
	renderTranslatedScreenshot({
		...options,
		comparison: true,
		translation: {
			...options.translation,
			lines: [{ ...options.translation.lines[0], text: original }],
			results: ["translated"],
		},
	});
	expect(ctx.drawImage).toHaveBeenCalledWith(options.sourceCanvas, 0, 0);
	expect(ctx.roundRect).toHaveBeenCalledOnce();
	const [x, y, width, height] = ctx.roundRect.mock.calls[0];
	expect(width).toBe(280);
	const [first, second, target] = ctx.fillText.mock.calls;
	expect(first[0] + second[0]).toBe(original);
	expect(target[0]).toBe("translated");
	expect(target[1]).toBe(x + 6);
	expect(first[2]).toBeGreaterThan(y);
	expect(second[2]).toBeGreaterThan(first[2]);
	expect(target[2]).toBeGreaterThan(second[2]);
	expect(target[2]).toBeLessThan(y + height);
});
it("pairs unboxed originals with translations on the stacked card", () => {
	const { ctx, options } = setup(500, 200);
	renderTranslatedScreenshot({
		...options,
		theme: "glass-dark",
		comparison: true,
		translation: {
			...options.translation,
			lines: [{ text: "one" }, { text: "two" }],
			results: ["一", "二"],
		},
	});
	expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(["one", "一", "two", "二"]);
	expect(ctx.roundRect).not.toHaveBeenCalled();
	expect(ctx.drawImage).toHaveBeenCalledWith(options.sourceCanvas, 25, 20, 450, 180);
	expect(ctx.fillStyle).toBe("#f1f5f9");
});
it("uses the whole result when line results are unavailable", () => {
	const { ctx, options } = setup(500, 200);
	renderTranslatedScreenshot({
		...options,
		translation: { ...options.translation, results: undefined },
	});
	expect(ctx.roundRect).not.toHaveBeenCalled();
	expect(ctx.fillText.mock.calls[0][0]).toBe(options.translation.result);
});

it.each([
	false,
	true,
])("moves overlapping pills below wrapped text with comparison %s", (comparison) => {
	const { ctx, options } = setup(300, 100);
	const line = options.translation.lines[0];
	renderTranslatedScreenshot({
		...options,
		comparison,
		translation: { ...options.translation, lines: [line, line], results: ["一".repeat(400), "二"] },
	});
	const [first, second] = ctx.roundRect.mock.calls;
	expect(second[1]).toBeGreaterThan(first[1] + first[3]);
});
