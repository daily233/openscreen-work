import { expect, it } from "vitest";
import { findMatchingRanges, normalizeSelectedTerm, splitTextByRanges } from "./snipWordMatch";

it("strips outer punctuation and rejects long or multiline terms", () => {
	expect(normalizeSelectedTerm(" （“[Ctrl+C]”）。 ")).toBe("Ctrl+C");
	expect(normalizeSelectedTerm("a".repeat(49))).toBe("");
	expect(normalizeSelectedTerm("hello\n")).toBe("");
	expect(normalizeSelectedTerm(" 【】 ")).toBe("");
});

it.each([
	["PNG xPNG png", ["png"], ["PNG", "png"]],
	["Ctrl+C or Ctrl+V", ["ctrl+c"], ["Ctrl+C"]],
	["12 123 12", ["12"], ["12", "12"]],
	["显示窗口", ["window", "窗口"], ["窗口"]],
	["请缩小屏幕", ["shrink", "减少；缩小的"], ["缩小"]],
	["open window", ["窗口", "windows"], ["window"]],
	["Translation options", ["翻译", "translated"], ["Translation"]],
	["shrinking or shrinks", ["shrink"], ["shrinking", "shrinks"]],
	["window windows", ["window"], ["window"]],
	["translate this", ["translation"], ["translate"]],
	["语言の本", ["本"], ["本"]],
	["縮小 機能", ["縮小する"], ["縮小"]],
	["한글 입력", ["한글로"], ["한글"]],
	["窗口设置", ["窗口", "口设", "窗口"], ["窗口设"]],
	["window", ["WINDOW"], ["window"]],
	["打开界面", ["window", "窗口"], []],
	["please reduce this", ["缩小", "shrink"], []],
	["please reduce this.", ["please reduce this"], []],
	["打开窗口", ["打开", "窗口"], []],
	["请打开窗口。", ["请打开窗口"], []],
	["he theater", ["e"], []],
	["theater", ["he"], []],
] as [string, string[], string[]][])("matches terms in %s", (text, candidates, expected) => {
	const parts = splitTextByRanges(text, findMatchingRanges(text, candidates));
	expect(parts.map((part) => part.text).join("")).toBe(text);
	expect(parts.filter((part) => part.matched).map((part) => part.text)).toEqual(expected);
});
it("preserves UTF-16 indices and sorts repeated matches", () => {
	expect(findMatchingRanges("🙂 PNG 42 PNG", ["42", "png", "PNG"])).toEqual([
		{ start: 3, end: 6 },
		{ start: 7, end: 9 },
		{ start: 10, end: 13 },
	]);
});
