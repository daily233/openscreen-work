// The Captions facet of the floating inspector.
//
// Captions have nothing to do with annotations any more: there is no "generate"
// step that stamps text onto the timeline, because the caption layer IS the
// transcript, read through this panel's settings. So every control here changes
// how the transcript is *shown* — never what it says.
//
// The one exception is the translation row, and even that is additive: a
// translation is stored beside the transcript, keyed by segment id, and picking
// "Original" goes straight back to the SSOT text.

import {
	Captions as CaptionsIcon,
	Check,
	ChevronDown,
	Languages,
	Loader2,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import type {
	CaptionAnchorH,
	CaptionAnchorV,
	CaptionPlate,
	CaptionStyleId,
} from "@/lib/ai-edition/captions";
import {
	CAPTION_FONT_SIZE_MAX,
	CAPTION_FONT_SIZE_MIN,
	CAPTION_INSET_X_MAX,
	CAPTION_INSET_Y_MAX,
	CAPTION_PLATE_OPACITY_MAX,
	CAPTION_PLATE_OPACITY_MIN,
	CAPTION_STYLES,
	captionPlateOf,
	captionPlatePatch,
	captionStyleOf,
	DEFAULT_CAPTION_SETTINGS,
	untranslatedUnits,
} from "@/lib/ai-edition/captions";
import {
	CAPTION_CHARS_PER_LINE_MAX,
	CAPTION_CHARS_PER_LINE_MIN,
} from "@/lib/ai-edition/captions/wordsPerLine";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import {
	useAssetTranscriptions,
	useTimelineTranscriptGate,
} from "@/lib/ai-edition/store/transcriptionStore";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import { firstTimelineBusyView } from "@/lib/ai-edition/transcription/status";
import {
	CJK_TEXT_FONT_FAMILIES,
	LATIN_TEXT_FONT_FAMILIES,
	TEXT_FONT_LABELS,
	type TextFontFamily,
} from "@/lib/textFonts";
import { nativeBridgeClient } from "@/native";
import styles from "./NewEditorShell.module.css";
import { ChoiceRow, SliderCell, Toggle } from "./RightPanes";
import { TextColorField } from "./TextColorField";
import { useTranscriptionLabel } from "./TranscriptionStatus";
import { transcriptionBusyLabel } from "./transcriptionBusyLabel";

/** Offered as translation targets. Codes double as the storage key. */
const TRANSLATION_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
	{ value: "en", label: "English" },
	{ value: "fr", label: "Français" },
	{ value: "es", label: "Español" },
	{ value: "de", label: "Deutsch" },
	{ value: "it", label: "Italiano" },
	{ value: "pt", label: "Português" },
	{ value: "nl", label: "Nederlands" },
	{ value: "pl", label: "Polski" },
	{ value: "tr", label: "Türkçe" },
	{ value: "ru", label: "Русский" },
	{ value: "ar", label: "العربية" },
	{ value: "hi", label: "हिन्दी" },
	{ value: "ja", label: "日本語" },
	{ value: "ko", label: "한국어" },
	{ value: "zh", label: "中文" },
];

const CAPTION_ANCHORS = (["top", "bottom"] as const).flatMap((v) =>
	(["left", "center", "right"] as const).map((h) => [v, h] as const),
);

const CAPTION_ANCHOR_KEYS: Record<string, string> = {
	"top-left": "layout.anchors.topLeft",
	"top-center": "layout.anchors.top",
	"top-right": "layout.anchors.topRight",
	"bottom-left": "layout.anchors.bottomLeft",
	"bottom-center": "layout.anchors.bottom",
	"bottom-right": "layout.anchors.bottomRight",
};

