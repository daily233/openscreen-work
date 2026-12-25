import { expect, it } from "vitest";
import type { AxcutDocument, AxcutTranscript } from "../schema";
import {
	deleteCaptionItem,
	getStoredCaptionTrack,
	insertCaptionItem,
	mergeCaptionItems,
	moveOrResizeCaptionItem,
	splitCaptionItem,
	stripCaptionPunctuation,
	updateCaptionItemText,
	withStoredCaptionTrack,
} from "./captionTrack";
import {
	captionLinesForAsset,
	deriveCaptionCues,
	resolveEditableCaptionItems,
	visualCharUnits,
} from "./cues";
import { DEFAULT_CAPTION_SETTINGS, getCaptionSettings, patchCaptionSettings } from "./settings";

const settings = { ...DEFAULT_CAPTION_SETTINGS, maxCharsPerLine: 6 };
const items = [
	{ id: "a", startMs: 100, endMs: 1100, text: "今天很好" },
	{ id: "b", startMs: 1500, endMs: 2200, text: "明天呢？" },
];
const doc = { legacyEditor: { keep: 1 } } as unknown as AxcutDocument;
function lines(text: string, splitByPunctuation = true) {
	const transcript = { words: [{ startSec: 0, endSec: 4, text }] } as AxcutTranscript;
	return captionLinesForAsset(transcript, { ...settings, splitByPunctuation }, {});
}
it("splits whole CJK tokens at clauses and interpolates character times", () => {
	const result = lines("你好，今天天气好。再见！");
	expect(result.map((i) => i.text)).toEqual(["你好，", "今天天气好。", "再见！"]);
	expect(result[0].endSec).toBeCloseTo(1);
	expect(lines("你好！再见。", false)).toHaveLength(1);
	expect(lines("你好！再见。")).toHaveLength(2);
	expect(lines("一二三四五六七").map((i) => i.text)).toEqual(["一二三四五", "六七"]);
	expect(visualCharUnits("中Ａ 3")).toBe(3);
	expect(lines("abcdefghijklmnopqrstuvw").every((i) => visualCharUnits(i.text) <= 6)).toBe(true);
});
it("round trips settings and keeps punctuation in editable items", () => {
	const next = patchCaptionSettings(doc, {
		maxCharsPerLine: 55,
		splitByPunctuation: false,
		stripPunctuation: true,
	});
	expect(getCaptionSettings(next)).toMatchObject({
		maxCharsPerLine: 40,
		splitByPunctuation: false,
		stripPunctuation: true,
	});
	expect(stripCaptionPunctuation("don't，  3.14、好！…")).toBe("don't 3.14 好");
	const manual = withStoredCaptionTrack(next, { lane: "recording", items });
	expect(resolveEditableCaptionItems(manual, settings, {})).toEqual({ items, isManual: true });
	expect(
		deriveCaptionCues(manual, { ...settings, enabled: true, stripPunctuation: true }, {})[1].text,
	).toBe("明天呢");
	expect(getStoredCaptionTrack(withStoredCaptionTrack(manual, null))).toBeNull();
	expect(manual.legacyEditor?.keep).toBe(1);
});
it("edits, deletes, splits proportionally and rejoins without changing the original", () => {
	expect(updateCaptionItemText(items, "a", " 新 ")[0].text).toBe("新");
	expect(updateCaptionItemText(items, "a", " ")).toEqual(deleteCaptionItem(items, "a"));
	const split = splitCaptionItem(items, "a", 1);
	expect(split[0].endMs).toBe(350);
	expect(split[1].startMs).toBe(350);
	expect(splitCaptionItem(items, "a", 0)[0].endMs).toBe(600);
	expect(mergeCaptionItems(split, "a", split[1].id)).toEqual(items);
	expect(items[0].text).toBe("今天很好");
});
it("fits moves, trims and insertions between neighbours", () => {
	expect(moveOrResizeCaptionItem(items, "a", "move", 1200, 2200, 3000)[0]).toMatchObject({
		startMs: 500,
		endMs: 1500,
	});
	expect(moveOrResizeCaptionItem(items, "b", "start", 0, 2200, 3000)[1].startMs).toBe(1100);
	expect(moveOrResizeCaptionItem(items, "a", "end", 100, 10, 3000)[0].endMs).toBe(200);
	expect(insertCaptionItem(items, 1200, 2000, "中间", 3000)[1]).toMatchObject({
		startMs: 1200,
		endMs: 1500,
		text: "中间",
	});
});

it("keeps standalone punctuation with the previous word and breaks at a 240 ms pause", () => {
	const transcript = {
		words: [
			{ text: "第一", startSec: 0, endSec: 0.5 },
			{ text: "。", startSec: 0.5, endSec: 0.6 },
			{ text: "第二", startSec: 0.6, endSec: 1 },
			{ text: "第三", startSec: 1.24, endSec: 2 },
		],
	} as AxcutTranscript;
	expect(captionLinesForAsset(transcript, settings, {}).map((line) => line.text)).toEqual([
		"第一。",
		"第二",
		"第三",
	]);
});
it("ignores mismatched tracks and keeps disabled auto cues editable", () => {
	const project = {
		timeline: {
			clips: [
				{
					assetId: "asset",
					sourceStartSec: 0,
					sourceEndSec: 2,
					timelineStartSec: 0,
					timelineEndSec: 2,
				},
			],
			trimRanges: [],
		},
		transcripts: [{ assetId: "asset", words: [{ text: "原文。", startSec: 0, endSec: 2 }] }],
	} as unknown as AxcutDocument;
	const other = withStoredCaptionTrack(project, { lane: "voiceover", items });
	const hidden = { ...settings, enabled: false, stripPunctuation: true };
	expect(resolveEditableCaptionItems(other, hidden, {})).toMatchObject({
		isManual: false,
		items: [{ text: "原文。" }],
	});
	expect(deriveCaptionCues(other, hidden, {})).toEqual([]);
	expect(deriveCaptionCues(other, { ...hidden, enabled: true }, {})[0].text).toBe("原文");
	expect(
		getStoredCaptionTrack({
			...doc,
			legacyEditor: { captionTrack: { lane: "recording", items: [null] } },
		}),
	).toBeNull();
});
it("keeps the opposite edge fixed and refuses impossible gaps", () => {
	expect(moveOrResizeCaptionItem(items, "a", "start", 1400, 1100, 3000)[0]).toMatchObject({
		startMs: 1000,
		endMs: 1100,
	});
	expect(insertCaptionItem([{ ...items[0], startMs: 0 }], 500, 2000, "新", 1100)).toHaveLength(1);
	expect(splitCaptionItem([{ ...items[0], endMs: 180 }], "a", 2)).toHaveLength(1);
});
