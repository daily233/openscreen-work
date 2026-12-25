export type TextRange = { start: number; end: number };

type WordSegmenter = {
	segment(value: string): Iterable<{ segment: string; index: number; isWordLike?: boolean }>;
};
const SegmenterCtor = (
	Intl as typeof Intl & {
		Segmenter?: new (
			locale: undefined,
			options: { granularity: "word" | "grapheme" },
		) => WordSegmenter;
	}
).Segmenter;

export function normalizeSelectedTerm(raw: string): string {
	if (/[\r\n\u2028\u2029]/.test(raw)) return "";
	const term = raw.replace(
		/^[\s"'“”‘’()（）【】[\],.;:!?，。！？；：、]+|[\s"'“”‘’()（）【】[\],.;:!?，。！？；：、]+$/g,
		"",
	);
	return term.length <= 48 ? term : "";
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
function stem(word: string) {
	const root = word.toLowerCase().replace(/(?:ions?|ing|ed|es|s|e)$/, "");
	return root.length >= 4 ? root : word.toLowerCase();
}

function merge(ranges: readonly TextRange[]) {
	const sorted = [...ranges].sort((a, b) => a.start - b.start);
	const merged: TextRange[] = [];
	for (const range of sorted) {
		const prev = merged[merged.length - 1];
		if (prev && range.start < prev.end) prev.end = Math.max(prev.end, range.end);
		else merged.push({ ...range });
	}
	return merged;
}

export function findMatchingRanges(
	partnerText: string,
	candidates: readonly string[],
): TextRange[] {
	const exact: TextRange[] = [],
		stems: TextRange[] = [],
		partial: TextRange[] = [],
		single: TextRange[] = [];
	let longest = 1;
	function collect(term: string, out: TextRange[]) {
		const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const left = /^\w/.test(term) ? "\\b" : "";
		const right = /\w$/.test(term) ? "\\b" : "";
		for (const match of partnerText.matchAll(new RegExp(left + escaped + right, "giu"))) {
			out.push({ start: match.index, end: match.index + term.length });
		}
	}
	for (const raw of candidates.flatMap((value) => value.split(/[/；;、,，\n]/))) {
		const term = normalizeSelectedTerm(raw);
		if (!term) continue;
		const chars = Array.from(term);
		if (chars.length === 1) {
			if (cjk.test(term)) collect(term, single);
			continue;
		}
		collect(term, exact);
		if (exact.length) continue;
		if (/^[a-z]{4,}$/i.test(term)) {
			const root = stem(term);
			for (const { 0: word, index } of partnerText.matchAll(/\b[a-z]{4,}\b/gi)) {
				if (stem(word) === root || word.toLowerCase().startsWith(term.toLowerCase()))
					stems.push({ start: index, end: index + word.length });
			}
		}
		if (stems.length || !cjk.test(term)) continue;
		for (let start = 0; start < chars.length; start++) {
			let piece = "";
			for (const char of chars.slice(start)) {
				if (!cjk.test(char)) break;
				piece += char;
				if (!partnerText.includes(piece)) break;
				const length = Array.from(piece).length;
				if (length < 2 || length < longest) continue;
				if (length > longest) partial.length = 0;
				longest = length;
				collect(piece, partial);
			}
		}
	}
	const ranges = merge([exact, stems, partial, single].find((group) => group.length) ?? []);
	// Reject a lookup echoing a whole multi-word line, even with outer punctuation.
	const line = normalizeSelectedTerm(partnerText);
	if (
		ranges.length > 1 &&
		ranges.map(({ start, end }) => partnerText.slice(start, end)).join("") === line
	)
		return [];
	if (line && ranges.length === 1 && partnerText.slice(ranges[0].start, ranges[0].end) === line) {
		if (/\s/.test(line)) return [];
		if (
			cjk.test(line) &&
			SegmenterCtor &&
			Array.from(new SegmenterCtor(undefined, { granularity: "word" }).segment(line)).filter(
				(part) => part.isWordLike,
			).length > 1
		)
			return [];
	}
	return ranges;
}

export function splitTextByRanges(
	text: string,
	ranges: readonly TextRange[],
): Array<{ text: string; matched: boolean }> {
	const parts = [];
	let cursor = 0;
	for (const { start, end } of merge(ranges)) {
		if (start > cursor) parts.push({ text: text.slice(cursor, start), matched: false });
		parts.push({ text: text.slice(start, end), matched: true });
		cursor = end;
	}
	if (cursor < text.length) parts.push({ text: text.slice(cursor), matched: false });
	return parts;
}
