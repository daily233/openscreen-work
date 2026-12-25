// React binding over the caption modules.
//
// Same contract as `useEditorSettings`: `set` writes + persists, `setLive`
// writes only (for sliders), `commit` flushes. The document stays the single
// source of truth — nothing is cached here.

import { useCallback, useEffect, useMemo, useRef } from "react";
import {
	type CaptionCue,
	type CaptionSettings,
	type CaptionSettingsPatch,
	type CaptionTranslations,
	deleteCaptionItem,
	type EditableCaptionItem,
	getCaptionSettings,
	getCaptionTranslations,
	insertCaptionItem,
	mergeCaptionItems,
	moveOrResizeCaptionItem,
	patchCaptionSettings,
	putCaptionTranslation,
	removeCaptionTranslation,
	renderCaptionItems,
	resolveEditableCaptionItems,
	splitCaptionItem,
	updateCaptionItemText,
	withStoredCaptionTrack,
} from "../captions";
import { resolveCaptionLane } from "../captions/settings";
import { resolveAspectRatioValue } from "../document/outputFormat";
import type { AxcutDocument } from "../schema";
import { lanePlacements } from "../timeline/aggregated-transcript";
import { useProjectStore } from "./projectStore";
import { useEditorSettings } from "./useEditorSettings";

export interface UseCaptionsResult {
	editableItems: EditableCaptionItem[];
	isManualTrack: boolean;
	updateCaptionText: (id: string, text: string) => void;
	deleteCaption: (id: string) => void;
	splitCaption: (id: string, index: number, draft?: string) => void;
	mergeCaptionWithPrev: (id: string) => void;
	updateCaptionTiming: (id: string, start: number, end: number) => void;
	addCaptionAt: (atMs: number, text?: string) => string | null;
	resetCaptionTrack: () => void;

	settings: CaptionSettings;
	translations: CaptionTranslations;
	/** Every cue for the current document, in timeline ms. `[]` when hidden. */
	cues: CaptionCue[];
	/** True when there's a project loaded — the writers are no-ops otherwise. */
	hasDocument: boolean;
	/** True when at least one clip's asset has a transcript to caption. */
	hasTranscript: boolean;
	set: (patch: CaptionSettingsPatch) => Promise<void>;
	setLive: (patch: CaptionSettingsPatch) => void;
	commit: () => Promise<void>;
	saveTranslation: (input: {
		language: string;
		label: string;
		assetId: string;
		segments: Record<string, string>;
		model?: string;
	}) => Promise<void>;
	deleteTranslation: (language: string) => Promise<void>;
}

