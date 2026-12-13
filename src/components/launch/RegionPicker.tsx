/**
 * Drag a rectangle over the desktop, or click a window to snap to it — the grammar every
 * screenshot tool uses.
 *
 * Recordings use desktop-relative selection. Screenshot windows each use the DIPs of one display.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { type Rect, SnipSelection } from "./SnipSelection";

type Point = { x: number; y: number };

/** A click without a drag is a slip; below this the snap window (or nothing) is confirmed. */
const MIN_DRAG_PX = 8;
/** Hover probes are dropped rather than queued, so this only bounds the request rate. */
const HOVER_INTERVAL_MS = 40;

function rectFrom(a: Point, b: Point): Rect {
	return {
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		width: Math.abs(a.x - b.x),
		height: Math.abs(a.y - b.y),
	};
}

// Preview and export must use the same display, including at mixed DPI.
function clipToDisplay(r: Rect, from: Point, frames: Rect[]) {
	const frame = frames.find(
		(f) => from.x >= f.x && from.x < f.x + f.width && from.y >= f.y && from.y < f.y + f.height,
	);
	if (!frame) return null;
	const x = Math.max(frame.x, r.x),
		y = Math.max(frame.y, r.y);
	const width = Math.min(frame.x + frame.width, r.x + r.width) - x;
	const height = Math.min(frame.y + frame.height, r.y + r.height) - y;
	return {
		bounds: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
		rect: { x, y, width, height },
	};
}

