import { Copy, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Engine, OcrLine, PinAction } from "../../../electron/snipCore";
import { adjust } from "../../../electron/snipGeometry";
import styles from "./LaunchWindow.module.css";
import { IconButton, SnipToolbar, sizeShortcut } from "./SnipToolbar";
import type { Transform } from "./snipDrawing";
import { type SharedInk, useSnipInk } from "./useSnipInk";
export type Rect = { x: number; y: number; width: number; height: number };
const edges = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export { adjust } from "../../../electron/snipGeometry";

type Translation = { source: string; result: string; lines: OcrLine[]; results?: string[] };
const boxStyle = (box: Rect) => ({
	left: `${box.x * 100}%`,
	top: `${box.y * 100}%`,
	width: `${box.width * 100}%`,
	height: `${box.height * 100}%`,
});

function TextHighlights({ lines }: { lines: OcrLine[] }) {
	return lines.map(
		({ box }, i) =>
			box && (
				<span
					key={i}
					className="pointer-events-none absolute rounded-sm bg-sky-400/15 ring-1 ring-inset ring-sky-300/70"
					style={boxStyle(box)}
				/>
			),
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
}: {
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
	const ink = useSnipInk(r, b, !!pin, shared?.ink);
	const { tool, select, color, width, fontSize, font, bold, canUndo, canRedo } = ink.controls;
	const [toolbar, setToolbar] = useState(!pin);
	const [crop, setCrop] = useState<Rect | null>(null);
	const [ocr, setOcr] = useState<string | null>(null);
	const [comparison, setComparison] = useState(true);
	const [translation, setTranslation] = useState<Translation | null>(null);
	const [status, setStatus] = useState("");
	const request = useRef(0);
	const busy = useRef(false);
	const drag = useRef<{ edge: string; start: Rect; x: number; y: number } | null>(null);
	const [engine, setEngine] = useState<Engine>("fast");
	async function runBatch(source: string, lines: OcrLine[], id: number, choice?: Engine) {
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
				results:
					lines.length === results.length && lines.every((line) => line.box) ? results : undefined,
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
				...(shared ? { generation: shared.generation } : {}),
			});
			paint(reply.results ?? [reply.text ?? ""], reply.engine);
		} catch (error) {
			if (request.current === id) setStatus(String(error));
		} finally {
			unsubscribe?.();
			if (request.current === id) busy.current = false;
		}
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
	function copyText(value: string) {
		void (window.electronAPI.copyToClipboard?.(value) ?? navigator.clipboard.writeText(value))
			.then(() => setStatus("已复制"))
			.catch((e) => setStatus(String(e)));
	}
	async function transform(action: Transform) {
		const image = ink.exportImage(action, action === "crop" ? (crop ?? undefined) : undefined);
		if (image && pin && (await window.electronAPI.snip({ action: "replace", image })).done) {
			ink.clear();
			pin.replace(image);
			back();
		}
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
			const edited = action === "translate" ? ocr?.trim() : undefined;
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
				const source = edited ?? recognized?.text?.trim() ?? "";
				const lines = recognized?.lines?.filter((line) => line.text.trim()) ?? [];
				if (request.current !== id) return;
				if (action === "ocr") {
					setOcr(source);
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
			if (request.current === id) setStatus(String(e));
		} finally {
			if (request.current === id) busy.current = false;
		}
	}
	const translating = !!translation;
	const cropping = !!crop;
	const showTools =
		(!shared || (shared.toolbar && shared.settled)) && (toolbar || translating || cropping);
	useEffect(() => {
		if (!pin) return;
		void window.electronAPI.snip({
			action: "pin-toolbar-state",
			toolbarState: {
				visible: showTools,
				tool,
				color,
				width,
				fontSize,
				font,
				bold,
				canUndo,
				canRedo,
				crop: cropping,
				translation: translating,
				comparison,
			},
		});
	}, [
		pin,
		showTools,
		tool,
		color,
		width,
		fontSize,
		font,
		bold,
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
				case "run":
					void run(control.value);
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
					copyText(translation?.result ?? "");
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
	const below = y + viewHeight + 10;
	const toolbarHeight = tool ? 98 : 64;
	const preferredTop =
		below + toolbarHeight <= b.y + b.height
			? below
			: y >= b.y + (tool ? 108 : 74)
				? y - (tool ? 108 : 74)
				: b.y + b.height - toolbarHeight;
	const top = clamp(preferredTop, b.y, b.y + b.height - toolbarHeight);
	const panelWidth = Math.min(280, b.width);
	const panelLeft =
		r.x + r.width + panelWidth + 12 <= b.x + b.width
			? r.x + r.width + 12
			: r.x - b.x >= panelWidth + 12
				? r.x - panelWidth - 12
				: b.x + b.width - panelWidth;
	const roomRight = b.x + b.width - (r.x + r.width) - 12;
	const roomLeft = r.x - b.x - 12;
	const dockWidth = Math.min(280, Math.max(roomRight, roomLeft));
	const docked = !pin && dockWidth >= 160;
	const split = translation && comparison && !docked;
	const frozen = split
		? document.querySelector<HTMLImageElement>(
				`img[data-frozen="${pin ? "pin" : b.x + "," + b.y}"]`,
			)?.src
		: undefined;
	const toolbarWidth = Math.min(b.width, translation ? 142 : crop ? 102 : 790);
	const toolbarLeft = clamp(left + viewWidth - toolbarWidth, b.x, b.x + b.width - toolbarWidth);
	return (
		<>
			<div
				className={"absolute " + (pin ? "" : "outline outline-1 outline-emerald-400 ")}
				style={{
					left,
					top: y,
					width: viewWidth,
					height: viewHeight,
					cursor: tool || crop ? "crosshair" : "move",
				}}
				data-move-pin={pin && !tool && !crop && !translation ? "true" : undefined}
				onContextMenu={(e) => {
					e.preventDefault();
					if (pin) void window.electronAPI.snip({ action: "pin-menu" });
				}}
				onWheel={(e) => {
					if (pin && !crop && !translation)
						void window.electronAPI.snip({
							action: e.ctrlKey ? "opacity" : "scale",
							y: -Math.sign(e.deltaY),
						});
				}}
				onDoubleClick={(e) => {
					if (!crop && !translation && ink.editText(e)) return;
					if (pin && !toolbar && !crop && !translation) cancel();
				}}
				onPointerDown={(e) => {
					if (translation || e.button !== 0 || busy.current || (shared && !shared.settled)) return;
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
				<div className={translation || crop ? "pointer-events-none contents" : "contents"}>
					{ink.layer}
				</div>
				{translation ? (
					comparison ? (
						!split && <TextHighlights lines={translation.lines} />
					) : translation.results ? (
						<div className="pointer-events-none absolute inset-0 overflow-hidden">
							{translation.lines.map(
								({ box }, i) =>
									box && (
										<div key={i} className="absolute" style={boxStyle(box)}>
											<span
												className="block max-h-[min(4em,20vh)] overflow-hidden rounded bg-slate-950/80 px-1 text-white [overflow-wrap:anywhere]"
												style={{ fontSize: clamp(box.height * r.height * 0.8, 9, 24) }}
											>
												{translation.results?.[i]}
											</span>
										</div>
									),
							)}
						</div>
					) : (
						translation.result && (
							<div className="absolute inset-x-1 bottom-1 mx-auto max-h-[min(5em,30%)] w-fit max-w-full overflow-auto whitespace-pre-wrap rounded bg-slate-950/65 px-2 text-sm text-white">
								{translation.result}
							</div>
						)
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
			{translation?.source && (!shared || shared.toolbar) && (
				<div
					className="absolute z-50 flex rounded bg-slate-900 text-xs text-white"
					style={{ left: clamp(left, b.x, b.x + b.width - 138), top: y >= b.y + 28 ? y - 28 : y }}
				>
					{(["fast", "ai"] as const).map((choice) => (
						<button
							key={choice}
							type="button"
							aria-pressed={engine === choice}
							className="px-2 py-1 aria-pressed:bg-blue-600"
							onClick={() => {
								busy.current = true;
								void runBatch(translation.source, translation.lines, ++request.current, choice);
							}}
						>
							{choice === "ai" ? "AI 精翻" : "极速翻译"}
						</button>
					))}
				</div>
			)}
			{(!shared || shared.toolbar) &&
				translation &&
				comparison &&
				(docked ? (
					<div
						className={
							styles.hudPopover +
							" absolute select-text overflow-auto whitespace-pre-wrap break-words p-3 text-sm text-white"
						}
						style={{
							left: roomRight >= roomLeft ? r.x + r.width + 12 : r.x - dockWidth - 12,
							top: clamp(r.y, b.y, b.y + b.height - Math.min(240, b.height)),
							width: dockWidth,
							maxHeight: Math.min(240, b.height),
						}}
					>
						<p className="mb-2 border-b border-white/20 pb-2 text-slate-300">
							{translation.source}
						</p>
						{translation.result}
					</div>
				) : (
					<div
						className="absolute flex overflow-hidden text-white"
						style={{ left, top: y, width: viewWidth, height: viewHeight }}
					>
						<div className="relative h-full w-1/2 shrink-0 overflow-hidden bg-slate-950">
							{!frozen && (
								<p className="h-full select-text overflow-auto whitespace-pre-wrap break-words p-2 pt-7 text-xs">
									{translation.source}
								</p>
							)}
							{frozen && (
								<div
									className="absolute origin-top-left overflow-hidden"
									style={{
										width: r.width,
										height: r.height,
										top: r.height / 4,
										transform: "scale(.5)",
									}}
								>
									<img
										alt="原始截图"
										src={frozen}
										className="absolute max-w-none"
										style={{ left: b.x - r.x, top: b.y - r.y, width: b.width, height: b.height }}
									/>
									<TextHighlights lines={translation.lines} />
								</div>
							)}
						</div>
						<div className="min-w-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-words bg-slate-950 p-2 text-xs">
							{frozen && (
								<p className="mb-2 border-b border-white/20 pb-2 text-slate-300">
									{translation.source}
								</p>
							)}
							{translation.result}
						</div>
					</div>
				))}
			{(!shared || shared.toolbar) && ocr !== null && (
				<div
					className={styles.hudPopover + " absolute flex flex-col p-2 text-white"}
					style={{
						left: panelLeft,
						top: clamp(r.y, b.y, b.y + b.height - 256),
						width: panelWidth,
						height: Math.min(190, Math.max(32, b.height - (!pin && showTools ? 66 : 0))),
					}}
				>
					<div className="flex items-center text-xs">
						<span className="mr-auto pl-2">提取文字</span>
						<IconButton label="复制文字" icon={Copy} click={() => copyText(ocr)} />
						<IconButton label="关闭文字面板" icon={X} click={back} />
					</div>
					<textarea
						aria-label="识别文字"
						className="min-h-0 flex-1 resize-none select-text rounded-lg bg-black/25 p-2 text-sm"
						value={ocr}
						onChange={(e) => setOcr(e.target.value)}
					/>
				</div>
			)}
			<div
				className="absolute left-0 top-0 flex cursor-default justify-end"
				style={{
					width: toolbarWidth,
					transform: pin ? undefined : `translate3d(${toolbarLeft}px,${top}px,0)`,
					pointerEvents: "none",
				}}
			>
				{(!shared || shared.toolbar) && status && (
					<div
						role="status"
						className="absolute max-w-full rounded-lg bg-slate-900 p-2 text-xs text-white"
						style={!pin && top > b.y + 60 ? { bottom: "110%" } : { top: "110%" }}
					>
						{status}
					</div>
				)}
				{!pin && showTools && (
					<SnipToolbar
						{...ink.controls}
						pin={!!pin}
						run={run}
						crop={!!crop}
						translation={!!translation}
						comparison={comparison}
						toggle={() => setComparison(!comparison)}
						back={back}
						copyText={() => copyText(translation?.result ?? "")}
					/>
				)}
			</div>
		</>
	);
}
