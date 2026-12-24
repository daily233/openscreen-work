import { joinSegmentText, type TranscriptWordEdit } from "./transcript";

interface Word {
	id: string;
	text: string;
}
interface SearchWord extends Word {
	assetId: string;
	startSec: number;
	removed?: boolean;
}
export interface TranscriptMatch {
	assetId: string;
	startWordIndex: number;
	endWordIndex: number;
	wordIds: string[];
	startSec: number;
	matchText: string;
	startOffsetInFirst: number;
	endOffsetInLast: number;
}

// Split only where the transcript joiner can reproduce the exact boundary.
// A Latin run without spaces must stay together, even when it replaces two slots.
function units(text: string) {
	const chars = Array.from(text);
	const parts: string[] = [];
	let start = 0;
	for (let i = 1; i < chars.length; i++) {
		if (!chars[i].trim()) continue;
		const left = chars.slice(start, i).join("");
		if (joinSegmentText([left, chars[i]]) === left + chars[i]) {
			parts.push(left);
			start = i;
		}
	}
	if (text) parts.push(chars.slice(start).join(""));
	return parts;
}

export function alignEditedSegmentToWords(
	words: readonly Word[],
	editedText: string,
): { wordId: string; text: string }[] {
	const target = editedText.trim();
	const values = words.map((w) => w.text);
	if (!words.length) return [];
	if (!target) return words.filter((w) => w.text !== "").map((w) => ({ wordId: w.id, text: "" }));
	if (joinSegmentText(values) === target) return [];
	// Anchor complete unchanged words on either side. Leave one slot for
	// insertions, preferring the preceding slot for an appended phrase.
	let lo = 0,
		hi = words.length,
		rest = target;
	while (lo + 1 < hi) {
		const token = values[lo].trim();
		if (!rest.startsWith(token)) break;

		const tail = rest.slice(token.length).trimStart();
		if (joinSegmentText([token, tail]) !== rest) break;
		rest = tail;
		lo++;
	}
	while (hi > lo + 1) {
		const token = values[hi - 1].trim();
		if (!rest.endsWith(token)) break;
		const head = rest.slice(0, rest.length - token.length).trimEnd();
		if (joinSegmentText([head, token]) !== rest) break;
		rest = head;
		hi--;
	}

	const parts = units(rest);
	const weights = values.slice(lo, hi).map((v) => Math.max(1, Array.from(v.trim()).length));
	const total = weights.reduce((a, b) => a + b, 0);
	let weight = 0,
		offset = 0;
	for (let i = lo; i < hi; i++) {
		weight += weights[i - lo];
		const end =
			parts.length <= hi - lo
				? Math.min(parts.length, i - lo + 1)
				: Math.min(
						parts.length - (hi - i - 1),
						Math.max(offset + 1, Math.round((parts.length * weight) / total)),
					);
		const text = parts.slice(offset, end).join("").trim();
		if (values[i].trim() !== text) values[i] = text;
		offset = end;
	}
	// Punctuation can depend on the preceding non-punctuation token.
	if (joinSegmentText(values) !== target) {
		values.fill("", lo, hi);
		values[lo] = rest;
		if (joinSegmentText(values) !== target) {
			values.fill("");
			values[0] = target;
		}
	}
	return words.flatMap((word, i) =>
		values[i] === word.text ? [] : [{ wordId: word.id, text: values[i] }],
	);
}

export function findCrossWordMatches(
	words: readonly SearchWord[],
	query: string,
): TranscriptMatch[] {
	const needle = query.replace(/\s+/gu, "");
	if (!needle) return [];
	const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
	const matches: TranscriptMatch[] = [];
	let i = 0;
	while (i < words.length) {
		const assetId = words[i].assetId;
		const spans: { index: number; start: number; end: number }[] = [];
		const blockStart = i;
		while (i < words.length && words[i].assetId === assetId) i++;
		const joined = joinSegmentText(
			words.slice(blockStart, i).map((w) => (w.removed ? "" : w.text)),
			(index, start, end) => spans.push({ index: blockStart + index, start, end }),
		);
		// Use UTF-16 offsets for String.slice and RegExp.index, including astral Han.
		const offsets: number[] = [];
		const compact = joined.replace(/[\s\S]/g, (char, index: number) => {
			if (!char.trim()) return "";
			offsets.push(index);
			return char;
		});
		let first = 0;
		for (const hit of compact.matchAll(pattern)) {
			const start = offsets[hit.index ?? 0],
				end = offsets[(hit.index ?? 0) + hit[0].length - 1] + 1;
			while (spans[first].end <= start) first++;
			let last = first;
			while (spans[last].end < end) last++;
			const a = spans[first],
				b = spans[last];
			const leading = (index: number) =>
				words[index].text.length - words[index].text.trimStart().length;
			matches.push({
				assetId,
				startWordIndex: a.index,
				endWordIndex: b.index,
				wordIds: spans.slice(first, last + 1).map((s) => words[s.index].id),
				startSec: words[a.index].startSec,
				matchText: joined.slice(start, end),
				startOffsetInFirst: start - a.start + leading(a.index),
				endOffsetInLast: end - b.start + leading(b.index),
			});
		}
	}
	return matches;
}

export function buildReplaceMatchEdits(
	words: readonly SearchWord[],
	match: TranscriptMatch,
	replacement: string,
): TranscriptWordEdit[] {
	return buildReplaceAllEdits(words, [match], replacement);
}

// A word may contain the end of one match and the start of another.
// Assemble the replacements against original offsets before redistributing
// the text so a length change cannot move any later match.
export function buildReplaceAllEdits(
	words: readonly SearchWord[],
	matches: readonly TranscriptMatch[],
	replacement: string,
): TranscriptWordEdit[] {
	const edits: TranscriptWordEdit[] = [];
	for (let i = 0; i < matches.length; i++) {
		const first = matches[i];
		let last = first;
		let text = words[first.startWordIndex].text.slice(0, first.startOffsetInFirst) + replacement;
		while (matches[i + 1]?.startWordIndex === last.endWordIndex) {
			const next = matches[++i];
			text +=
				words[last.endWordIndex].text.slice(last.endOffsetInLast, next.startOffsetInFirst) +
				replacement;
			last = next;
		}
		text += words[last.endWordIndex].text.slice(last.endOffsetInLast);
		const span = words
			.slice(first.startWordIndex, last.endWordIndex + 1)
			.filter((w) => !w.removed && w.text.trim());
		for (const edit of alignEditedSegmentToWords(span, text))
			edits.push({ ...edit, assetId: first.assetId });
	}
	return edits;
}
