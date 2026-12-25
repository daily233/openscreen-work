import { clamp } from "@/utils/math";
import { createId } from "../document/ids";
import { joinSegmentText } from "../document/transcript";
import type { AxcutDocument } from "../schema";
import type { TranscriptLane } from "../timeline/aggregated-transcript";

export interface EditableCaptionItem {
	id: string;
	startMs: number;
	endMs: number;
	text: string;
}
type Items = EditableCaptionItem[];
export interface StoredCaptionTrack {
	lane: TranscriptLane;
	items: Items;
}

export function getStoredCaptionTrack(
	doc: AxcutDocument | null | undefined,
): StoredCaptionTrack | null {
	const track = doc?.legacyEditor?.captionTrack as Partial<StoredCaptionTrack> | undefined;
	if (
		!track ||
		(track.lane !== "recording" && track.lane !== "voiceover") ||
		!Array.isArray(track.items)
	)
		return null;
	const ids = new Set<string>();
	for (const item of track.items) {
		if (
			!item ||
			typeof item.id !== "string" ||
			!item.id.trim() ||
			ids.has(item.id) ||
			typeof item.text !== "string" ||
			!item.text.trim() ||
			!Number.isFinite(item.startMs) ||
			!Number.isFinite(item.endMs) ||
			item.startMs < 0 ||
			item.endMs <= item.startMs
		)
			return null;
		ids.add(item.id);
	}
	return { lane: track.lane, items: normalizeCaptionItems(track.items) };
}

