// Source transcript seconds project through clips to editable timeline milliseconds.

import type { AnnotationRegion } from "@/components/video-editor/types";
import {
	dedupeAdjacentCaptionRepeats,
	finalizeCaptionSegmentsForPlayback,
	groupTimedCaptionWordsIntoLines,
	splitMergedCaptionsByWordBounds,
} from "@/lib/captioning/annotationsFromCaptions";
import type { CaptionSegment } from "@/lib/captioning/transcribe";
import { joinSegmentText } from "../document/transcript";
import type { AxcutDocument, AxcutTranscript } from "../schema";
import {
	lanePlacements,
	placementRawSec,
	type TranscriptPlacement,
} from "../timeline/aggregated-transcript";
import { removedRawSpans } from "../timeline/programme-time";
import {
	getStoredCaptionTrack,
	normalizeCaptionItems,
	stripCaptionPunctuation,
} from "./captionTrack";
import {
	type CaptionAnchorV,
	type CaptionSettings,
	captionBackgroundCss,
	captionBoxRect,
	resolveCaptionLane,
} from "./settings";
import { type CaptionTranslations, captionTranslationUnits } from "./translations";

/** One on-screen caption line, in whichever time base the producer documented. */
export interface CaptionCue {
	id: string;
	startMs: number;
	endMs: number;
	text: string;
}

/** Captions draw above every user annotation so a blur or a sticker can't bury
 *  the subtitle. Well clear of the annotation z-range, which counts up from 1. */
export const CAPTION_Z_INDEX_BASE = 100_000;

function toCaptionSegments(transcript: AxcutTranscript): CaptionSegment[] {
	return transcript.words
		.filter((word) => word.text.trim().length > 0)
		.map((word) => ({
			startSec: word.startSec,
			endSec: word.endSec,
			text: word.text,
		}));
}

function segmentWordsAsCaptionSegments(
	transcript: AxcutTranscript,
	segmentId: string,
): CaptionSegment[] {
	const segment = transcript.segments.find((s) => s.id === segmentId);
	if (!segment) return [];
	const byId = new Map(transcript.words.map((w) => [w.id, w]));
	return segment.wordIds
		.map((id) => byId.get(id))
		.filter((w): w is NonNullable<typeof w> => w !== undefined && w.text.trim().length > 0)
		.map((w) => ({ startSec: w.startSec, endSec: w.endSec, text: w.text }));
}

/**
 * Spread a piece of text across a span as one entry per word, timed by character
 * weight. This is how translated text gets timings: a translation has its own
 * word count and word order, so the source's per-word timestamps cannot carry
 * over — but the span it was spoken in can, and does.
 */
function textAsPseudoWords(startSec: number, endSec: number, text: string): CaptionSegment[] {
	const trimmed = text.trim();
	if (!trimmed) return [];
	return splitMergedCaptionsByWordBounds([{ startSec, endSec, text: trimmed }], 1, 1);
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]/u;
export function visualCharUnits(text: string) {
	let units = 0;
	for (const ch of text)
		units += cjk.test(ch) || /[\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u.test(ch) ? 1 : 0.5;
	return units;
}

function speakingCharUnits(text: string) {
	return visualCharUnits(text.replace(/[，。！？、；：,.!?;:…）)》」』】”]+/gu, ""));
}

