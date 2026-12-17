import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { intersectRegion } from "../../../electron/regionIntersection";
import type { SnipCommand, SnipInkState, SnipOverlayEvent } from "../../../electron/snipCore";
import { localRect } from "../../../electron/snipGeometry";
import { type Rect, SnipSelection } from "./SnipSelection";

type Begin = Extract<SnipOverlayEvent, { type: "begin" }>;
type Selection = Extract<SnipOverlayEvent, { type: "selection" }>;
type GestureAction =
	| "selection-start"
	| "selection-gesture"
	| "selection-move"
	| "selection-end"
	| "selection-release";

function paintBitmap(surface: HTMLCanvasElement, width: number, height: number, bytes: Uint8Array) {
	const context = surface.getContext("2d");
	if (!context || bytes.byteLength !== width * height * 4) return false;
	surface.width = width;
	surface.height = height;
	const pixels = context.createImageData(width, height);
	for (let i = 0; i < bytes.length; i += 4) {
		const alpha = bytes[i + 3];
		const scale = alpha ? 255 / alpha : 0;
		pixels.data[i] = bytes[i + 2] * scale;
		pixels.data[i + 1] = bytes[i + 1] * scale;
		pixels.data[i + 2] = bytes[i] * scale;
		pixels.data[i + 3] = alpha;
	}
	context.putImageData(pixels, 0, 0);
	return true;
}

function paintDesktop(canvas: HTMLCanvasElement, { bounds, frames }: Begin) {
	const context = canvas.getContext("2d");
	if (!context || !frames.length) return false;
	const scale = window.devicePixelRatio || 1;
	canvas.width = Math.round(bounds.width * scale);
	canvas.height = Math.round(bounds.height * scale);
	context.scale(canvas.width / bounds.width, canvas.height / bounds.height);
	const tile = document.createElement("canvas");
	for (const { rect, width, height, bitmap } of frames) {
		if (!paintBitmap(tile, width, height, bitmap)) return false;
		context.drawImage(tile, rect.x - bounds.x, rect.y - bounds.y, rect.width, rect.height);
	}
	tile.width = 0;
	return true;
}

