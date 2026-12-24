import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../schema";
import {
	joinSegmentText,
	revertAllDocumentWordEdits,
	setDocumentWordTexts,
	withTranscript,
} from "./transcript";
import {
	alignEditedSegmentToWords,
	buildReplaceAllEdits,
	buildReplaceMatchEdits,
	findCrossWordMatches,
} from "./transcriptProofread";

function words(texts: string[], assetId = "a") {
	return texts.map((text, i) => ({
		id: String(i),
		assetId,
		startSec: i,
		endSec: i + 1,
		segmentId: "s",
		text,
	}));
}
function apply(
	source: ReturnType<typeof words>,
	changes: { assetId?: string; wordId: string; text: string }[],
) {
	return source.map(
		(w) =>
			changes.find((c) => c.wordId === w.id && (!c.assetId || c.assetId === w.assetId))?.text ??
			w.text,
	);
}
describe("sentence alignment", () => {
	it.each([
		{
			before: ["今", "天", "天", "气"],
			after: "今天天气真好",
			expected: ["今", "天", "天", "气真好"],
		},
		{ before: ["今", "天", "天", "气"], after: "今天天晴", expected: ["今", "天", "天", "晴"] },
		{ before: ["简", "易", "版"], after: "简版", expected: ["简", "", "版"] },
		{ before: ["试", "用", "版"], after: "新款", expected: ["新", "款", ""] },
		{ before: ["甲乙", "丙"], after: "一二三四五六", expected: ["一二三四", "五六"] },
		{ before: ["一", "二"], after: "𠀀𠀁", expected: ["𠀀", "𠀁"] },
		{ before: ["Hello", "wurld", "!"], after: "Hello world!", expected: ["Hello", "world", "!"] },
		{
			before: ["we", "use", "it"],
			after: "we really use it",
			expected: ["we", "really use", "it"],
		},
		{
			before: ["我", "爱", "Open", "Screen", "软件"],
			after: "我爱 OpenScreen 软件",
			expected: ["我", "爱", "OpenScreen", "", "软件"],
		},
		{ before: [" a ", "", "b"], after: " ", expected: ["", "", ""] },
		{
			before: ["one", "too", "three"],
			after: " one two three ",
			expected: ["one", "two", "three"],
		},
	])("maps $after to the original timing slots", ({ before, after, expected }) => {
		const source = words(before);
		const edits = alignEditedSegmentToWords(source, after);
		expect(apply(source, edits)).toEqual(expected);
		expect(edits.every((e) => before[Number(e.wordId)] !== e.text)).toBe(true);
		expect(joinSegmentText(apply(source, edits))).toBe(after.trim());
	});
	it("avoids rewriting unchanged text", () =>
		expect(alignEditedSegmentToWords(words(["你", "好", "AI"]), "你好 AI")).toEqual([]));
});
describe("cross-word edits", () => {
	it("skips removed tokens and respects asset boundaries", () => {
		const source = words(["简", "错", "易", "简"]).map((w, i) => ({ ...w, removed: i === 1 }));
		source.push({ ...words(["易"], "b")[0], removed: false });
		const hits = findCrossWordMatches(source, "简易");
		expect(hits).toEqual([
			{
				assetId: "a",
				startWordIndex: 0,
				endWordIndex: 2,
				wordIds: ["0", "2"],
				startSec: 0,
				matchText: "简易",
				startOffsetInFirst: 0,
				endOffsetInLast: 1,
			},
		]);
		expect(apply(source, buildReplaceMatchEdits(source, hits[0], "剪辑"))).toEqual([
			"剪",
			"错",
			"辑",
			"简",
			"易",
		]);
	});
	it.each(["open screen", "OpenScreen"])("finds %s with partial edges", (query) => {
		const source = words(["preOpen", "ScreenX"]);
		const [hit] = findCrossWordMatches(source, query);
		expect(hit).toMatchObject({
			startOffsetInFirst: 3,
			endOffsetInLast: 6,
			matchText: "Open Screen",
		});
		expect(joinSegmentText(apply(source, buildReplaceMatchEdits(source, hit, "Studio")))).toBe(
			"preStudioX",
		);
	});
	it("escapes literal queries and replaces repeated hits from the right", () => {
		const source = words(["a.a.", "a."]);
		expect(findCrossWordMatches(source, " ")).toEqual([]);
		expect(
			apply(source, buildReplaceAllEdits(source, findCrossWordMatches(source, "a."), "XY")),
		).toEqual(["XYXY", "XY"]);
	});
	it("combines adjacent matches sharing a timing slot", () => {
		const source = words(["简", "易简", "易"]);
		const edits = buildReplaceAllEdits(source, findCrossWordMatches(source, "简易"), "剪辑器");
		expect(joinSegmentText(apply(source, edits))).toBe("剪辑器剪辑器");
	});
	it("updates the primary mirror, preserves provenance and reverts by asset or globally", () => {
		const base = createEmptyDocument({ title: "Test", projectId: "p" });
		let doc = { ...base, project: { ...base.project, primaryAssetId: "a" } } as typeof base;
		for (const assetId of ["a", "b"]) {
			doc = withTranscript(doc, {
				assetId,
				language: "zh",
				words: words(["简", "易"], assetId),
				segments: [
					{ id: "s", kind: "speech", text: "简易", startSec: 0, endSec: 2, wordIds: ["0", "1"] },
				],
			});
		}
		const source = doc.transcripts.flatMap((t) =>
			words(
				t.words.map((w) => w.text),
				t.assetId,
			),
		);
		const edits = buildReplaceAllEdits(source, findCrossWordMatches(source, "简易"), "剪辑");
		const changed = setDocumentWordTexts(doc, edits);
		expect(setDocumentWordTexts(changed, edits)).toBe(changed);
		expect(changed.transcript).toBe(changed.transcripts.find((t) => t.assetId === "a"));
		expect(changed.transcript?.segments[0].text).toBe("剪辑");
		const twice = setDocumentWordTexts(changed, [{ assetId: "a", wordId: "0", text: "编" }]);
		expect(twice.transcript?.words[0]).toMatchObject({
			text: "编",
			originalText: "简",
			source: "user",
			startSec: 0,
			endSec: 1,
		});
		const partial = revertAllDocumentWordEdits(twice, ["b"]);
		expect(partial.transcript?.segments[0].text).toBe("编辑");
		expect(partial.transcripts.find((t) => t.assetId === "b")?.segments[0].text).toBe("简易");
		const restored = revertAllDocumentWordEdits(partial);
		expect(restored.transcript).toEqual(doc.transcript);
		expect(revertAllDocumentWordEdits(restored)).toBe(restored);
	});
});
