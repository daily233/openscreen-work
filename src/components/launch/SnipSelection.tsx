import {
	Check,
	Columns2,
	Copy,
	Download,
	Image as ImageIcon,
	Languages,
	LetterText,
	Pencil,
	Pin,
	X,
} from "lucide-react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	defaults,
	type Engine,
	type OcrLine,
	type PinAction,
	type TargetLang,
} from "../../../electron/snipCore";
import { adjust } from "../../../electron/snipGeometry";
import "../../snip.css";
import { type HudTheme, useHudTheme } from "../../lib/hudTheme";

import {
	matchesOpacityWheel,
	matchesPinClickGesture,
	matchesPinKeyGesture,
	type PinGestures,
} from "./pinGestures";
import { IconButton, SnipToolbar, sizeShortcut, TranslationChoices } from "./SnipToolbar";
import type { Tool, Transform } from "./snipDrawing";
import {
	computeComparisonSlots,
	hasBoxes,
	inPlace,
	type LinePalette,
	renderTranslatedScreenshot,
	sampleLineStyles,
	type Translation,
} from "./snipTranslateExport";
import {
	findMatchingRanges,
	normalizeSelectedTerm,
	splitTextByRanges,
	type TextRange,
} from "./snipWordMatch";
import { type SharedInk, useSnipInk } from "./useSnipInk";
export function cleanSnipError(error: unknown): string {
	return String(error).replace(/^(?:\s*Error(?::| invoking remote method 'snip':)\s*)+/, "");
}
export type Rect = { x: number; y: number; width: number; height: number };
const edges = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export { adjust } from "../../../electron/snipGeometry";

export function toolCursor(tool: Tool | null, width: number, color: string, crop: boolean) {
	if (crop) return "crosshair";
	if (!tool) return "move";
	if (tool === "text") return "text";
	if (tool !== "brush" && tool !== "highlight" && tool !== "erase") return "crosshair";

	const brush = tool === "brush";
	const diameter = clamp(Math.round(brush ? width : width * 5), brush ? 6 : 10, 120);
	const size = diameter + 4;
	const center = size / 2;
	const hotspot = Math.round(center);
	const ink = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color) ? color : "#ffffff";
	const ring = `cx="${center}" cy="${center}" r="${diameter / 2}"`;
	const fill = tool === "highlight" ? ink : "#ffffff";
	const opacity = tool === "highlight" ? 0.28 : 0.12;
	const dot =
		brush && diameter >= 12 ? `<circle cx="${center}" cy="${center}" r="2" fill="${ink}"/>` : "";
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
		<circle ${ring} fill="none" stroke="rgba(0,0,0,0.65)" stroke-width="2"/>
		<circle ${ring} fill="${brush ? "none" : fill}" fill-opacity="${opacity}"
			stroke="#ffffff" stroke-width="1.25"/>
		${brush && diameter < 12 ? `<circle ${ring} fill="none" stroke="${ink}" stroke-width="0.8"/>` : ""}
		${dot}
	</svg>`;
	return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotspot} ${hotspot}, crosshair`;
}

const toolbarSpace = 62;
type LookupOptions = { engine: Engine; language: TargetLang; generation?: number };
type Side = "orig" | "trans";
type WordMatch = {
	line: number;
	targetSide: Side;
	ranges: TextRange[];
	glossary?: { term: string; meaning: string };
};