export function useCaptions(): UseCaptionsResult {
	const document = useProjectStore((s) => s.document);
	const projectId = useProjectStore((s) => s.projectId);
	const setDocument = useProjectStore((s) => s.setDocument);
	const saveDocument = useProjectStore((s) => s.saveDocument);

	// The output aspect decides the caption column and the DEFAULT insets, so it has
	// to reach both the read and every write: the first write to a document that has
	// never carried caption settings is what freezes those defaults in, and a 9:16
	// export wants a much larger inset than a 16:9 one. `resolveAspectRatioValue` is
	// the same resolver the preview and the scene description use — not
	// `getAspectRatioValue`, which answers 16/9 for the legacy "native" selection and
	// would disagree with what the compositor is handed.
	const { settings: editorSettings } = useEditorSettings();
	const aspectValue = useMemo(
		() => resolveAspectRatioValue(document, editorSettings.aspectRatio),
		[document, editorSettings.aspectRatio],
	);

	const settings = useMemo(
		() => getCaptionSettings(document, aspectValue),
		[document, aspectValue],
	);
	const translations = useMemo(() => getCaptionTranslations(document), [document]);
	const { items: editableItems, isManual: isManualTrack } = useMemo(
		() => resolveEditableCaptionItems(document, settings, translations),
		[document, settings, translations],
	);
	const cues = useMemo(
		() => renderCaptionItems(editableItems, settings),
		[editableItems, settings],
	);

	// Asked of the lane the captions actually come from: a voiceover-only project has a
	// transcript to caption even though no CLIP does, and a recording project with a
	// freshly imported take does not yet (issue #560).
	const hasTranscript = useMemo(() => {
		if (!document) return false;
		const withTranscript = new Set(document.transcripts.map((t) => t.assetId));
		return lanePlacements(
			resolveCaptionLane(document, settings),
			document.timeline.clips,
			document.audioTracks ?? [],
		).some((placement) => withTranscript.has(placement.assetId));
	}, [document, settings]);

	const set = useCallback(
		async (patch: CaptionSettingsPatch) => {
			const doc = useProjectStore.getState().document;
			if (!doc) return;
			const next = patchCaptionSettings(doc, patch, aspectValue);
			// The optimistic write is not the edit — the save is. Only the one that can
			// fail records, and it names `doc` as what Ctrl+Z returns to because by then
			// the store already holds `next`.
			setDocument(next, { history: false });
			await saveDocument(next, { history: true, historyBase: doc });
		},
		[setDocument, saveDocument, aspectValue],
	);

	// See `useEditorSettings.setLive`: one undo step per slider drag, not one per
	// pointer move. `liveDocRef` holds what this hook last wrote, so only a write
	// landing on someone else's document opens a new history entry -- and that entry
	// is `liveBaseRef`, handed to the commit rather than recorded on the spot.
	const liveDocRef = useRef<AxcutDocument | null>(null);
	const liveBaseRef = useRef<AxcutDocument | null>(null);

	// The same release `useEditorSettings` does, for the same reason: a drag that never
	// commits leaves these holding two whole documents for the lifetime of the hook
	// instance. `commit` below is what keeps a stale one off the undo stack.
	// biome-ignore lint/correctness/useExhaustiveDependencies: projectId is the trigger, not a read — the body only clears refs.
	useEffect(() => {
		liveDocRef.current = null;
		liveBaseRef.current = null;
	}, [projectId]);

	const setLive = useCallback(
		(patch: CaptionSettingsPatch) => {
			const doc = useProjectStore.getState().document;
			if (!doc) return;
			const next = patchCaptionSettings(doc, patch, aspectValue);
			if (liveDocRef.current !== doc) liveBaseRef.current = doc;
			setDocument(next, { history: false });
			liveDocRef.current = next;
		},
		[setDocument, aspectValue],
	);

	const commit = useCallback(async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		// See `useEditorSettings.commit`: a base is only worth recording while the
		// document on screen is still the one this hook's live writes produced.
		const base = liveDocRef.current === doc ? liveBaseRef.current : null;
		liveBaseRef.current = null;
		liveDocRef.current = null;
		await saveDocument(doc, { history: true, historyBase: base });
	}, [saveDocument]);

	const saveTranslation = useCallback<UseCaptionsResult["saveTranslation"]>(
		async (input) => {
			const doc = useProjectStore.getState().document;
			if (!doc) return;
			const next = putCaptionTranslation(doc, input);
			setDocument(next, { history: false });
			await saveDocument(next, { history: true, historyBase: doc });
		},
		[setDocument, saveDocument],
	);

	const deleteTranslation = useCallback(
		async (language: string) => {
			const doc = useProjectStore.getState().document;
			if (!doc) return;
			// Falling back to the original is the only sane landing spot when the
			// language currently on screen is the one being deleted.
			const cleared = removeCaptionTranslation(doc, language);
			const next =
				getCaptionSettings(cleared, aspectValue).language === language
					? patchCaptionSettings(cleared, { language: null }, aspectValue)
					: cleared;
			setDocument(next, { history: false });
			await saveDocument(next, { history: true, historyBase: doc });
		},
		[setDocument, saveDocument, aspectValue],
	);

	const editTrack = useCallback(
		(change: (items: EditableCaptionItem[], maxMs: number) => EditableCaptionItem[] | null) => {
			const state = useProjectStore.getState();
			const doc = state.document;
			if (!doc) return;
			const config = getCaptionSettings(doc);
			const { items } = resolveEditableCaptionItems(doc, config, getCaptionTranslations(doc));
			const maxMs = Math.round(
				doc.timeline.clips.reduce((end, clip) => Math.max(end, clip.timelineEndSec), 1) * 1000,
			);
			const result = change(items, maxMs);
			if (result === items) return;
			const next = withStoredCaptionTrack(
				doc,
				result && { lane: resolveCaptionLane(doc, config), items: result },
			);
			if (next === doc) return;
			if (!result?.some((i) => i.id === state.selectedCaptionId)) state.setSelectedCaptionId(null);
			setDocument(next, { history: false });
			void saveDocument(next, { history: true, historyBase: doc });
		},
		[setDocument, saveDocument],
	);
	const resetCaptionTrack = useCallback(() => editTrack(() => null), [editTrack]);
	const deleteCaption = useCallback(
		(id: string) => editTrack((items) => deleteCaptionItem(items, id)),
		[editTrack],
	);
	return {
		editableItems,
		isManualTrack,
		deleteCaption,
		resetCaptionTrack,
		updateCaptionText: (id, text) => editTrack((items) => updateCaptionItemText(items, id, text)),
		splitCaption: (id, index, draft) =>
			editTrack((items) =>
				splitCaptionItem(
					draft === undefined ? items : updateCaptionItemText(items, id, draft),
					id,
					index,
				),
			),
		mergeCaptionWithPrev: (id) =>
			editTrack((items) => {
				const prev = items[items.findIndex((i) => i.id === id) - 1];
				return prev ? mergeCaptionItems(items, prev.id, id) : items;
			}),
		updateCaptionTiming: (id, start, end) =>
			editTrack((items, max) => {
				const old = items.find((i) => i.id === id);
				if (!old) return items;
				const first = old.endMs === end ? "start" : "end";
				const changed = moveOrResizeCaptionItem(items, id, first, start, end, max);
				return old.endMs !== end && old.startMs !== start
					? moveOrResizeCaptionItem(changed, id, "start", start, end, max)
					: changed;
			}),
		addCaptionAt: (atMs, text = "New caption") => {
			let id: string | null = null;
			editTrack((items, max) => {
				const result = insertCaptionItem(items, atMs, 2000, text, max);
				const old = new Set(items.map((i) => i.id));
				id = result.find((i) => !old.has(i.id))?.id ?? null;
				return result;
			});
			if (id) useProjectStore.getState().requestCaptionFocus(id);
			return id;
		},
		settings,
		translations,
		cues,
		hasDocument: document !== null,
		hasTranscript,
		set,
		setLive,
		commit,
		saveTranslation,
		deleteTranslation,
	};
}