export function withStoredCaptionTrack(
	doc: AxcutDocument,
	track: StoredCaptionTrack | null,
): AxcutDocument {
	if (!track && !(doc.legacyEditor && "captionTrack" in doc.legacyEditor)) return doc;
	const legacyEditor: Record<string, unknown> = { ...doc.legacyEditor };
	if (track) legacyEditor.captionTrack = track;
	else delete legacyEditor.captionTrack;
	return { ...doc, legacyEditor };
}
export function stripCaptionPunctuation(text: string) {
	return text
		.trim()
		.replace(/[，。！？、；：,.!?;:…]+$/u, "")
		.replace(/[，、；：]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function normalizeCaptionItems(items: Items): Items {
	let end = 0;
	if (
		items.every((item) => {
			const valid = item.startMs >= end && item.endMs >= item.startMs + 50;
			end = item.endMs;
			return valid;
		})
	)
		return items;
	end = 0;
	return [...items]
		.sort((a, b) => a.startMs - b.startMs)
		.map((item) => {
			const startMs = Math.max(end, item.startMs);
			end = Math.max(startMs + 50, item.endMs);
			return { ...item, startMs, endMs: end };
		});
}
export function deleteCaptionItem(items: Items, id: string) {
	return items.some((i) => i.id === id)
		? normalizeCaptionItems(items.filter((i) => i.id !== id))
		: items;
}
export function updateCaptionItemText(items: Items, id: string, text: string) {
	const value = text.trim();
	if (!value) return deleteCaptionItem(items, id);
	if (!items.some((i) => i.id === id && i.text !== value)) return items;
	return normalizeCaptionItems(items.map((i) => (i.id === id ? { ...i, text: value } : i)));
}
export function splitCaptionItem(items: Items, id: string, splitIndex: number) {
	const item = items.find((i) => i.id === id);
	if (!item || item.endMs - item.startMs < 100) return items;
	const chars = Array.from(item.text.trim());
	if (chars.length < 2) return items;
	let cut = Array.from(item.text.slice(0, splitIndex)).length;
	if (
		splitIndex <= 0 ||
		!item.text.slice(0, splitIndex).trim() ||
		!item.text.slice(splitIndex).trim()
	)
		cut = Math.floor(chars.length / 2);
	const left = chars.slice(0, cut).join("").trim(),
		right = chars.slice(cut).join("").trim();
	if (!left || !right) return items;
	const mid = clamp(
		Math.round(item.startMs + ((item.endMs - item.startMs) * cut) / chars.length),
		item.startMs + 50,
		item.endMs - 50,
	);
	return normalizeCaptionItems(
		items.flatMap((i) =>
			i === item
				? [
						{ ...item, text: left, endMs: mid },
						{ ...item, text: right, startMs: mid, id: createId("cap") },
					]
				: [i],
		),
	);
}
export function mergeCaptionItems(items: Items, firstId: string, secondId: string) {
	const sorted = normalizeCaptionItems(items);
	const index = sorted.findIndex((i) => i.id === firstId);
	const a = sorted[index],
		b = sorted[index + 1];
	if (!a || b?.id !== secondId) return items;
	return [
		...sorted.slice(0, index),
		{ ...a, endMs: b.endMs, text: joinSegmentText([a.text, b.text]) },
		...sorted.slice(index + 2),
	];
}

export function moveOrResizeCaptionItem(
	items: Items,
	id: string,
	mode: "move" | "start" | "end",
	nextStartMs: number,
	nextEndMs: number,
	maxMs: number,
) {
	const sorted = normalizeCaptionItems(items);
	const item = sorted.find((i) => i.id === id);
	if (!item || maxMs < 100 || ![nextStartMs, nextEndMs, maxMs].every(Number.isFinite)) return items;
	let startMs: number, endMs: number;
	if (mode === "move") {
		const duration = clamp(item.endMs - item.startMs, 100, maxMs);
		startMs = clamp(Math.round(nextStartMs), 0, maxMs - duration);
		endMs = startMs + duration;
	} else if (mode === "start") {
		endMs = clamp(item.endMs, 100, maxMs);
		startMs = clamp(Math.round(nextStartMs), 0, endMs - 100);
	} else {
		startMs = clamp(item.startMs, 0, maxMs - 100);
		endMs = clamp(Math.round(nextEndMs), startMs + 100, maxMs);
	}
	if (startMs === item.startMs && endMs === item.endMs) return items;
	const result: Items = [];
	for (const other of sorted) {
		if (other.id === id) continue;
		if (other.endMs <= startMs || other.startMs >= endMs) {
			result.push(other);
			continue;
		}
		// Keep only the longer surviving side so a caption never duplicates its text.
		const leftLen = startMs - other.startMs;
		const rightLen = other.endMs - endMs;
		if (leftLen >= rightLen && leftLen >= 50) result.push({ ...other, endMs: startMs });
		else if (rightLen >= 50) result.push({ ...other, startMs: endMs });
	}
	result.push({ ...item, startMs, endMs });
	return normalizeCaptionItems(result.sort((a, b) => a.startMs - b.startMs));
}

export function insertCaptionItem(
	items: Items,
	atMs: number,
	durationMs = 2000,
	text: string,
	maxMs: number,
) {
	if (!text.trim() || ![atMs, durationMs, maxMs].every(Number.isFinite)) return items;
	const sorted = normalizeCaptionItems(items);
	let best: EditableCaptionItem | undefined;
	let distance = Infinity;
	for (let i = 0; i <= sorted.length; i++) {
		const lo = sorted[i - 1]?.endMs ?? 0,
			hi = Math.min(sorted[i]?.startMs ?? maxMs, maxMs);
		if (hi - lo < 50) continue;
		const duration = Math.max(50, Math.round(durationMs));
		const startMs = atMs >= hi ? Math.max(lo, hi - duration) : clamp(Math.round(atMs), lo, hi - 50);
		const endMs = Math.min(hi, startMs + duration);
		if (Math.abs(atMs - startMs) < distance) {
			distance = Math.abs(atMs - startMs);
			best = { id: "", startMs, endMs, text: text.trim() };
		}
	}
	return best
		? [...sorted, { ...best, id: createId("cap") }].sort((a, b) => a.startMs - b.startMs)
		: items;
}