export function SnipOverlay() {
	const generation = useRef<number | undefined>(undefined);
	const backdrop = useRef<HTMLCanvasElement>(null);
	const [display, setDisplay] = useState<Omit<Begin, "frames"> | null>(null);
	const [selection, setSelection] = useState<Selection | null>(null);
	const [confirmed, setConfirmed] = useState(false);
	const [locked, setLocked] = useState(false);
	const [snap, setSnap] = useState<Rect | null>(null);
	const [ink, setInk] = useState<SnipInkState>();
	const [source, setSource] = useState<{ selection: Selection; canvas: HTMLCanvasElement }>();
	const [sourceError, setSourceError] = useState("");
	const creating = useRef<number | null>(null);
	const hover = useRef({ pending: false, time: -Infinity, revision: 0 });
	const moveFrame = useRef(0);

	const send = useCallback(
		(command: SnipCommand) =>
			window.electronAPI.snip({
				...command,
				generation: generation.current,
			}),
		[],
	);
	const cancel = useCallback(() => void send({ action: "close" }), [send]);
	const gesture = useCallback(
		(action: GestureAction, edge?: string) => {
			if (action === "selection-move") {
				if (!moveFrame.current) {
					moveFrame.current = requestAnimationFrame(() => {
						moveFrame.current = 0;
						void send({ action });
					});
				}
				return;
			}
			cancelAnimationFrame(moveFrame.current);
			moveFrame.current = 0;
			void send(edge ? { action, edge } : { action });
		},
		[send],
	);

	useEffect(() => {
		const api = window.electronAPI;
		function clear() {
			if (backdrop.current) backdrop.current.width = 0;
			generation.current = undefined;
			creating.current = null;
			hover.current = { pending: false, time: -Infinity, revision: 0 };
			cancelAnimationFrame(moveFrame.current);
			moveFrame.current = 0;
			setDisplay(null);
			setSelection(null);
			setConfirmed(false);
			setLocked(false);
			setSnap(null);
			setInk(undefined);
			setSource(undefined);
			setSourceError("");
		}
		const unsubscribe = api.onSnipOverlay((message) => {
			switch (message.type) {
				case "clear":
					clear();
					break;
				case "begin":
					clear();
					generation.current = message.generation;
					if (!backdrop.current || !paintDesktop(backdrop.current, message)) {
						void api.snip({ action: "close", generation: message.generation });
						break;
					}
					setDisplay({
						type: "begin",
						generation: message.generation,
						autoPin: message.autoPin,
						bounds: message.bounds,
					});
					break;
				case "selection":
					hover.current.revision++;
					setSnap(null);
					setSelection(message);
					setLocked(!message.settled);
					if (message.settled) setConfirmed(!!message.rect);
					break;
			}
		});
		void api.snip({ action: "overlay-online" });
		return () => {
			cancelAnimationFrame(moveFrame.current);
			unsubscribe?.();
		};
	}, []);

	useEffect(() => {
		if (!display) return;
		// Allow the frozen canvas and veil to composite before the window takes focus.
		let frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => {
				if (generation.current === display.generation) void send({ action: "overlay-painted" });
			});
		});
		return () => cancelAnimationFrame(frame);
	}, [display, send]);

	useEffect(() => {
		function handleEscape(event: KeyboardEvent) {
			if (event.key === "Escape") {
				event.preventDefault();
				cancel();
			}
		}
		window.addEventListener("keydown", handleEscape);
		return () => window.removeEventListener("keydown", handleEscape);
	}, [cancel]);

	useEffect(() => {
		if (!confirmed || !selection?.rect) {
			setSource(undefined);
			return;
		}
		let stale = false;
		setSourceError("");
		void send({ action: "selection-source" })
			.then(({ frame }) => {
				if (stale || !frame) return;
				const canvas = document.createElement("canvas");
				if (!paintBitmap(canvas, frame.width, frame.height, frame.bitmap))
					throw Error("无法加载截图");
				setSource({ selection, canvas });
			})
			.catch((error) => {
				if (!stale) setSourceError(String(error));
			});
		return () => {
			stale = true;
		};
	}, [confirmed, selection, send]);

	useEffect(() => {
		const canvas = source?.canvas;
		return () => {
			if (canvas) {
				canvas.width = 1;
				canvas.height = 1;
			}
		};
	}, [source]);

	const globalRect = selection?.rect ?? snap;
	const visible = globalRect && display && intersectRegion(globalRect, display.bounds);
	const cutout = visible && display ? localRect(visible, display.bounds) : null;
	const local = globalRect && display ? localRect(globalRect, display.bounds) : null;
	const dim = (style: CSSProperties) => (
		<div
			className="pointer-events-none absolute"
			style={{ ...style, backgroundColor: "rgba(0,0,0,0.35)" }}
		/>
	);

	return (
		<div
			className="snip-surface fixed inset-0 cursor-crosshair touch-none select-none overflow-hidden"
			onMouseDownCapture={(event) => {
				// Keep the editor focused until contextmenu can commit it on an outside click.
				if (
					event.button === 2 &&
					document.activeElement instanceof HTMLInputElement &&
					document.activeElement.type === "text" &&
					event.target !== document.activeElement
				)
					event.preventDefault();
			}}
			onContextMenu={(event) => {
				if (event.target instanceof HTMLInputElement && event.target.type === "text") return;
				event.preventDefault();
				const editor = document.activeElement;
				if (
					editor instanceof HTMLInputElement &&
					editor.type === "text" &&
					event.currentTarget.contains(editor)
				) {
					editor.blur();
					return;
				}
				if (display) cancel();
			}}
			onPointerDown={(event) => {
				if (!display || locked || confirmed || creating.current !== null || event.button !== 0)
					return;
				event.currentTarget.setPointerCapture(event.pointerId);
				creating.current = event.pointerId;
				hover.current.revision++;
				setSnap(null);
				void send({ action: "selection-start", x: event.clientX, y: event.clientY });
			}}
			onPointerMove={(event) => {
				if (creating.current === event.pointerId) {
					gesture("selection-move");
					return;
				}
				if (!display || locked || confirmed) return;
				const probe = hover.current;
				const now = performance.now();
				if (probe.pending || now - probe.time < 40) return;
				const revision = probe.revision;
				probe.pending = true;
				probe.time = now;
				void send({ action: "window-at", x: event.clientX, y: event.clientY })
					.then(({ windowBounds }) => {
						if (probe === hover.current && revision === probe.revision)
							setSnap(windowBounds ?? null);
					})
					.catch(() => undefined)
					.finally(() => {
						probe.pending = false;
					});
			}}
			onPointerUp={(event) => {
				if (event.button !== 0 || creating.current !== event.pointerId) return;
				creating.current = null;
				gesture("selection-end");
			}}
			onLostPointerCapture={(event) => {
				if (creating.current !== event.pointerId) return;
				creating.current = null;
				gesture("selection-release");
			}}
		>
			<canvas ref={backdrop} className="pointer-events-none absolute inset-0 size-full" />
			{source && confirmed && local && (
				<div
					className="absolute pointer-events-none overflow-hidden"
					style={{ left: local.x, top: local.y, width: local.width, height: local.height }}
					ref={(node) => {
						const previous = source.selection.rect;
						if (node && previous && globalRect) {
							// Clip the last crop in desktop coordinates until its replacement arrives.
							Object.assign(source.canvas.style, {
								position: "absolute",
								left: previous.x - globalRect.x + "px",
								top: previous.y - globalRect.y + "px",
								width: previous.width + "px",
								height: previous.height + "px",
							});
							if (node.firstChild !== source.canvas) node.replaceChildren(source.canvas);
						}
					}}
				/>
			)}
			{display &&
				(cutout ? (
					<>
						{dim({ inset: "0 0 auto", height: cutout.y })}
						{dim({ inset: `${cutout.y + cutout.height}px 0 0` })}
						{dim({ left: 0, top: cutout.y, width: cutout.x, height: cutout.height })}
						{dim({ left: cutout.x + cutout.width, right: 0, top: cutout.y, height: cutout.height })}
					</>
				) : (
					dim({ inset: 0 })
				))}
			{display && local && confirmed ? (
				<SnipSelection
					rect={local}
					bounds={{ ...display.bounds, x: 0, y: 0 }}
					cancel={cancel}
					autoPin={display.autoPin}
					shared={{
						generation: display.generation,
						toolbar: !!selection?.toolbar,
						settled: !!selection?.settled,
						gesture,
						ink: {
							state: ink,
							update: setInk,
							preview: () => {},
							remote: null,
							source: source?.canvas ?? null,
							ready: !!source && source.selection === selection,
							origin: display.bounds,
						},
					}}
				/>
			) : cutout && local ? (
				<div
					className={`pointer-events-none absolute border-2 ${selection?.rect ? "border-emerald-400" : "border-dashed border-sky-400"}`}
					style={{ left: local.x, top: local.y, width: local.width, height: local.height }}
				/>
			) : null}
			{sourceError && selection?.toolbar && (
				<p role="status" className="absolute bottom-2 left-2 rounded bg-black/70 p-2 text-white">
					{sourceError}
				</p>
			)}
		</div>
	);
}