function InterleavedComparison({
	lines,
	results,
	rect,
	palettes,
	language,
	engine,
	generation,
}: LookupOptions & {
	lines: OcrLine[];
	results: string[];
	rect: Rect;
	palettes: LinePalette[];
}) {
	const reader = useRef<HTMLDivElement>(null);
	const cacheRef = useRef(new Map<string, string[]>());
	const slots = useMemo(() => computeComparisonSlots(lines, rect), [lines, rect]);
	const [activeLine, setActiveLine] = useState<number | null>(null);
	const [wordMatch, setWordMatch] = useState<WordMatch | null>(null);
	useEffect(() => {
		const node = reader.current;
		if (!node) return;
		let timer: number | undefined;
		let active = "";
		function update() {
			const selection = window.getSelection();
			const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
			const start = range?.startContainer;
			const source = (
				start instanceof Element ? start : start?.parentElement
			)?.closest<HTMLElement>("[data-line][data-side]");
			const side = source?.dataset.side;
			const valid =
				selection &&
				!selection.isCollapsed &&
				source &&
				node?.contains(source) &&
				range &&
				source.contains(range.endContainer) &&
				(side === "orig" || side === "trans");
			setActiveLine(valid ? Number(source.dataset.line) : null);
			const term = valid ? normalizeSelectedTerm(selection.toString()) : "";
			if (!valid || !term) {
				active = "";
				window.clearTimeout(timer);
				setWordMatch(null);
				return;
			}

			const line = Number(source.dataset.line);
			const targetSide = side === "orig" ? "trans" : "orig";
			const partner = side === "orig" ? results[line] : lines[line].text;
			const targetLang = side === "orig" ? language : language === "en" ? "zh-CN" : "en";
			const key = JSON.stringify([engine, targetLang, term]);
			const id = line + side + key;
			if (active === id) return;
			active = id;
			window.clearTimeout(timer);
			function show(candidates: string[]) {
				const ranges = findMatchingRanges(partner, [term, ...candidates]);
				const meaning = candidates.find((value) => value.toLowerCase() !== term.toLowerCase());
				if (ranges.length) setWordMatch({ line, targetSide, ranges });
				else if (meaning) setWordMatch({ line, targetSide, ranges, glossary: { term, meaning } });
				else setWordMatch(null);
				return ranges.length > 0;
			}
			const cached = cacheRef.current.get(key);
			if (show(cached ?? []) || cached) return;
			timer = window.setTimeout(async () => {
				try {
					const reply = await window.electronAPI.snip({
						action: "submit",
						text: term,
						batch: [term],
						engine,
						targetLang,
						ephemeral: true,
						...(generation === undefined ? {} : { generation }),
					});
					const candidates = (reply.results ?? [reply.text ?? ""])
						.flatMap((value) => value.split(/[/；;、,，\n]/))
						.map(normalizeSelectedTerm)
						.filter(Boolean);
					if (candidates.length) cacheRef.current.set(key, candidates);
					if (active === id) show(candidates);
				} catch {
					// A failed word lookup should leave the bilingual reader usable.
				}
			}, 120);
		}
		document.addEventListener("selectionchange", update);
		node.addEventListener("mouseup", update);
		node.addEventListener("keyup", update);
		update();
		return () => {
			active = "";
			window.clearTimeout(timer);
			document.removeEventListener("selectionchange", update);
			node.removeEventListener("mouseup", update);
			node.removeEventListener("keyup", update);
		};
	}, [lines, results, language, engine, generation]);

	return (
		<div ref={reader} className="snip-reader snip-interleaved">
			{slots.map((slot) => {
				const { i, left, top, height, minWidth, maxWidth } = slot;
				const zoomRoom = Math.max(
					maxWidth,
					Math.min(rect.width - left, Math.max(minWidth + 120, 320)),
				);
				const match = wordMatch?.line === i ? wordMatch : null;
				const glossary = match?.glossary;
				function renderSide(side: Side, text: string) {
					const ranges = match?.targetSide === side ? match.ranges : [];
					return (
						<div className={"snip-interleaved-" + side} data-side={side} data-line={i}>
							{splitTextByRanges(text, ranges).map((part, index) =>
								part.matched ? (
									<mark key={index} className="snip-word-match">
										{part.text}
									</mark>
								) : (
									part.text
								),
							)}
						</div>
					);
				}
				return (
					<div
						className="snip-interleaved-pair"
						key={i}
						data-line={i}
						data-compact={slot.compact || undefined}
						data-active={activeLine === i || !!match || undefined}
						data-up={slot.up || undefined}
						style={
							{
								"--phrase-bg": palettes[i].bg,
								"--phrase-ink": palettes[i].ink,
								left,
								top: slot.up ? undefined : top,
								bottom: slot.up ? rect.height - (top + height) : undefined,
								minWidth,
								maxWidth,
								height,
								"--slot-h": height + "px",
								"--zoom-room": zoomRoom + "px",
								"--orig-fs": slot.origFontSize + "px",
								"--trans-fs": slot.transFontSize + "px",
							} as CSSProperties
						}
					>
						{renderSide("orig", lines[i].text)}
						{renderSide("trans", results[i] ?? "")}
						{glossary && (
							<span className="snip-word-glossary">
								{glossary.term} → {glossary.meaning}
							</span>
						)}
					</div>
				);
			})}
		</div>
	);
}

export function computeTranslationCardLayout(
	rect: Rect,
	bounds: Rect,
	measuredHeight = 0,
	external = false,
) {
	if (rect.width >= 260 && rect.height >= 96) return null;
	const margin = external ? 0 : 12;
	const available = Math.max(1, bounds.height - 2 * margin - (external ? 0 : toolbarSpace));
	const width = Math.min(
		Math.max(bounds.width - 24, 160),
		Math.max(rect.width, 300),
		Math.max(1, bounds.width - 2 * margin),
	);
	const minHeight = Math.min(Math.max(bounds.height - 120, 72), 120, available);
	const maxHeight = Math.min(Math.max(bounds.height - 120, 120), 340, available);
	const height = clamp(measuredHeight, minHeight, maxHeight);
	const x = clamp(
		rect.x + (rect.width - width) / 2,
		bounds.x + margin,
		bounds.x + bounds.width - margin - width,
	);
	const bottom = bounds.y + bounds.height - margin;
	const above = !external && rect.y + height + toolbarSpace > bottom;
	const y = clamp(
		rect.y,
		bounds.y + margin + (above ? toolbarSpace : 0),
		bottom - height - (above || external ? 0 : toolbarSpace),
	);
	return {
		x,
		y,
		width,
		height,
		minHeight,
		maxHeight,
		toolbarTop: above ? y - toolbarSpace : y + height + 10,
	};
}
const boxStyle = (box: Rect) => ({
	left: `${box.x * 100}%`,
	top: `${box.y * 100}%`,
	width: `${box.width * 100}%`,
	height: `${box.height * 100}%`,
});