function expandWord(word: CaptionSegment, limit: number) {
	// Keep a Latin run intact unless it cannot fit even on an empty line.
	const tokens: string[] = [];
	let run = "";
	function flushRun() {
		if (!run) return;
		const chars = Array.from(run);
		const count = Math.max(1, Math.ceil(visualCharUnits(run) / limit));
		const size = Math.ceil(chars.length / count);
		for (let i = 0; i < chars.length; ) {
			let end = Math.min(i + size, chars.length);
			while (end > i + 1 && visualCharUnits(chars.slice(i, end).join("")) > limit) end--;
			tokens.push(chars.slice(i, end).join(""));
			i = end;
		}
		run = "";
	}
	for (const ch of word.text.trim()) {
		if (/\s/u.test(ch)) {
			flushRun();
			continue;
		}
		if (/[，。！？、；：,.!?;:…）)》」』】”]/u.test(ch) && !(ch === "." && /\d$/u.test(run))) {
			flushRun();
			const previous = tokens.length - 1;
			if (previous >= 0 && visualCharUnits(tokens[previous] + ch) <= limit) tokens[previous] += ch;
			else tokens.push(ch);
			continue;
		}
		if (cjk.test(ch)) {
			flushRun();
			tokens.push(ch);
		} else run += ch;
	}
	flushRun();
	const spoken = tokens.reduce((sum, p) => sum + speakingCharUnits(p), 0);
	const units = spoken ? speakingCharUnits : visualCharUnits;
	const weight = spoken || tokens.reduce((sum, p) => sum + visualCharUnits(p), 0);
	let used = 0;
	const time = () => word.startSec + ((word.endSec - word.startSec) * used) / weight;
	return tokens.map((text) => {
		const startSec = time();
		used += units(text);
		return { text, startSec, endSec: time() };
	});
}

function visualLines(stream: CaptionSegment[], settings: CaptionSettings) {
	const limit = Math.max(1, settings.maxCharsPerLine);
	const atoms: CaptionSegment[] = [];
	for (const word of stream) {
		for (const atom of expandWord(word, limit)) {
			const prev = atoms[atoms.length - 1];
			if (
				prev &&
				atom.startSec - prev.endSec < 0.24 &&
				/^[，。！？、；：,.!?;:…）)》」』】”]+$/u.test(atom.text) &&
				visualCharUnits(prev.text + atom.text) <= limit
			) {
				prev.text += atom.text;
				prev.endSec = atom.endSec;
			} else atoms.push(atom);
		}
	}
	const lines: CaptionSegment[] = [];
	const strong = /[。！？!?;；][」』）】”]*$/u,
		soft = /[，、,:：]$/u;
	const join = (i: number, j: number) => joinSegmentText(atoms.slice(i, j).map((a) => a.text));
	// Index the joined widths once so balancing long uninterrupted speech does
	// not repeatedly scan the entire remaining transcript. A standalone mark can
	// inherit its neighbour's script, so rejoin slices starting on punctuation.
	const starts: number[] = [];
	const ends: number[] = [];
	let total = 0;
	let previousEnd = 0;
	joinSegmentText(
		atoms.map((atom) => atom.text),
		(index, start, end) => {
			total += (start - previousEnd) * 0.5;
			starts.push(total);
			total += visualCharUnits(atoms[index].text);
			ends.push(total);
			previousEnd = end;
		},
	);
	const width = (i: number, j: number) => {
		if (i === j) return 0;
		return /^[\p{P}]+$/u.test(atoms[i].text)
			? visualCharUnits(join(i, j))
			: ends[j - 1] - starts[i];
	};
	function cutLine(i: number, runEnd: number) {
		const remaining = width(i, runEnd);
		if (remaining <= limit) return runEnd;
		const linesNeeded = Math.ceil(remaining / limit);
		const target = remaining / linesNeeded;
		let maxJ = i + 1;
		while (maxJ < runEnd && width(i, maxJ + 1) <= limit) maxJ++;
		let minJ = i + 1;
		while (minJ < maxJ && width(minJ, runEnd) > (linesNeeded - 1) * limit) minJ++;

		let balanced = minJ;
		let preferred = 0;
		let leadIn = 0;
		for (let j = i + 1; j <= maxJ; j++) {
			const units = width(i, j);
			const closer = (best: number) =>
				!best || Math.abs(units - target) <= Math.abs(width(i, best) - target);
			if (j >= minJ && closer(balanced)) balanced = j;
			if (!settings.splitByPunctuation || !soft.test(atoms[j - 1].text)) continue;
			if (units < Math.min(2.5, target * 0.45)) {
				// A short lead-in can stand alone if the following clause already needs wrapping.
				let k = j;
				while (k < runEnd && width(j, k) <= limit && !soft.test(atoms[k].text)) k++;
				if (width(j, Math.min(k + 1, runEnd)) <= limit) continue;
			}
			if (j >= minJ) {
				if (closer(preferred)) preferred = j;
			} else if (closer(leadIn)) leadIn = j;
		}
		return preferred || leadIn || balanced;
	}

	for (let i = 0; i < atoms.length; ) {
		let runEnd = i + 1;
		while (runEnd < atoms.length) {
			const prev = atoms[runEnd - 1];
			if (
				atoms[runEnd].startSec - prev.endSec >= 0.24 - 1e-9 ||
				(settings.splitByPunctuation && strong.test(prev.text))
			)
				break;
			runEnd++;
		}
		while (i < runEnd) {
			const j = cutLine(i, runEnd);
			lines.push({ text: join(i, j), startSec: atoms[i].startSec, endSec: atoms[j - 1].endSec });
			i = j;
		}
	}
	return lines;
}
export function captionLinesForAsset(
	transcript: AxcutTranscript,
	settings: CaptionSettings,
	translations: CaptionTranslations,
): CaptionSegment[] {
	const minWords = settings.minWordsPerLine;
	const maxWords = settings.maxWordsPerLine;

	// Whisper repeats a phrase across chunk boundaries often enough that raw lines
	// would stutter on screen; the dedupe + overlap trim are the same pass the old
	// caption generator ran before writing annotations, kept because the artefact
	// is in the transcript, not in how it used to be stored.
	const polish = (lines: CaptionSegment[]) =>
		finalizeCaptionSegmentsForPlayback(dedupeAdjacentCaptionRepeats(lines));

	const stream =
		settings.language === null
			? originalWordStream(transcript)
			: translatedWordStream(transcript, translations, settings.language);

	if (stream.length === 0) return [];
	if (stream.some((w) => cjk.test(w.text) || visualCharUnits(w.text) > settings.maxCharsPerLine))
		return visualLines(stream, settings);
	return polish(groupTimedCaptionWordsIntoLines(stream, minWords, maxWords));
}

