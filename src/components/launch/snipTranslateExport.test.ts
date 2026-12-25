import { afterEach, expect, it, vi } from "vitest";
import {
	renderTranslatedScreenshot,
	sampleLineStyles,
	wrapCanvasText,
} from "./snipTranslateExport";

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
it.each([
	[24, "#f8fafc"],
	[210, "#0f172a"],
] as const)("samples background %i and uses contrasting ink", (channel, ink) => {
	const { ctx, options } = setup(300, 100);
	const { sourceCanvas, rect, translation, theme } = options;
	const data = new Uint8ClampedArray(sourceCanvas.width * sourceCanvas.height * 4).fill(channel);
	data.fill(255, data.length - 4);
	const getImageData = vi.fn(() => ({ data }));
	Object.assign(sourceCanvas, { getContext: () => ({ getImageData }) });
	const bg = `rgb(${channel}, ${channel}, ${channel})`;
	expect(sampleLineStyles(sourceCanvas, rect, translation.lines, theme)).toEqual([{ bg, ink }]);
	const fills: string[] = [];
	ctx.fill.mockImplementation(() => {
		fills.push(ctx.fillStyle);
	});
	renderTranslatedScreenshot(options);
	expect(fills).toEqual([bg]);
	expect(ctx.fillStyle).toBe(ink);
});
it("interleaves sorted full-width native bands, wrapped strips and the tail", () => {
	const { ctx, options, out } = setup(300, 100);
	const { sourceCanvas, translation } = options;
	translation.lines = [0.6, 0.1].map((y) => ({
		text: "line",
		box: { x: 0, y, width: 1, height: 0.1 },
	}));
	translation.results = ["last", "a".repeat(300)];
	renderTranslatedScreenshot({ ...options, comparison: true });
	const first = Math.ceil((2 * 12 * 1.38 + 8) * 2);
	const second = Math.ceil((12 * 1.38 + 8) * 2);
	expect(out.width).toBe(600);
	expect(out.height).toBe(200 + first + second);
	expect(ctx.drawImage.mock.calls).toEqual([
		[sourceCanvas, 0, 0, 600, 44, 0, 0, 600, 44],
		[sourceCanvas, 0, 44, 600, 100, 0, 44 + first, 600, 100],
		[sourceCanvas, 0, 144, 600, 56, 0, 144 + first + second, 600, 56],
	]);
	expect(ctx.fillRect).toHaveBeenCalledWith(0, 44, 600, first);
	expect(ctx.fillRect).toHaveBeenCalledWith(0, 144 + first, 600, second);
	expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual([
		"a".repeat(280),
		"a".repeat(20),
		"last",
	]);
	for (const [index, [, , y]] of ctx.fillText.mock.calls.entries()) {
		const top = index === 2 ? 144 + first : 44;
		expect(y).toBeGreaterThan(top);
		expect(y).toBeLessThan(top + (index === 2 ? second : first));
	}
});
it("samples distinct lines in one read and falls back when pixels are unavailable", () => {
	const {
		options: { rect, sourceCanvas },
	} = setup(300, 100);
	const lines = [0, 0.6].map((y) => ({ text: "line", box: { x: 0, y, width: 1, height: 0.3 } }));
	const data = new Uint8ClampedArray(sourceCanvas.width * sourceCanvas.height * 4);
	data.fill(230, data.length / 2);
	const getImageData = vi.fn(() => ({ data }));
	Object.assign(sourceCanvas, { getContext: () => ({ getImageData }) });
	expect(sampleLineStyles(sourceCanvas, rect, lines, "glass-dark")).toEqual([
		{ bg: "rgb(0, 0, 0)", ink: "#f8fafc" },
		{ bg: "rgb(230, 230, 230)", ink: "#0f172a" },
	]);
	expect(getImageData).toHaveBeenCalledOnce();
	getImageData.mockImplementationOnce(() => {
		throw Error("unreadable");
	});
	expect(sampleLineStyles(sourceCanvas, rect, lines, "glass-dark")[0]).toEqual({
		bg: "#0f172a",
		ink: "#f8fafc",
	});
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
	if (comparison) {
		expect(ctx.drawImage).toHaveBeenCalledOnce();
		const strips = ctx.fillRect.mock.calls;
		expect(strips[4][1]).toBe(strips[1][1] + strips[1][3]);
		return;
	}
	const [first, second] = ctx.roundRect.mock.calls;
	expect(second[1]).toBeGreaterThan(first[1] + first[3]);
});