type Recognition = { text: string; lines: OcrLine[] };

function LiveText({ lines, rect }: { lines: OcrLine[]; rect: Rect }) {
	return (
		<section className="snip-reader snip-live" aria-label="识别文字">
			{lines.map(
				({ text, box }, i) =>
					box && (
						<div
							key={i}
							className="snip-line"
							style={{ ...boxStyle(box), fontSize: box.height * rect.height }}
						>
							<span
								ref={(node) => {
									// Match the recognized line width without changing character selection.
									if (node?.offsetWidth)
										node.style.transform =
											"scaleX(" + (box.width * rect.width) / node.offsetWidth + ")";
								}}
							>
								{text}
							</span>
						</div>
					),
			)}
		</section>
	);
}

function TranslatedText({
	lookup,
	sourceCanvas,
	theme,
	translation,
	comparison,
	rect,
	bounds,
	card,
	measure,
}: {
	lookup: LookupOptions;
	sourceCanvas: HTMLCanvasElement | null | undefined;
	theme: HudTheme;
	translation: Translation;
	comparison: boolean;
	rect: Rect;
	bounds: Rect;
	card: ReturnType<typeof computeTranslationCardLayout>;
	measure: (height: number) => void;
}) {
	const { source, result, lines, results } = translation;
	const palettes = useMemo(
		() => sampleLineStyles(sourceCanvas, rect, lines, theme),
		[sourceCanvas, rect, lines, theme],
	);
	const floating = !!card;
	const documentRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!floating) return;
		const node = documentRef.current;
		if (!node) return;
		const update = () => measure(node.offsetHeight);
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(node);
		return () => observer.disconnect();
	}, [measure, floating]);
	if (!result && !comparison)
		return hasBoxes(lines) ? <LiveText lines={lines} rect={rect} /> : null;
	if (comparison && results && inPlace(rect, translation, true))
		return (
			<InterleavedComparison
				{...lookup}
				rect={rect}
				lines={lines}
				results={results}
				palettes={palettes}
			/>
		);
	if (!comparison && results && inPlace(rect, translation, false)) {
		return (
			<div className="snip-reader snip-live snip-translated">
				{lines.map(
					({ box }, i) =>
						box &&
						results[i] && (
							<div
								className="snip-phrase"
								data-up={box.y > 0.5}
								key={i}
								style={
									{
										...boxStyle(box),
										"--phrase-bg": palettes[i].bg,
										"--phrase-ink": palettes[i].ink,
										"--room":
											Math.max(
												(1 - box.x) * rect.width,
												Math.min(
													bounds.x + bounds.width - (rect.x + box.x * rect.width) - 12,
													Math.max(rect.width, 280),
												),
											) + "px",
										"--height":
											(box.y > 0.5
												? rect.y + (box.y + box.height) * rect.height - bounds.y
												: bounds.y + bounds.height - rect.y - box.y * rect.height) + "px",
										fontSize: clamp(box.height * rect.height * 0.8, 13, 24),
									} as CSSProperties
								}
							>
								<span>{results[i]}</span>
							</div>
						),
				)}
			</div>
		);
	}
	return (
		<div
			ref={documentRef}
			className="snip-reader snip-document"
			style={
				card
					? {
							inset: "auto",
							left: card.x - rect.x,
							top: card.y - rect.y,
							width: card.width,
							height: "auto",
							minHeight: card.minHeight,
							maxHeight: card.maxHeight,
							overflowY: "auto",
							padding: Math.min(14, card.maxHeight / 8),
						}
					: undefined
			}
		>
			{comparison && results ? (
				lines.map(({ text }, i) => (
					<div className="snip-pair" key={i}>
						<p>{text}</p>
						{results[i]}
					</div>
				))
			) : (
				<div className="snip-pair">
					{comparison && <p>{source}</p>}
					{result}
				</div>
			)}
		</div>
	);
}