function originalWordStream(transcript: AxcutTranscript): CaptionSegment[] {
	const words = toCaptionSegments(transcript);
	if (words.length > 0) return words;
	// A transcript with segments but no words (hand-authored / imported) still
	// deserves captions — spread each segment's own text across its span.
	return transcript.segments.flatMap((s) => textAsPseudoWords(s.startSec, s.endSec, s.text));
}

function translatedWordStream(
	transcript: AxcutTranscript,
	translations: CaptionTranslations,
	language: string,
): CaptionSegment[] {
	const translated = translations[language]?.byAsset[transcript.assetId] ?? {};
	return captionTranslationUnits(transcript).flatMap((unit) => {
		const replacement = translated[unit.id];
		if (typeof replacement === "string" && replacement.trim()) {
			return textAsPseudoWords(unit.startSec, unit.endSec, replacement);
		}
		// Not translated yet — keep the original words, with their real timings.
		const originals = unit.segmentIds.flatMap((id) =>
			segmentWordsAsCaptionSegments(transcript, id),
		);
		return originals.length > 0
			? originals
			: textAsPseudoWords(unit.startSec, unit.endSec, unit.text);
	});
}

/**
 * Map a source-time span onto the ruler through the clips that play it.
 *
 * The inverse of `virtualSpanToSourceSpans` (region-ventilation): a line whose
 * source range is split across two clips — or played twice by a duplicated clip —
 * yields one timeline span per covering clip, so the caption appears wherever
 * its audio actually plays and nowhere else. A span no clip plays yields [].
 */
