import { afterEach, expect, it, vi } from "vitest";
import {
	computeComparisonSlots,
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
		save: vi.fn(),
		restore: vi.fn(),
		clip: vi.fn(),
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
const area = { x: 50, y: 100, width: 400, height: 200 };
function lineAt(x: number, y: number, height = 0.05) {
	return { text: "line", box: { x, y, width: 0.2, height } };
}
it("orders boxed lines by row and column and reserves the nearest adjacent column", () => {
	const slots = computeComparisonSlots(
		[lineAt(0.75, 0.1), { text: "unboxed" }, lineAt(0.1, 0.1), lineAt(0.45, 0.11)],
		area,
	);
	expect(slots.map((s) => s.i)).toEqual([2, 0, 3]);
	expect(slots[0]).toMatchObject({ left: 40, top: 20, minWidth: 80, maxWidth: 136 });
	expect(slots[1]).toMatchObject({ left: 300, maxWidth: 100 });
});
it("keeps long translations clear of staggered columns within the same ruby band", () => {
	const [left, right] = computeComparisonSlots([lineAt(0.1, 0.1), lineAt(0.6, 0.2)], area);
	expect(left.top + left.height).toBeGreaterThan(right.top);
	expect(left.left + left.maxWidth).toBe(right.left - 4);
});
it("limits compact rows to the next overlapping line and caps sparse space", () => {
	const [first, other, last] = computeComparisonSlots(
		[lineAt(0.1, 0.1), lineAt(0.6, 0.15), lineAt(0.12, 0.2, 0.1)],
		area,
	);
	expect(first).toMatchObject({ height: 19, compact: true, origFontSize: 8.5, transFontSize: 9.5 });
	expect(first.top + first.height + 1).toBe(last.top);
	expect(other).toMatchObject({
		top: 30,
		height: 30,
		compact: false,
		origFontSize: 10.5,
		transFontSize: 11.5,
	});
	expect(last).toMatchObject({ height: 43, compact: false, up: false });
	expect(last.origFontSize).toBeCloseTo(15.6);
	expect(last.transFontSize).toBeCloseTo(17.6);
});
it("pushes coincident boxes down in input order and anchors low rows upward", () => {
	const line = lineAt(0.2, 0.6);
	const slots = computeComparisonSlots([line, line, line], area);
	expect(slots.map(({ i, top, height, up }) => [i, top, height, up])).toEqual([
		[0, 120, 30, true],
		[1, 151, 30, true],
		[2, 182, 18, true],
	]);
});
it("paints paired text within sampled column bounds on one native screenshot", () => {
	const { ctx, options, out } = setup(400, 200);
	const { sourceCanvas, translation } = options;
	const pixels = new Uint8ClampedArray(sourceCanvas.width * sourceCanvas.height * 4).fill(32);
	Object.assign(sourceCanvas, { getContext: () => ({ getImageData: () => ({ data: pixels }) }) });
	const fills: string[] = [];
	ctx.fill.mockImplementation(() => fills.push(ctx.fillStyle));
	translation.lines = [lineAt(0.6, 0.1), lineAt(0.1, 0.1), lineAt(0.1, 0.2)];
	translation.results = ["right", "a".repeat(300), "below"];
	renderTranslatedScreenshot({ ...options, comparison: true });
	expect(out).toMatchObject({ width: 800, height: 400 });
	expect(ctx.drawImage.mock.calls).toEqual([[sourceCanvas, 0, 0]]);
	expect(ctx.scale).toHaveBeenCalledWith(2, 2);
	expect(ctx.roundRect.mock.calls).toEqual([
		[40, 20, 196, 19, 3],
		[240, 20, 80, 30, 3],
		[40, 40, 80, 30, 3],
	]);
	expect(fills).toEqual(Array(3).fill("rgb(32, 32, 32)"));
	expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual([
		"line",
		translation.results[1],
		"line",
		"right",
		"line",
		"below",
	]);
	for (const [index, [left, top, width, height]] of ctx.roundRect.mock.calls.entries()) {
		expect(ctx.fillText.mock.calls[2 * index]).toEqual([
			"line",
			left + 4,
			top + height * 0.27,
			width - 8,
		]);
		expect(ctx.fillText.mock.calls[2 * index + 1].slice(1)).toEqual([
			left + 7,
			top + height * 0.74,
			width - 10,
		]);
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
	const { ctx, options, out } = setup(300, 100);
	const line = options.translation.lines[0];
	renderTranslatedScreenshot({
		...options,
		comparison,
		translation: { ...options.translation, lines: [line, line], results: ["一".repeat(400), "二"] },
	});
	if (comparison) {
		expect(ctx.drawImage).toHaveBeenCalledOnce();
		expect(out).toMatchObject({ width: 600, height: 212 });
		expect(ctx.roundRect.mock.calls).toEqual([
			[285, 95, 15, 5, 3],
			[285, 101, 15, 5, 3],
		]);
	}
	const [first, second] = ctx.roundRect.mock.calls;
	expect(second[1]).toBeGreaterThan(first[1] + first[3]);
});