/** The frame with a caption line where this anchor puts it (same viewBox as the camera icons). */
function captionAnchorIcon(v: CaptionAnchorV, h: CaptionAnchorH) {
	const fx = h === "left" ? 0 : h === "center" ? 0.5 : 1;
	return (
		<svg
			viewBox="0 0 32 22"
			width={32}
			height={22}
			fill="none"
			stroke="currentColor"
			strokeWidth="1.75"
			aria-hidden="true"
		>
			<rect x="1.5" y="1.5" width="29" height="19" rx="3" />
			<rect
				x={5 + fx * 10}
				y={v === "top" ? 5 : 14}
				width="12"
				height="3"
				rx="1.5"
				fill="currentColor"
				stroke="none"
			/>
		</svg>
	);
}

export function CaptionsPane({ onClose }: { onClose?: () => void } = {}) {
	const t = useScopedT("settings");
	const te = useScopedT("editor");
	const tc = useScopedT("common");
	const {
		settings,
		translations,
		hasDocument,
		hasTranscript,
		set,
		setLive,
		commit,
		saveTranslation,
		deleteTranslation,
		isManualTrack,
		resetCaptionTrack,
	} = useCaptions();
	const document = useProjectStore((s) => s.document);
	const saveDocument = useProjectStore((s) => s.saveDocument);
	// Captions are a view of the transcript, and the transcript arrives on its
	// own (transcriptionStore's background pass). The pane reads that state
	// straight from the store rather than being handed a busy flag: it is the
	// same answer everywhere, and this pane only ever reports on the pass —
	// starting one is the transcript tab's job.
	//
	// Resolved over the timeline's assets, not the primary one: `hasTranscript`
	// below is already timeline-scoped (useCaptions), and mixing the two scopes
	// is what let a silent primary asset dead-end this button for a project whose
	// actual footage had speech.
	const gate = useTimelineTranscriptGate();
	const transcriptions = useAssetTranscriptions();
	const transcriptionLabel = useTranscriptionLabel();
	const isTranscribing = gate.state === "pending";
	// Timeline-scoped on purpose: the gate below answers for the timeline's
	// assets, so the label must too — an off-timeline job must not relabel an
	// enabled button.
	const busyLabel = transcriptionBusyLabel(
		firstTimelineBusyView(document, transcriptions) ??
			(isTranscribing ? { assetId: "", status: "running", phase: "loading-model" } : undefined),
		transcriptionLabel,
	);
	const silentMedia = gate.state === "blocked" && gate.reason === "no-audio";
	const engineError = gate.state === "blocked" && gate.reason === "failed" ? gate.message : null;

	const [target, setTarget] = useState<string>(TRANSLATION_LANGUAGES[1].value);
	const [translating, setTranslating] = useState(false);
	const [translateError, setTranslateError] = useState<string | null>(null);

	// Documents made by the old "generate captions" flow carry caption text as
	// real annotations. They'd now render *on top of* the derived layer, so the
	// pane offers to clear them — explicitly, since they are the user's data.
	const legacyCaptionAnnotations = useMemo(
		() => (document?.annotations ?? []).filter((a) => a.annotationSource === "auto-caption"),
		[document],
	);

	const disabled = !hasDocument;
	const plate = captionPlateOf(settings);
	const languageOptions = useMemo(() => Object.values(translations), [translations]);

	const handleTranslate = async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		const label = TRANSLATION_LANGUAGES.find((l) => l.value === target)?.label ?? target;
		setTranslating(true);
		setTranslateError(null);
		try {
			// Only the assets actually on the timeline, and only the units that aren't
			// translated yet — a re-run after adding footage costs just the new
			// material instead of the whole video. Units, not segments: a Whisper
			// transcript is one segment per word, and translating single words gives
			// nonsense in any language that reorders or agrees differently.
			const assetIds = new Set(doc.timeline.clips.map((c) => c.assetId));
			let translatedAny = false;
			for (const transcript of doc.transcripts) {
				if (!assetIds.has(transcript.assetId)) continue;
				const pending = untranslatedUnits(transcript, translations, target);
				if (pending.length === 0) {
					translatedAny = true;
					continue;
				}
				const result = await nativeBridgeClient.aiEdition.translateCaptions({
					segments: pending.map((s) => ({ id: s.id, text: s.text })),
					targetLanguage: label,
					sourceLanguage: transcript.language,
				});
				if (Object.keys(result.segments).length > 0) {
					await saveTranslation({
						language: target,
						label,
						assetId: transcript.assetId,
						segments: result.segments,
						model: result.model,
					});
					translatedAny = true;
				}
				if (!result.success) {
					setTranslateError(result.error ?? t("captions.translateFailed"));
					return;
				}
			}
			if (translatedAny) await set({ language: target, enabled: true });
			else setTranslateError(t("captions.noTranscript"));
		} catch (error) {
			setTranslateError(error instanceof Error ? error.message : String(error));
		} finally {
			setTranslating(false);
		}
	};

	const styleId = captionStyleOf(settings);
	const clearLegacyCaptionAnnotations = async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		await saveDocument(
			{
				...doc,
				annotations: doc.annotations.filter((a) => a.annotationSource !== "auto-caption"),
			},
			{ history: true },
		);
	};

	return (
		<div
			className={`${styles.pane} ${styles.isActive}`}
			style={{ minHeight: 0, display: "flex", flexDirection: "column" }}
		>
			<header
				className={styles.paneHead}
				style={{
					position: "relative",
					flexShrink: 0,
				}}
			>
				<span
					style={{
						display: "inline-flex",
						alignItems: "center",
						color: "var(--muted)",
					}}
				>
					<CaptionsIcon size={14} />
				</span>
				<h2>{t("facets.captions")}</h2>
				{/* Its own provider, like `Toggle`: the pane renders without the app's root one in the
				    tests. */}
				{onClose ? (
					<TooltipProvider>
						<Tooltip content={tc("actions.close")}>
							<button
								type="button"
								className={styles.iconBtn}
								style={{ marginLeft: "auto" }}
								aria-label={tc("actions.close")}
								onClick={onClose}
							>
								<X size={14} />
							</button>
						</Tooltip>
					</TooltipProvider>
				) : null}
			</header>
			<div
				className={styles.paneBody}
				style={{
					padding: "8px 0 16px",
					minHeight: 0,
					flex: "1 1 auto",
					overflowY: "auto",
					overflowX: "hidden",
					scrollbarWidth: "thin",
					scrollbarColor: "var(--border) transparent",
				}}
			>
				<div className={styles.paneRow}>
					<span className={styles.label}>{t("captions.show")}</span>
					<Toggle
						checked={settings.enabled}
						disabled={disabled || (!hasTranscript && !isManualTrack)}
						onChange={(next) => void set({ enabled: next })}
					/>
				</div>

				{!hasTranscript && !isManualTrack ? (
					<div
						style={{
							margin: "0 var(--sp-4) 12px",
							padding: "14px",
							border: "1px dashed var(--border-hi)",
							borderRadius: 10,
							background: "var(--surface-2)",
							display: "flex",
							flexDirection: "column",
							gap: 10,
						}}
					>
						<p
							style={{
								margin: 0,
								font: "400 12px/1.5 var(--font-body)",
								color: "var(--muted)",
							}}
						>
							{silentMedia ? te("mediaStage.noAudioTrackHint") : t("captions.noTranscript")}
						</p>
						{engineError ? (
							<p
								style={{
									margin: 0,
									font: "400 11.5px/1.5 var(--font-body)",
									color: "var(--danger)",
								}}
							>
								{engineError}
							</p>
						) : null}
						{/* No transcribe button here. This pane is reached from the transcript
						    tab, whose empty state carries the one gate — and two buttons for
						    one background pass is what made people believe captions were
						    transcribed separately from the transcript (issue #560). What is
						    worth saying here is whether a run is already going. */}
						{isTranscribing ? (
							<p
								style={{
									margin: 0,
									display: "inline-flex",
									alignItems: "center",
									gap: 6,
									font: "400 12px/1.5 var(--font-body)",
									color: "var(--muted)",
								}}
							>
								<Loader2 size={14} className="animate-spin" />
								{busyLabel ?? t("transcript.transcribing")}
							</p>
						) : null}
					</div>
				) : busyLabel ? (
					<p
						style={{
							margin: "0 var(--sp-4) 12px",
							font: "400 11.5px/1.5 var(--font-body)",
							color: "var(--muted)",
						}}
					>
						{busyLabel}
					</p>
				) : null}

				{legacyCaptionAnnotations.length > 0 ? (
					<div
						style={{
							margin: "0 var(--sp-4) 12px",
							padding: "12px 14px",
							border: "1px solid var(--border)",
							borderRadius: 10,
							background: "var(--surface-2)",
							display: "flex",
							flexDirection: "column",
							gap: 8,
						}}
					>
						<p
							style={{
								margin: 0,
								font: "400 11.5px/1.5 var(--font-body)",
								color: "var(--fg-2)",
							}}
						>
							{t("captions.legacyAnnotations", {
								count: legacyCaptionAnnotations.length,
							})}
						</p>
						<button
							type="button"
							className={`${styles.btn} ${styles.btnSecondary}`}
							onClick={() => void clearLegacyCaptionAnnotations()}
						>
							<Trash2 size={13} />
							{t("captions.removeLegacyAnnotations")}
						</button>
					</div>
				) : null}

				<div className={`${styles.field} ${styles.fieldStack}`}>
					<span className={styles.fieldLabel}>{t("captions.style")}</span>
					<EditorSelect<CaptionStyleId>
						label={t("captions.style")}
						disabled={disabled}
						value={styleId}
						placeholder={t("captions.customize")}
						options={CAPTION_STYLE_IDS.map((id) => ({
							value: id,
							label: t(`captions.styles.${id}`),
						}))}
						onChange={(id) => void set(CAPTION_STYLES[id])}
					/>
				</div>
				<div className={`${styles.field} ${styles.fieldStack}`}>
					<span className={styles.fieldLabel}>{t("captions.font")}</span>
					<EditorSelect
						label={t("captions.font")}
						disabled={disabled}
						value={settings.fontFamily}
						options={FONT_OPTIONS}
						onChange={(fontFamily) => void set({ fontFamily })}
					/>
				</div>
				<div className={styles.paneRow}>
					<span className={styles.label}>{t("captions.bold")}</span>
					<Toggle
						checked={settings.fontWeight === "bold"}
						disabled={disabled}
						onChange={(next) => void set({ fontWeight: next ? "bold" : "normal" })}
					/>
				</div>
				<div className={styles.sliderGrid}>
					<SliderCell
						label={t("captions.fontSize")}
						value={settings.fontSize}
						min={CAPTION_FONT_SIZE_MIN}
						max={CAPTION_FONT_SIZE_MAX}
						defaultValue={DEFAULT_CAPTION_SETTINGS.fontSize}
						suffix="px"
						disabled={disabled}
						onChange={(v) => setLive({ fontSize: v })}
						onCommit={() => void commit()}
					/>
				</div>
				<div className={styles.paneRow}>
					<span className={styles.label}>{t("captions.textColor")}</span>
					<TextColorField
						label={t("captions.textColor")}
						value={settings.color}
						plate={settings.backgroundEnabled ? settings.backgroundColor : "transparent"}
						disabled={disabled}
						onChange={(color) => setLive({ color })}
						onCommit={() => void commit()}
					/>
				</div>

				{/* ── Background ─────────────────────────────────────────── */}
				{/* Named plates, like the annotation pane's: the plate choice alone turns it on
				    or off, and choosing one moves text that would vanish on it. An older free
				    colour stays shown while the project carries it. */}
				<div className={styles.sectionLabel}>{t("captions.background")}</div>
				<div style={{ margin: "0 var(--sp-4) 10px" }}>
					<ChoiceRow<CaptionPlate | "custom">
						label={t("captions.background")}
						disabled={disabled}
						options={[
							{ value: "none", label: t("textPlate.none") },
							{ value: "dark", label: t("textPlate.dark") },
							{ value: "light", label: t("textPlate.light") },
							...(plate === "custom"
								? [{ value: "custom" as const, label: t("textPlate.custom") }]
								: []),
						]}
						value={plate}
						onChange={(next) => {
							if (next !== "custom") void set(captionPlatePatch(settings, next));
						}}
					/>
				</div>
				{settings.backgroundEnabled ? (
					<div className={styles.sliderGrid}>
						<SliderCell
							label={t("captions.backgroundOpacity")}
							value={Math.round(settings.backgroundOpacity * 100)}
							min={CAPTION_PLATE_OPACITY_MIN * 100}
							max={CAPTION_PLATE_OPACITY_MAX * 100}
							defaultValue={Math.round(DEFAULT_CAPTION_SETTINGS.backgroundOpacity * 100)}
							suffix="%"
							disabled={disabled}
							onChange={(v) => setLive({ backgroundOpacity: v / 100 })}
							onCommit={() => void commit()}
						/>
					</div>
				) : null}

				{/* ── Placement ──────────────────────────────────────────── */}
				{/* One control per axis, each naming the edge it measures from. The old pane
				    had four that overlapped: a band width nothing drew, an offset measured
				    against that invisible band, and a text alignment fighting the offset for
				    the same visual outcome. */}
				<div className={styles.sectionLabel}>{t("captions.position")}</div>
				{/* Same 3-column picker as the camera position, minus the middle row: a
				    caption is anchored to the top or bottom edge, never the centre. */}
				<div style={{ padding: "0 var(--sp-4) 12px" }}>
					<ChoiceRow<string>
						label={t("captions.position")}
						columns={3}
						options={CAPTION_ANCHORS.map(([v, h]) => ({
							value: `${v}-${h}`,
							label: t(CAPTION_ANCHOR_KEYS[`${v}-${h}`]),
							icon: captionAnchorIcon(v, h),
						}))}
						value={`${settings.anchorV}-${settings.anchorH}`}
						disabled={disabled}
						onChange={(key) => {
							const [anchorV, anchorH] = key.split("-") as [CaptionAnchorV, CaptionAnchorH];
							void set({ anchorV, anchorH });
						}}
					/>
				</div>
				<div className={styles.sliderGrid}>
					<SliderCell
						label={
							settings.anchorV === "bottom"
								? t("captions.distanceFromBottom")
								: t("captions.distanceFromTop")
						}
						value={settings.insetY}
						min={0}
						max={CAPTION_INSET_Y_MAX}
						defaultValue={DEFAULT_CAPTION_SETTINGS.insetY}
						step={0.5}
						decimals={1}
						suffix="%"
						disabled={disabled}
						onChange={(v) => setLive({ insetY: v })}
						onCommit={() => void commit()}
					/>
				</div>

				{/* Centre has no edge to measure from, so the control is ABSENT rather than
				    disabled — a dead slider reads as a bug. */}
				{settings.anchorH === "center" ? null : (
					<div className={styles.sliderGrid}>
						<SliderCell
							label={
								settings.anchorH === "left"
									? t("captions.distanceFromLeft")
									: t("captions.distanceFromRight")
							}
							value={settings.insetX}
							min={0}
							max={CAPTION_INSET_X_MAX}
							defaultValue={DEFAULT_CAPTION_SETTINGS.insetX}
							step={0.5}
							decimals={1}
							suffix="%"
							disabled={disabled}
							onChange={(v) => setLive({ insetX: v })}
							onCommit={() => void commit()}
						/>
					</div>
				)}

				{/* ── Line length ────────────────────────────────────────── */}
				<div className={styles.sectionLabel}>{t("captions.lineLength")}</div>
				<SliderCell
					label={t("captions.maxChars")}
					value={settings.maxCharsPerLine}
					min={CAPTION_CHARS_PER_LINE_MIN}
					max={CAPTION_CHARS_PER_LINE_MAX}
					defaultValue={DEFAULT_CAPTION_SETTINGS.maxCharsPerLine}
					suffix={t("captions.charsSuffix")}
					disabled={disabled}
					onChange={(maxCharsPerLine) => setLive({ maxCharsPerLine })}
					onCommit={() => void commit()}
				/>
				{(["splitByPunctuation", "stripPunctuation"] as const).map((key) => (
					<div key={key} className={styles.paneRow}>
						<span className={styles.label}>{t(`captions.${key}`)}</span>
						<Toggle
							ariaLabel={t(`captions.${key}`)}
							checked={settings[key]}
							disabled={disabled}
							onChange={(value) => void set({ [key]: value })}
						/>
					</div>
				))}
				{isManualTrack && (
					<button
						type="button"
						className={`${styles.btn} ${styles.btnSecondary}`}
						style={{ margin: "0 var(--sp-4) 12px" }}
						onClick={resetCaptionTrack}
					>
						{t("captions.resetAutoLayout")}
					</button>
				)}
				{/* ── Language ───────────────────────────────────────────── */}
				<div className={styles.sectionLabel}>{t("captions.language")}</div>
				{/* Only once there is a translation to switch to: alone, "Original" would be a
				    button that changes nothing. */}
				{languageOptions.length > 0 ? (
					<div className={`${styles.field} ${styles.fieldStack}`}>
						<span className={styles.fieldLabel}>{t("captions.displayLanguage")}</span>
						<ChoiceRow<string>
							label={t("captions.displayLanguage")}
							columns={2}
							options={[
								{ value: "", label: t("captions.original") },
								...languageOptions.map((entry) => ({
									value: entry.language,
									label: entry.label,
								})),
							]}
							value={settings.language ?? ""}
							disabled={disabled}
							onChange={(language) => void set({ language: language || null })}
						/>
					</div>
				) : null}

				<div
					style={{
						margin: "0 var(--sp-4) 12px",
						display: "flex",
						alignItems: "center",
						gap: 8,
					}}
				>
					<EditorSelect
						label={t("captions.language")}
						value={target}
						disabled={disabled || translating}
						onChange={setTarget}
						options={TRANSLATION_LANGUAGES}
						dropUp
					/>
					<button
						type="button"
						className={`${styles.btn} ${styles.btnSecondary}`}
						style={{ flexShrink: 0 }}
						disabled={disabled || translating || !hasTranscript}
						onClick={() => void handleTranslate()}
						title={t("captions.translateHint")}
					>
						{translating ? <Loader2 size={13} className="animate-spin" /> : <Languages size={13} />}
						{translating ? t("captions.translating") : t("captions.translate")}
					</button>
				</div>
				{settings.language ? (
					<button
						type="button"
						className={`${styles.btn} ${styles.btnSecondary}`}
						style={{ margin: "0 var(--sp-4) 12px" }}
						disabled={disabled}
						onClick={() => void deleteTranslation(settings.language as string)}
					>
						<Trash2 size={13} />
						{t("captions.deleteTranslation")}
					</button>
				) : null}
				{translateError ? (
					<p
						style={{
							margin: "0 var(--sp-4) 12px",
							font: "400 11.5px/1.5 var(--font-body)",
							color: "var(--danger)",
						}}
					>
						{translateError}
					</p>
				) : null}
			</div>
		</div>
	);
}