export function sourceSpanToTimelineSpans(
	assetId: string,
	startSec: number,
	endSec: number,
	/** Clips, or a voiceover lane's placements — this reads only `assetId`, the source
	 *  window and the ruler head, which both providers carry (issue #560). `AxcutClip`
	 *  stays structurally assignable, so every existing caller is unaffected. */
	clips: TranscriptPlacement[],
): Array<{ startSec: number; endSec: number }> {
	const out: Array<{ startSec: number; endSec: number }> = [];
	for (const clip of clips) {
		if (clip.assetId !== assetId) continue;
		const clipSourceEnd = clip.sourceEndSec ?? Number.POSITIVE_INFINITY;
		const s = Math.max(startSec, clip.sourceStartSec);
		const e = Math.min(endSec, clipSourceEnd);
		if (e <= s) continue;
		// Through `placementRawSec`, never the subtraction it used to write here: a clip
		// carrying an added word plays its media in pieces, and the seconds after the
		// insertion sit further along the ruler than their distance from the clip's start.
		// Writing the short version here is what put every caption after an insertion early.
		out.push({
			startSec: placementRawSec(clip, s),
			endSec: placementRawSec(clip, e),
		});
	}
	// Onto the ruler the viewer actually sees. Expanding BOTH ends does the whole job:
	return out;
}

export function resolveEditableCaptionItems(
	document: AxcutDocument | null | undefined,
	settings: CaptionSettings,
	translations: CaptionTranslations,
) {
	const track = getStoredCaptionTrack(document);
	if (document && track && track.lane === resolveCaptionLane(document, settings))
		return { items: track.items, isManual: true };
	return {
		items: deriveAutoCaptionCues(document, settings, translations),
		isManual: false,
	};
}
export function deriveCaptionCues(
	document: AxcutDocument | null | undefined,
	settings: CaptionSettings,
	translations: CaptionTranslations,
): CaptionCue[] {
	if (!document || !settings.enabled) return [];
	const { items } = resolveEditableCaptionItems(document, settings, translations);
	return renderCaptionItems(items, settings);
}

export function renderCaptionItems(items: CaptionCue[], settings: CaptionSettings): CaptionCue[] {
	if (!settings.enabled) return [];
	return settings.stripPunctuation
		? items.map((i) => ({ ...i, text: stripCaptionPunctuation(i.text) })).filter((i) => i.text)
		: items;
}
export function deriveAutoCaptionCues(
	document: AxcutDocument | null | undefined,
	settings: CaptionSettings,
	translations: CaptionTranslations,
): CaptionCue[] {
	if (!document) return [];
	// The lane the captions are read FROM — resolved, so a stored "voiceover" whose last
	// pill has been deleted falls back here rather than exporting nothing (issue #560).
	const placements = lanePlacements(
		resolveCaptionLane(document, settings),
		document.timeline.clips,
		// `?? []` because the key is additive: a document written before it — or hand-built,
		// never through the schema — simply has none.
		document.audioTracks ?? [],
		removedRawSpans(document.timeline.clips, document.timeline.trimRanges),
	);
	if (placements.length === 0) return [];

	const transcripts = new Map(document.transcripts.map((t) => [t.assetId, t]));
	// What the film no longer contains is CLIPS-derived on both lanes, deliberately: a cut
	// is authored on the film, and a take laid over it is silent through it without its own
	// span saying so. Asking the placements instead would measure the cut against the take.
	// A transcript is only projected once per asset even when several clips draw
	// from it (line grouping is the expensive part, clipping is cheap).
	const linesByAsset = new Map<string, CaptionSegment[]>();
	const cues: CaptionCue[] = [];
	let n = 0;

	for (const assetId of new Set(placements.map((c) => c.assetId))) {
		const transcript = transcripts.get(assetId);
		if (!transcript) continue;
		linesByAsset.set(assetId, captionLinesForAsset(transcript, settings, translations));
	}

	for (const [assetId, lines] of linesByAsset) {
		for (const line of lines) {
			const text = line.text.trim();
			if (!text) continue;
			for (const span of sourceSpanToTimelineSpans(
				assetId,
				line.startSec,
				line.endSec,
				placements,
			)) {
				const startMs = Math.round(span.startSec * 1000);
				const endMs = Math.max(Math.round(span.endSec * 1000), startMs + 1);
				cues.push({ id: `caption-${n++}`, startMs, endMs, text });
			}
		}
	}

	// No removed-word filter. A cue inside a cut maps to source time inside frames
	// `resolvePlaybackSegments` never emits, so it is already invisible in the preview and
	// the export; dropping the words instead would re-flow every line boundary on any
	// project with a trim — a visible change to output, bought for nothing.
	cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
	// Lines from one asset can't overlap, but two clips playing overlapping
	// source ranges can put two cues on the same instant. Keep the ruler honest
	// by ending the earlier one where the later begins.
	for (let i = 1; i < cues.length; i++) {
		const prev = cues[i - 1];
		const cur = cues[i];
		if (prev.endMs > cur.startMs) prev.endMs = Math.max(prev.startMs + 1, cur.startMs);
	}
	return normalizeCaptionItems(cues);
}