function Handles({ pin = false }: { pin?: boolean }) {
	return edges.map((edge) => (
		<span
			key={edge}
			data-edge={edge}
			data-pin-edge={pin ? edge : undefined}
			className="absolute grid place-items-center"
			style={{
				cursor: edge + "-resize",
				left: edge.includes("w") ? 0 : edge.includes("e") ? "100%" : "50%",
				top: edge.includes("n") ? 0 : edge.includes("s") ? "100%" : "50%",
				transform: "translate(-50%,-50%)",
				width: edge === "n" || edge === "s" ? "calc(100% - 12px)" : 12,
				height: edge === "e" || edge === "w" ? "calc(100% - 12px)" : 12,
			}}
		>
			{!pin && (
				<span className="pointer-events-none size-2 rounded-sm border border-emerald-600 bg-white" />
			)}
		</span>
	));
}
export function SnipSelection({
	rect: r,
	bounds: b,
	change,
	cancel,
	autoPin,
	shared,
	pin,
	pinGestures,
}: {
	pinGestures?: Partial<PinGestures>;
	rect: Rect;
	bounds: Rect;
	change?: (r: Rect) => void;
	cancel: () => void;
	autoPin: boolean;
	shared?: {
		ink: SharedInk;
		toolbar: boolean;
		settled: boolean;
		generation: number;
		gesture: (
			action: "selection-gesture" | "selection-move" | "selection-end" | "selection-release",
			edge?: string,
		) => void;
	};
	pin?: { replace: (image: string) => void };
}) {
	const [hudTheme] = useHudTheme();
	const [cardHeight, setCardHeight] = useState(0);
	const ink = useSnipInk(r, b, !!pin, shared?.ink);
	const { tool, select, color, width, fontSize, font, bold, italic, canUndo, canRedo } =
		ink.controls;
	const gestures: PinGestures = {
		opacity: pinGestures?.opacity ?? defaults.pinOpacityGesture,
		close: pinGestures?.close ?? defaults.pinCloseGesture,
		reset: pinGestures?.reset ?? defaults.pinResetGesture,
	};
	function pinClick(kind: "middle" | "dblclick", e: React.MouseEvent) {
		if (matchesPinClickGesture(kind, e, gestures.reset))
			void window.electronAPI.snip({ action: "reset" });
		else if (matchesPinClickGesture(kind, e, gestures.close)) cancel();
	}
	const [toolbar, setToolbar] = useState(!pin);
	const [optionsHeight, setOptionsHeight] = useState(60);
	const [crop, setCrop] = useState<Rect | null>(null);
	const canvasCursor = useMemo(
		() => toolCursor(tool, width, color, !!crop),
		[tool, width, color, crop],
	);
	const [ocr, setOcr] = useState<Recognition | null>(null);
	const [comparison, setComparison] = useState(false);
	const [translation, setTranslation] = useState<Translation | null>(null);
	const [status, setStatus] = useState("");
	useEffect(() => {
		if (status !== "已复制图片" && status !== "已保存" && status !== "已复制") return;
		const timer = window.setTimeout(() => setStatus(""), 1600);
		return () => window.clearTimeout(timer);
	}, [status]);
	const request = useRef(0);
	const busy = useRef(false);
	const drag = useRef<{ edge: string; start: Rect; x: number; y: number } | null>(null);
	const [engine, setEngine] = useState<Engine>("fast");
	const [language, setLanguage] = useState<TargetLang>("zh-CN");
	async function runBatch(
		source: string,
		lines: OcrLine[],
		id: number,
		choice?: Engine,
		targetLang?: TargetLang,
	) {
		const requestId = crypto.randomUUID();
		const batch = lines.length ? lines.map((line) => line.text) : source.split("\n");
		function paint(results: string[], active?: Engine) {
			if (request.current !== id) return;
			if (active) setEngine(active);
			setStatus("");
			setTranslation({
				source,
				lines,
				result: results.join("\n"),
				results: lines.length === results.length ? results : undefined,
			});
		}
		setStatus("正在翻译…");
		const unsubscribe = window.electronAPI.onSnipProgress?.((event) => {
			if (event.id === requestId) paint(event.results, event.engine);
		});
		try {
			const reply = await window.electronAPI.snip({
				action: "submit",
				text: source,
				batch,
				requestId,
				engine: choice,
				targetLang,
				...(shared ? { generation: shared.generation } : {}),
			});
			paint(reply.results ?? [reply.text ?? ""], reply.engine);
		} catch (error) {
			if (request.current === id) setStatus(cleanSnipError(error));
		} finally {
			unsubscribe?.();
			if (request.current === id) busy.current = false;
		}
	}
	function retranslate(choice?: Engine, target?: TargetLang) {
		if (!translation?.source) return;
		if (choice) setEngine(choice);
		if (target) setLanguage(target);
		busy.current = true;
		void runBatch(translation.source, translation.lines, ++request.current, choice, target);
	}
	function back() {
		request.current++;
		busy.current = false;
		setTranslation(null);
		setStatus("");
		setOcr(null);
		setCrop(null);
	}
	function close() {
		if (translation || crop || ocr !== null) back();
		else if (pin && toolbar) {
			select(null);
			setToolbar(false);
		} else cancel();
	}
	async function exportTranslationImage(action: "copy" | "save" | "pin") {
		if (!translation?.result) return;
		const id = request.current;
		try {
			const sourceCanvas = ink.getBaseCanvas();
			if (!sourceCanvas) throw Error("图片尚未加载");
			const image = renderTranslatedScreenshot({
				sourceCanvas,
				rect: r,
				translation,
				comparison,
				theme: hudTheme,
			});
			const response = await window.electronAPI.snip({
				action,
				...(pin ? {} : shared ? { generation: shared.generation } : { rect: r }),
				image,
			});
			if (!response.done || id !== request.current) return;
			if (!pin) cancel();
			else setStatus(action === "copy" ? "已复制图片" : "已保存");
		} catch (error) {
			if (id === request.current) setStatus(cleanSnipError(error));
		}
	}
	function copyTranslation() {
		copyText(translation?.result ?? "");
	}
	function copyText(value: string) {
		void (window.electronAPI.copyToClipboard?.(value) ?? navigator.clipboard.writeText(value))
			.then(() => setStatus("已复制"))
			.catch((e) => setStatus(cleanSnipError(e)));
	}
	async function transform(action: Transform) {
		const image = ink.exportImage(action, action === "crop" ? (crop ?? undefined) : undefined);
		if (!image || !pin) return;
		const id = request.current;
		const next = new Image();
		next.src = image;
		await next.decode();
		if (request.current !== id) return;
		const result = await window.electronAPI.snip({ action: "replace", image });
		if (!result.done) return;
		ink.clear();
		pin.replace(image);
		back();
	}
	async function run(action: PinAction) {
		if (action === "close") {
			close();
			return;
		}
		if (action === "toolbar") {
			select(null);
			if (showTools) back();
			setToolbar(!showTools);
			return;
		}
		if (action === "crop") {
			back();
			select(null);
			setCrop({ ...r });
			return;
		}
		if (busy.current || (shared && (!shared.settled || (!shared.ink.ready && canUndo)))) return;
		if (action === "done" && pin && !crop) {
			select(null);
			setToolbar(false);
			return;
		}
		const id = ++request.current;
		busy.current = true;
		setStatus("");
		try {
			if (action === "flipX" || action === "flipY" || action === "rotate") {
				await transform(action);
				return;
			}
			if (action === "done" && crop) {
				await transform("crop");
				return;
			}
			const edited = action === "translate" ? ocr?.text.trim() : undefined;
			const image = edited ? undefined : ink.exportImage();
			const payload = {
				...(pin ? {} : shared ? { generation: shared.generation } : { rect: r }),
				...(image ? { image } : {}),
			};
			if (action === "ocr" || action === "translate") {
				select(null);
				setOcr(null);
				setTranslation(action === "translate" ? { source: "", result: "", lines: [] } : null);
				setStatus(edited ? "正在翻译…" : "正在识别…");
				const recognized = edited
					? undefined
					: await window.electronAPI.snip({ action: "read", ...payload });
				const lines =
					(edited ? ocr?.lines : recognized?.lines)?.filter((line) => line.text.trim()) ?? [];
				const source =
					edited ?? (recognized?.text?.trim() || lines.map((line) => line.text).join("\n"));
				if (request.current !== id) return;
				if (recognized?.targetLang) setLanguage(recognized.targetLang);
				if (action === "ocr") {
					setOcr({ text: source, lines });
					setStatus(source ? "" : "未识别到文字");
					return;
				}
				if (!source) throw Error("未识别到文字");
				setTranslation({ source, result: "", lines });
				if (recognized?.engine) setEngine(recognized.engine);
				await runBatch(source, lines, id);
			} else {
				const response = await window.electronAPI.snip({
					action: action === "done" ? "copy" : action,
					...payload,
				});
				if (!pin && response.done && request.current === id) cancel();
			}
		} catch (e) {
			if (request.current === id) setStatus(cleanSnipError(e));
		} finally {
			if (request.current === id) busy.current = false;
		}
	}
	const translating = !!translation;
	const external = !!pin && translating && b.height < 160;
	const canTranslate = !!translation?.source;
	const ready = !!translation?.result;
	const reading = translating || !!ocr;
	const cropping = !!crop;
	const showTools =
		(!shared || (shared.toolbar && shared.settled)) && (toolbar || translating || cropping);
	useEffect(() => {
		if (!pin) return;
		void window.electronAPI.snip({
			action: "pin-toolbar-state",
			toolbarState: {
				visible: external || (showTools && !reading && !cropping),
				translationReady: ready,
				translationOptions: external && canTranslate ? { engine, language } : undefined,
				tool,
				color,
				width,
				fontSize,
				font,
				bold,
				italic,
				canUndo,
				canRedo,
				crop: cropping,
				translation: translating,
				comparison,
			},
		});
	}, [
		pin,
		external,
		canTranslate,
		engine,
		language,
		ready,
		reading,
		showTools,
		tool,
		color,
		width,
		fontSize,
		font,
		bold,
		italic,
		canUndo,
		canRedo,
		cropping,
		translating,
		comparison,
	]);

	useEffect(() => {
		if (!pin) return;
		return window.electronAPI.onPinControl?.((control) => {
			switch (control.action) {
				case "engine":
					retranslate(control.value);
					break;
				case "language":
					retranslate(undefined, control.value);
					break;
				case "run":
					if (translation && (control.value === "copy" || control.value === "save"))
						void exportTranslationImage(control.value);
					else void run(control.value);
					break;
				case "select":
					select(control.value);
					break;
				case "width":
					ink.controls.setWidth(control.value);
					break;
				case "fontSize":
					ink.controls.setFontSize(control.value);
					break;
				case "color":
					ink.controls.setColor(control.value);
					break;
				case "font":
					ink.controls.setFont(control.value);
					break;
				case "bold":
					ink.controls.setBold(control.value);
					break;
				case "italic":
					ink.controls.setItalic(control.value);
					break;
				case "undo":
					ink.controls.undo();
					break;
				case "redo":
					ink.controls.redo();
					break;
				case "back":
					back();
					break;
				case "toggle":
					setComparison((current) => !current);
					break;
				case "copyText":
					copyTranslation();
					break;
			}
		});
	});

	const ownsToolbar = shared?.toolbar ?? true;
	const started = useRef(false);
	const latest = useRef(run);
	latest.current = run;
	useEffect(() => {
		if (pin || !ownsToolbar) return;
		if (autoPin && !started.current) {
			started.current = true;
			void latest.current("pin");
		}
		return window.electronAPI.onPinSelection?.(() => void latest.current("pin"));
	}, [autoPin, ownsToolbar, pin]);
	useEffect(() => {
		function key(e: KeyboardEvent) {
			if (reading) {
				if (e.key === "Escape") {
					e.stopImmediatePropagation();
					close();
				} else if (
					(e.ctrlKey || e.metaKey) &&
					e.key.toLowerCase() === "c" &&
					!(e.target instanceof HTMLTextAreaElement)
				) {
					const text = window.getSelection()?.toString();
					if (text) {
						e.preventDefault();
						copyText(text);
					}
				}
				return;
			}
			if (
				pin &&
				!crop &&
				!(
					e.target instanceof HTMLElement &&
					(e.target.isContentEditable ||
						e.target.closest("input,textarea,select,[contenteditable=true]"))
				)
			) {
				if (matchesPinKeyGesture(e, gestures.reset)) {
					e.preventDefault();
					void window.electronAPI.snip({ action: "reset" });
					return;
				}
				if (matchesPinKeyGesture(e, gestures.close)) {
					e.preventDefault();
					cancel();
					return;
				}
			}
			const sizeTool = ink.selectedFontSize === undefined ? tool : "text";
			const size =
				translating || cropping
					? undefined
					: sizeShortcut(e, sizeTool, width, ink.selectedFontSize ?? fontSize);
			if (size !== undefined) {
				if (sizeTool === "text") ink.controls.setFontSize(size);
				else ink.controls.setWidth(size);
				return;
			}
			if (
				e.target instanceof HTMLTextAreaElement ||
				(e.target instanceof HTMLInputElement && e.target.type === "text")
			) {
				if (e.target instanceof HTMLInputElement) return;
				if (e.key === "Escape") {
					e.stopImmediatePropagation();
					(e.target as HTMLElement).blur();
				}
				return;
			}
			if (e.key === "Escape") {
				e.stopImmediatePropagation();
				close();
				return;
			}
			if (!pin && (e.key.toLowerCase() === "p" || (e.ctrlKey && e.key.toLowerCase() === "t"))) {
				e.preventDefault();
				void run("pin");
			}
			if (e.key === "Enter" && crop) void run("done");
			if (e.ctrlKey && e.key.toLowerCase() === "z") {
				e.preventDefault();
				if (e.shiftKey) ink.controls.redo();
				else ink.controls.undo();
			}
		}
		window.addEventListener("keydown", key, true);
		return () => window.removeEventListener("keydown", key, true);
	});
	const { x: left, y, width: viewWidth, height: viewHeight } = r;
	const card =
		translation && (comparison || translation.result) && !inPlace(r, translation, comparison)
			? computeTranslationCardLayout(r, b, cardHeight, external)
			: null;
	function translationCanvas() {
		if (!translation || !inPlace(r, translation)) return null;
		try {
			return ink.getBaseCanvas();
		} catch {
			// OCR may finish before the pin image has decoded.
			return null;
		}
	}
	async function readerMenu(e: React.MouseEvent<HTMLDivElement>) {
		if (!reading && !pin) return;
		e.preventDefault();
		e.stopPropagation();
		if (reading) {
			const reader = e.currentTarget.querySelector(".snip-reader");
			const selection = window.getSelection();
			const selected =
				reader instanceof HTMLTextAreaElement
					? reader.value.slice(reader.selectionStart, reader.selectionEnd)
					: selection &&
							reader?.contains(selection.anchorNode) &&
							reader.contains(selection.focusNode)
						? selection.toString()
						: "";
			const reply = await window.electronAPI.snip({
				action: "text-menu",
				generation: shared?.generation,
				reader: {
					selected,
					source: ocr?.text ?? translation?.source ?? "",
					translated: translation?.result ?? "",
				},
			});
			if (reply.selectAll && reader?.isConnected) {
				if (reader instanceof HTMLTextAreaElement) reader.select();
				else selection?.selectAllChildren(reader);
			}
			return;
		}
		if (pin) void window.electronAPI.snip({ action: "pin-menu" });
	}
	const sourceCanvas = translationCanvas();
	const below = r.y + r.height + 10;
	const toolbarHeight = Math.min(b.height, reading ? 52 : optionsHeight);
	const preferredTop =
		below + toolbarHeight <= b.y + b.height
			? below
			: r.y >= b.y + (toolbarHeight + 10)
				? r.y - (toolbarHeight + 10)
				: b.y + b.height - toolbarHeight;
	const top = external
		? b.y
		: (card?.toolbarTop ?? clamp(preferredTop, b.y, b.y + b.height - toolbarHeight));
	const spaceAbove = top - b.y;
	const spaceBelow = b.y + b.height - top - toolbarHeight;
	const dropUp = spaceBelow < 174 && spaceAbove > spaceBelow;
	const toolbarStart = b.x,
		toolbarEnd = b.x + b.width;
	const toolbarWidth = Math.min(
		toolbarEnd - toolbarStart,
		reading ? (translation ? 430 : 240) : crop ? 102 : 790,
	);
	const preferredLeft = reading
		? r.x + (r.width - toolbarWidth) / 2
		: left + viewWidth - toolbarWidth;
	const toolbarLeft = clamp(preferredLeft, toolbarStart, toolbarEnd - toolbarWidth);
	const inside = !external && !card && reading && top < y + viewHeight && top + toolbarHeight > y;
	return (
		<>
			<div
				data-reader-inset={inside || undefined}
				className={"absolute " + (pin ? "" : "outline outline-1 outline-emerald-400 ")}
				style={{
					left,
					top: y,
					width: viewWidth,
					height: viewHeight,
					cursor: canvasCursor,
				}}
				data-move-pin={pin && !tool && !crop && !reading ? "true" : undefined}
				onContextMenu={readerMenu}
				onWheel={(e) => {
					if (!pin || crop || reading) return;
					const y = -Math.sign(e.deltaY);
					if (matchesOpacityWheel(e, gestures.opacity))
						void window.electronAPI.snip({ action: "opacity", y });
					else if (!e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey)
						void window.electronAPI.snip({ action: "scale", y });
				}}
				onDoubleClick={(e) => {
					if (crop || reading || ink.editingText || e.button !== 0) return;
					if (ink.editText(e)) return;
					if (pin) {
						if (!toolbar) pinClick("dblclick", e);
						return;
					}
					if (e.target instanceof Element && e.target.closest("[data-edge]")) return;
					void run("copy");
				}}
				onPointerDown={(e) => {
					if (pin && !crop && !reading && e.button === 1) {
						e.preventDefault();
						pinClick("middle", e);
						return;
					}
					if (reading || e.button !== 0 || busy.current || (shared && !shared.settled)) return;
					if (!crop && ink.start(e)) {
						e.stopPropagation();
						return;
					}
					if (pin && !crop) return;
					e.currentTarget.setPointerCapture(e.pointerId);
					const target = e.target as HTMLElement;
					const edge = target.dataset.edge ?? (crop ? "new" : "move");
					shared?.gesture("selection-gesture", edge);
					drag.current = { edge, start: crop ?? r, x: e.clientX, y: e.clientY };
				}}
				onPointerMove={(e) => {
					ink.move(e);
					const d = drag.current;
					if (!d) return;
					if (shared) {
						shared.gesture("selection-move");
						return;
					}
					const dx = e.clientX - d.x,
						dy = e.clientY - d.y;
					if (crop && d.edge === "new") {
						const x = clamp(e.clientX, 0, r.width),
							y = clamp(e.clientY, 0, r.height);
						if (x !== d.x && y !== d.y)
							setCrop({
								x: Math.min(x, d.x),
								y: Math.min(y, d.y),
								width: Math.abs(x - d.x),
								height: Math.abs(y - d.y),
							});
					} else (crop ? setCrop : change)?.(adjust(d.start, b, d.edge, dx, dy));
				}}
				onPointerUp={(e) => {
					ink.finish(e);
					if (drag.current) shared?.gesture("selection-end");
					drag.current = null;
				}}
				onLostPointerCapture={() => {
					ink.cancelDrag();
					if (drag.current) shared?.gesture("selection-release");
					drag.current = null;
				}}
			>
				<div className={reading || crop ? "pointer-events-none contents" : "contents"}>
					{ink.layer}
				</div>
				{translation ? (
					<TranslatedText
						lookup={{ language, engine, generation: shared?.generation }}
						sourceCanvas={sourceCanvas}
						theme={hudTheme}
						bounds={b}
						card={card}
						measure={setCardHeight}
						translation={translation}
						comparison={comparison}
						rect={r}
					/>
				) : ocr ? (
					hasBoxes(ocr.lines) ? (
						<LiveText lines={ocr.lines} rect={r} />
					) : (
						<textarea
							aria-label="识别文字"
							className="snip-reader snip-document"
							value={ocr.text}
							onChange={(e) => setOcr({ text: e.target.value, lines: [] })}
						/>
					)
				) : crop ? (
					<div
						data-edge={crop.width === r.width && crop.height === r.height ? undefined : "move"}
						className="absolute outline outline-1 outline-emerald-400"
						style={{
							left: crop.x,
							top: crop.y,
							width: crop.width,
							height: crop.height,
							boxShadow: "0 0 0 9999px #0008",
							cursor: crop.width === r.width ? "crosshair" : "move",
						}}
					>
						<Handles />
					</div>
				) : (
					!tool && <Handles pin={!!pin} />
				)}
			</div>
			{crop && (
				<div
					className="snip-crop-pill"
					style={{
						left: clamp(crop.x + crop.width - 80, 0, r.width - 80),
						top: clamp(crop.y + crop.height + 6, 0, r.height - 42),
						transform: `scale(${Math.min(1, r.width / 80, r.height / 42)})`,
					}}
				>
					<IconButton icon={Check} label="确认裁剪" click={() => void run("done")} />
					<IconButton icon={X} label="取消裁剪" click={back} />
				</div>
			)}
			<div
				className="absolute left-0 top-0 z-50 flex cursor-default justify-end"
				style={{
					justifyContent: reading ? "center" : undefined,
					width: toolbarWidth,
					transform: pin && !reading ? undefined : `translate3d(${toolbarLeft}px,${top}px,0)`,
					pointerEvents: "none",
				}}
			>
				{(!shared || shared.toolbar) && status && (
					<div
						role="status"
						className="snip-status absolute max-w-full"
						style={
							external
								? { top: 0 }
								: (!pin || reading) && top > b.y + 60
									? { bottom: "110%" }
									: { top: "110%" }
						}
					>
						{status}
					</div>
				)}
				{ownsToolbar && reading && !external && (
					<div
						className="snip-tools snip-actions"
						style={
							{
								"--menu-room": Math.max(0, (dropUp ? spaceAbove : spaceBelow) - 4) + "px",
							} as CSSProperties
						}
						data-drop-up={dropUp || undefined}
						role="toolbar"
						aria-label="文字操作"
						onScroll={({ currentTarget }) => {
							currentTarget.style.setProperty("--hud-scroll-x", `${currentTarget.scrollLeft}px`);
						}}
						onWheel={(event) => {
							event.currentTarget.scrollLeft += event.deltaY;
						}}
					>
						{ocr ? (
							<>
								{hasBoxes(ocr.lines) && (
									<IconButton
										icon={Pencil}
										label="编辑"
										tint="amber"
										click={() => setOcr({ text: ocr.text, lines: [] })}
									/>
								)}
								<IconButton
									icon={Copy}
									label="复制全部"
									tint="blue"
									click={() => copyText(ocr.text)}
								/>
								<IconButton
									icon={Languages}
									label="翻译"
									tint="purple"
									click={() => void run("translate")}
								/>
								<i className="mx-1 h-[22px] w-px shrink-0 snip-divider" />
								<IconButton icon={X} tint="rose" label="关闭" click={back} />
							</>
						) : (
							translation && (
								<>
									<TranslationChoices
										language={language}
										engine={engine}
										disabled={!translation.source}
										chooseLanguage={(next) => retranslate(undefined, next)}
										chooseEngine={(next) => retranslate(next)}
									/>
									<i className="mx-1 h-[22px] w-px shrink-0 snip-divider" />
									<IconButton
										icon={comparison ? Columns2 : LetterText}
										tint="cyan"
										toggle
										active={comparison}
										label={comparison ? "原文对比 · 切换仅显示译文" : "仅显示译文 · 切换原文对比"}
										click={() => setComparison(!comparison)}
									/>
									<IconButton
										icon={Download}
										tint="green"
										label="保存翻译截图"
										disabled={!ready}
										click={() => void exportTranslationImage("save")}
									/>
									{!pin && (
										<IconButton
											icon={Pin}
											tint="amber"
											label="贴图翻译结果"
											disabled={!ready}
											click={() => void exportTranslationImage("pin")}
										/>
									)}
									<i className="mx-1 h-[22px] w-px shrink-0 snip-divider" />
									<IconButton
										primary
										icon={ImageIcon}
										label="复制翻译截图"
										disabled={!ready}
										click={() => void exportTranslationImage("copy")}
									/>
								</>
							)
						)}
					</div>
				)}
				{!pin && showTools && !reading && (
					<SnipToolbar
						onHeight={setOptionsHeight}
						{...ink.controls}
						pin={!!pin}
						run={run}
						crop={!!crop}
						translation={!!translation}
						comparison={comparison}
						toggle={() => setComparison(!comparison)}
						back={back}
						copyText={copyTranslation}
					/>
				)}
			</div>
		</>
	);
}