const CAPTION_STYLE_IDS = Object.keys(CAPTION_STYLES) as CaptionStyleId[];

function fontOption(fontFamily: TextFontFamily) {
	return { value: fontFamily, label: TEXT_FONT_LABELS[fontFamily], fontFamily };
}

const FONT_OPTIONS = [
	{ label: "中文字体", options: CJK_TEXT_FONT_FAMILIES.map(fontOption) },
	{ label: "English / Latin", options: LATIN_TEXT_FONT_FAMILIES.map(fontOption) },
];

type SelectOption<T extends string> = { value: T; label: string; fontFamily?: string };
type SelectGroup<T extends string> = { label: string; options: readonly SelectOption<T>[] };

function EditorSelect<T extends string>({
	label,
	value,
	options,
	onChange,
	disabled,
	placeholder,
	dropUp = false,
}: {
	label: string;
	value: T | null;
	options: readonly (SelectOption<T> | SelectGroup<T>)[];
	onChange: (value: T) => void;
	disabled: boolean;
	placeholder?: string;
	dropUp?: boolean;
}) {
	const root = useRef<HTMLDivElement>(null);
	const menuId = useId();
	const items = options.flatMap((item) => ("options" in item ? item.options : [item]));
	const selected = items.findIndex((item) => item.value === value);
	const [cursor, setCursor] = useState<number | null>(null);
	const [up, setUp] = useState(dropUp);
	const open = cursor !== null && !disabled;
	const optionId = (key: string) => `${menuId}-${encodeURIComponent(key)}`;
	const activeId = open ? optionId(items[cursor].value) : undefined;

	useEffect(() => {
		if (!open) return;
		function dismiss(event: PointerEvent) {
			if (event.target instanceof Node && !root.current?.contains(event.target)) setCursor(null);
		}
		document.addEventListener("pointerdown", dismiss, true);
		return () => document.removeEventListener("pointerdown", dismiss, true);
	}, [open]);

	useLayoutEffect(() => {
		if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
	}, [activeId]);

	function show(index: number) {
		const rect = root.current?.getBoundingClientRect();
		if (rect) {
			const below = window.innerHeight - rect.bottom;
			setUp(dropUp || (below < 244 && rect.top > below));
		}
		setCursor(index);
	}

	function choose(next: T) {
		setCursor(null);
		onChange(next);
	}

	function renderOption(item: SelectOption<T>) {
		const id = optionId(item.value);
		const checked = item.value === value;
		return (
			<button
				type="button"
				role="option"
				tabIndex={-1}
				key={item.value}
				id={id}
				aria-selected={checked}
				data-highlighted={id === activeId}
				className={
					checked
						? `${styles.editorSelectOption} ${styles.editorSelectOptionActive}`
						: styles.editorSelectOption
				}
				style={{ fontFamily: item.fontFamily }}
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => choose(item.value)}
			>
				<span>{item.label}</span>
				{checked && <Check size={14} aria-hidden="true" />}
			</button>
		);
	}

	return (
		<div className={styles.editorSelect} ref={root}>
			<button
				type="button"
				role="combobox"
				aria-label={label}
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? menuId : undefined}
				aria-activedescendant={activeId}
				disabled={disabled}
				className={styles.editorSelectTrigger}
				onBlur={() => setCursor(null)}
				onClick={() => (open ? setCursor(null) : show(Math.max(0, selected)))}
				onKeyDown={(event) => {
					const { key } = event;
					if (key === "ArrowDown" || key === "ArrowUp") {
						event.preventDefault();
						event.stopPropagation();
						const step = key === "ArrowDown" ? 1 : -1;
						const start = cursor ?? (selected < 0 && step < 0 ? 0 : selected);
						const next = (start + step + items.length) % items.length;
						if (open) setCursor(next);
						else show(next);
					} else if (key === "Enter" || key === " " || (open && key === "Escape")) {
						event.preventDefault();
						event.stopPropagation();
						if (!open) show(Math.max(0, selected));
						else if (key === "Escape") setCursor(null);
						else choose(items[cursor].value);
					}
				}}
			>
				<span>{items[selected]?.label ?? placeholder}</span>
				<ChevronDown className={styles.editorSelectChevron} size={14} aria-hidden="true" />
			</button>
			{open && (
				<div
					role="listbox"
					id={menuId}
					aria-label={label}
					className={styles.editorSelectMenu}
					data-drop-up={up}
				>
					{options.map((item) =>
						"options" in item ? (
							<div key={item.label} role="group" aria-label={item.label}>
								<div className={styles.editorSelectGroupLabel} aria-hidden="true">
									{item.label}
								</div>
								{item.options.map(renderOption)}
							</div>
						) : (
							renderOption(item)
						),
					)}
				</div>
			)}
		</div>
	);
}