/** The cue playing at `timeMs`, or null. Ties go to the one that started later,
 *  which is what "the next line has taken over" looks like. */
export function captionCueAt(cues: CaptionCue[], timeMs: number): CaptionCue | null {
	let found: CaptionCue | null = null;
	for (const cue of cues) {
		if (timeMs >= cue.startMs && timeMs < cue.endMs) found = cue;
		else if (cue.startMs > timeMs) break;
	}
	return found;
}

/**
 * A caption's region, which is an `AnnotationRegion` measured against a different box.
 *
 * The `space` marker is why this type exists instead of a field on `AnnotationRegion`:
 * an annotation is authored on top of the visible video and must keep tracking the
 * screen rect, while a caption belongs to the output frame. Widening the shared type
 * would also put a frame-space band — whose `y` legitimately goes negative when it
 * overhangs the frame edge — through `annotationRegionSchema`, which bounds position
 * to 0..100. Captions are never stored, so they never meet that schema.
 */
export type CaptionTextRegion = AnnotationRegion & {
	space: "frame";
	/** Which edge of the drawn block the compositor pins to the region's box. Carried
	 *  here rather than on `AnnotationTextStyle` for the same reason as `space`: an
	 *  annotation must keep rendering centred, and widening the shared style would put
	 *  the key in every stored annotation's payload. */
	verticalAlign: CaptionAnchorV;
};

/**
 * Cues as text annotation regions, so the export renderer draws captions through
 * the exact same text path as annotations (wrapping, background plate,
 * alignment) instead of a second, subtly-different implementation.
 *
 * These regions are synthetic: they are never stored in the document and carry
 * no `annotationSource` marker, because they are not annotations.
 */
export function captionCuesToTextRegions(
	cues: CaptionCue[],
	settings: CaptionSettings,
	aspectValue: number,
): CaptionTextRegion[] {
	const rect = captionBoxRect(settings, aspectValue);
	return cues.map((cue, index) => ({
		space: "frame" as const,
		// The edge the compositor pins the drawn block to inside `size`. Without it the
		// rasterizers centre the block — which is what made a caption drift vertically
		// every time its text wrapped to another line.
		verticalAlign: rect.verticalAlign,
		id: cue.id,
		startMs: cue.startMs,
		endMs: cue.endMs,
		type: "text" as const,
		content: cue.text,
		position: { x: rect.x, y: rect.y },
		size: { width: rect.width, height: rect.height },
		style: {
			color: settings.color,
			backgroundColor: captionBackgroundCss(settings),
			fontSize: settings.fontSize,
			fontFamily: settings.fontFamily,
			fontWeight: settings.fontWeight,
			fontStyle: "normal" as const,
			textDecoration: "none" as const,
			// One horizontal control, not two: `anchorH` picks which edge of the block is
			// pinned to the column, and the rasterizers' plate maths already snaps the
			// plate onto that edge (`text_linux.rs` `plate_x`, and its two mirrors).
			textAlign: settings.anchorH,
			textAnimation: "none" as const,
		},
		zIndex: CAPTION_Z_INDEX_BASE + index,
	}));
}