export function RegionPicker() {
	const t = useScopedT("launch");
	const [snipping] = useState(
		() => new URLSearchParams(window.location.search).get("mode") === "snip",
	);
	const canvas = useRef<HTMLCanvasElement>(null);
	const generation = useRef<number | undefined>(undefined);
	const [frames, setFrames] = useState<Rect[]>([]);
	const [locked, setLocked] = useState(false);
	const [session, setSession] = useState(0);
	const [selected, setSelected] = useState<Rect | null>(null);
	const [bounds, setBounds] = useState<Rect | null>(null);
	const [autoPin, setAutoPin] = useState(false);
	const [start, setStart] = useState<Point | null>(null);
	const [current, setCurrent] = useState<Point | null>(null);
	/** Window under the pointer, in picker-relative DIPs. */
	const [snap, setSnap] = useState<Rect | null>(null);
	const dragRef = useRef(false);
	const startRef = useRef<Point | null>(null);
	const lastHoverRef = useRef(-Infinity);
	const pickRevision = useRef(0);
	const hoverProbe = useRef<Promise<Rect | null> | undefined>(undefined);
	const confirming = useRef(false);

	const rect = start && current ? rectFrom(start, current) : null;

	const resetPick = useCallback(() => {
		pickRevision.current++;
		dragRef.current = false;
		confirming.current = false;
		startRef.current = null;
		lastHoverRef.current = -Infinity;
		hoverProbe.current = undefined;
		setStart(null);
		setCurrent(null);
		setSnap(null);
	}, []);

	const clearFrame = useCallback(() => {
		generation.current = undefined;
		if (canvas.current) {
			canvas.current.width = 1;
			canvas.current.height = 1;
		}
		setSelected(null);
		setFrames([]);
		setBounds(null);
		setAutoPin(false);
		setLocked(false);
		resetPick();
	}, [resetPick]);

	useEffect(() => {
		if (!snipping) return window.electronAPI?.onRegionPickerReset?.(resetPick);
		const api = window.electronAPI;
		const unsubscribe = api.onSnipOverlay((message) => {
			if (message.type === "clear") {
				clearFrame();
				return;
			}
			if (message.type === "lock") {
				resetPick();
				setSelected(null);
				setBounds(null);
				setLocked(message.locked);
				return;
			}
			clearFrame();
			generation.current = message.generation;
			const surface = canvas.current;
			const ctx = surface?.getContext("2d", { alpha: false });
			if (
				!surface ||
				!ctx ||
				message.bitmap.byteLength !== message.pixelWidth * message.pixelHeight * 4
			) {
				void api.snip({ action: "close", generation: message.generation });
				return;
			}
			surface.width = message.pixelWidth;
			surface.height = message.pixelHeight;
			const pixels = ctx.createImageData(message.pixelWidth, message.pixelHeight);
			for (let i = 0; i < message.bitmap.length; i += 4) {
				pixels.data[i] = message.bitmap[i + 2];
				pixels.data[i + 1] = message.bitmap[i + 1];
				pixels.data[i + 2] = message.bitmap[i];
				pixels.data[i + 3] = 255;
			}
			ctx.putImageData(pixels, 0, 0);
			setSession(message.generation);
			setFrames([{ x: 0, y: 0, width: message.width, height: message.height }]);
			setAutoPin(message.autoPin);
		});
		void api.snip({ action: "overlay-online" });
		return unsubscribe;
	}, [clearFrame, resetPick, snipping]);

	useLayoutEffect(() => {
		if (frames.length && generation.current === session) {
			// The bitmap and its interaction state are committed before the hidden window is shown.
			void window.electronAPI.snip({ action: "frame-ready", generation: session });
		}
	}, [frames, session]);

	const cancel = useCallback(() => {
		if (snipping) void window.electronAPI.snip({ action: "close", generation: generation.current });
		else {
			resetPick();
			void window.electronAPI?.regionPickerCancel?.();
		}
	}, [resetPick, snipping]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				cancel();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [cancel]);

	const windowAt = useCallback(
		(x: number, y: number) =>
			snipping
				? window.electronAPI
						.snip({ action: "window-at", x, y })
						.then((data) => data.windowBounds ?? null)
				: window.electronAPI?.regionWindowAt?.(x, y),
		[snipping],
	);

	useEffect(() => {
		const onMouseUp = async (event: MouseEvent) => {
			if (!dragRef.current) return;
			dragRef.current = false;
			const from = startRef.current ?? { x: event.clientX, y: event.clientY };
			const dragged = rectFrom(from, { x: event.clientX, y: event.clientY });
			function choose(r: Rect) {
				if (!snipping) {
					void window.electronAPI.regionPickerConfirm(r);
					return;
				}
				const clipped = clipToDisplay(r, from, frames);
				if (clipped && clipped.rect.width >= 1 && clipped.rect.height >= 1) {
					setBounds(clipped.bounds);
					setSelected(clipped.rect);
				} else release();
			}
			function release() {
				if (snipping)
					void window.electronAPI.snip({
						action: "selection-release",
						generation: generation.current,
					});
			}
			const moved = dragged.width >= MIN_DRAG_PX || dragged.height >= MIN_DRAG_PX;
			if (moved) {
				// A real drag is a rectangle: never silently upgraded to the window it happened over.
				resetPick();
				choose(dragged);
				return;
			}
			// Let the last hover probe finish before asking for the exact click position.
			confirming.current = true;
			const revision = pickRevision.current;
			try {
				await hoverProbe.current?.catch(() => null);
				if (revision !== pickRevision.current) return;
				const hit = await windowAt(event.clientX, event.clientY)?.catch(() => null);
				if (revision === pickRevision.current && hit) {
					choose(hit);
				} else if (revision === pickRevision.current) release();
			} finally {
				if (revision === pickRevision.current) resetPick();
			}
		};
		window.addEventListener("mouseup", onMouseUp);
		return () => window.removeEventListener("mouseup", onMouseUp);
	}, [resetPick, snipping, frames, windowAt]);

	const onMouseMove = (event: React.MouseEvent) => {
		if (dragRef.current) {
			setCurrent({ x: event.clientX, y: event.clientY });
			return;
		}
		// Hover: ask for the window under the pointer, rate-limited. Dropped answers are fine —
		// the preview is a convenience, and a queue would trail behind the pointer.
		const now = performance.now();
		if (
			confirming.current ||
			hoverProbe.current ||
			now - lastHoverRef.current < HOVER_INTERVAL_MS
		) {
			return;
		}
		lastHoverRef.current = now;
		const revision = pickRevision.current;
		const probe = windowAt(event.clientX, event.clientY);
		hoverProbe.current = probe;
		void probe
			?.then((hit) => {
				if (revision === pickRevision.current) setSnap(hit);
			})
			.catch(() => undefined)
			.finally(() => {
				if (hoverProbe.current === probe) hoverProbe.current = undefined;
			});
	};

	const candidate = rect ?? snap;
	const preview = locked
		? null
		: (selected ??
			(snipping && candidate
				? clipToDisplay(candidate, start ?? { x: 0, y: 0 }, frames)?.rect
				: candidate));
	const dim = (style: React.CSSProperties) => (
		<div className="absolute bg-black/35" style={{ ...style, pointerEvents: "none" }} />
	);

	return (
		<div
			className="fixed inset-0 select-none overflow-hidden"
			style={{ cursor: "crosshair", background: snipping ? "#111827" : "rgba(0,0,0,0.35)" }}
			onPointerDown={(event) => {
				if (snipping && !locked && !selected && frames.length && event.button === 0) {
					event.currentTarget.setPointerCapture(event.pointerId);
				}
			}}
			onPointerCancel={() => {
				if (!snipping || !dragRef.current) return;
				resetPick();
				void window.electronAPI.snip({
					action: "selection-release",
					generation: generation.current,
				});
			}}
			onMouseDown={(event) => {
				if (
					locked ||
					selected ||
					(snipping && !frames.length) ||
					confirming.current ||
					event.button !== 0
				)
					return;
				if (snipping)
					void window.electronAPI.snip({
						action: "selection-start",
						generation: generation.current,
					});
				dragRef.current = true;
				startRef.current = { x: event.clientX, y: event.clientY };
				setStart({ x: event.clientX, y: event.clientY });
				setCurrent({ x: event.clientX, y: event.clientY });
			}}
			onMouseMove={selected || locked ? undefined : onMouseMove}
		>
			{snipping && (
				<canvas
					ref={canvas}
					data-frozen="0,0"
					className="pointer-events-none absolute inset-0 h-full w-full"
				/>
			)}
			{preview ? (
				<>
					{/* Four plain strips instead of one huge box-shadow: a 9999px rounded shadow
					rasterises the whole screen on every pointer move, which reads as a stuttering drag. */}
					{dim({ left: 0, top: 0, width: "100%", height: Math.max(0, preview.y) })}
					{dim({ left: 0, top: preview.y + preview.height, width: "100%", bottom: 0 })}
					{dim({ left: 0, top: preview.y, width: Math.max(0, preview.x), height: preview.height })}
					{dim({
						left: preview.x + preview.width,
						top: preview.y,
						right: 0,
						height: preview.height,
					})}
					{selected && bounds ? (
						<SnipSelection
							key={session}
							rect={selected}
							bounds={bounds}
							change={setSelected}
							cancel={cancel}
							autoPin={autoPin}
						/>
					) : (
						<>
							<div
								className={`absolute rounded-sm border-2 ${
									rect ? "border-emerald-400" : "border-sky-400 border-dashed"
								}`}
								style={{
									left: preview.x,
									top: preview.y,
									width: preview.width,
									height: preview.height,
									pointerEvents: "none",
								}}
							/>
							<div
								className="absolute rounded bg-black/70 px-2 py-1 text-xs font-medium text-white"
								style={{
									left: preview.x,
									top: preview.y > 28 ? preview.y - 26 : preview.y + preview.height + 6,
									pointerEvents: "none",
								}}
							>
								{Math.round(preview.width)} × {Math.round(preview.height)}
							</div>
						</>
					)}
				</>
			) : locked ? (
				dim({ inset: 0 })
			) : (
				<div
					className={`absolute inset-0 flex items-center justify-center ${snipping ? "bg-black/35" : ""}`}
				>
					<div className="rounded-lg bg-black/70 px-4 py-2 text-sm text-white">
						{snipping ? "拖动框选截屏区域 · 单击选择窗口 · Esc 取消" : t("recording.regionHint")}
					</div>
				</div>
			)}
		</div>
	);
}

export default RegionPicker;
