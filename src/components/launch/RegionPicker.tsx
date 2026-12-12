/**
 * Drag a rectangle over the desktop, or click a window to snap to it — the grammar every
 * screenshot tool uses.
 *
 * The overlay is one window spanning every display, so a drag may start anywhere, including on a
 * second monitor. Hovering asks the main process which top-level window is under the pointer and
 * draws it as a snap preview; a click (a press and release without a real drag) selects that
 * window, while a drag still means "this exact rectangle".
 *
 * Coordinates: the preview is drawn in client space, but the ANSWER is absolute virtual-desktop
 * DIPs (MouseEvent.screenX). The window can be moved or resized by the OS mid-session, so
 * window-relative coordinates cannot be trusted to describe a position on the desktop.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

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

export function RegionPicker() {
	const t = useScopedT("launch");
	const [start, setStart] = useState<Point | null>(null);
	const [current, setCurrent] = useState<Point | null>(null);
	/** Window under the pointer, in ABSOLUTE DIPs, from the native probe. */
	const [snap, setSnap] = useState<Rect | null>(null);
	const dragRef = useRef(false);
	/** Absolute-DIP position of this window's client origin, learned from the first mouse event. */
	const originRef = useRef<Point | null>(null);
	const startRef = useRef<Point | null>(null);
	const lastHoverRef = useRef(0);

	const rect = start && current ? rectFrom(start, current) : null;

	const cancel = useCallback(() => {
		void window.electronAPI?.regionPickerCancel?.();
	}, []);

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

	useEffect(() => {
		const onMouseUp = (event: MouseEvent) => {
			if (!dragRef.current) return;
			dragRef.current = false;
			const from = startRef.current ?? { x: event.clientX, y: event.clientY };
			const dragged = rectFrom(from, { x: event.clientX, y: event.clientY });
			const moved = dragged.width >= MIN_DRAG_PX || dragged.height >= MIN_DRAG_PX;
			if (moved) {
				// A real drag is a rectangle: never silently upgraded to the window it happened over.
				void window.electronAPI?.regionPickerConfirm?.(dragged);
				return;
			}
			// A click snaps to the window under it; with no window there is nothing to confirm.
			void window.electronAPI
				?.regionWindowAt?.(event.clientX, event.clientY)
				.then((hit) => {
					if (hit) {
						void window.electronAPI?.regionPickerConfirm?.(hit);
					}
					setStart(null);
					setCurrent(null);
					setSnap(null);
				})
				.catch(() => {
					setStart(null);
					setCurrent(null);
				});
		};
		window.addEventListener("mouseup", onMouseUp);
		return () => window.removeEventListener("mouseup", onMouseUp);
	}, []);

	const onMouseMove = (event: React.MouseEvent) => {
		originRef.current = {
			x: event.screenX - event.clientX,
			y: event.screenY - event.clientY,
		};
		if (dragRef.current) {
			setCurrent({ x: event.clientX, y: event.clientY });
			return;
		}
		// Hover: ask for the window under the pointer, rate-limited. Dropped answers are fine —
		// the preview is a convenience, and a queue would trail behind the pointer.
		const now = performance.now();
		if (now - lastHoverRef.current < HOVER_INTERVAL_MS) return;
		lastHoverRef.current = now;
		void window.electronAPI
			?.regionWindowAt?.(event.clientX, event.clientY)
			.then((hit) => setSnap(hit))
			.catch(() => undefined);
	};

	const preview = rect ?? snap;
	const dim = (style: React.CSSProperties) => (
		<div className="absolute bg-black/35" style={{ ...style, pointerEvents: "none" }} />
	);

	return (
		<div
			className="fixed inset-0 select-none overflow-hidden"
			style={{ cursor: "crosshair", background: "rgba(0,0,0,0.35)" }}
			onMouseDown={(event) => {
				dragRef.current = true;
				startRef.current = { x: event.clientX, y: event.clientY };
				originRef.current = {
					x: event.screenX - event.clientX,
					y: event.screenY - event.clientY,
				};
				setStart({ x: event.clientX, y: event.clientY });
				setCurrent({ x: event.clientX, y: event.clientY });
			}}
			onMouseMove={onMouseMove}
		>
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
			) : (
				<div className="absolute inset-0 flex items-center justify-center">
					<div className="rounded-lg bg-black/70 px-4 py-2 text-sm text-white">
						{t("recording.regionHint")}
					</div>
				</div>
			)}
		</div>
	);
}

export default RegionPicker;
