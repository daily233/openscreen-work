/**
 * Drag a rectangle over the desktop, or click a window to snap to it — the grammar every
 * screenshot tool uses.
 *
 * The overlay is one window spanning every display, so a drag may start anywhere, including on a
 * second monitor. Hovering asks the main process which top-level window is under the pointer and
 * draws it as a snap preview; a click (a press and release without a real drag) selects that
 * window, while a drag still means "this exact rectangle".
 *
 * The preview and confirmation use picker-relative DIPs. Main converts them using the
 * current bounds of the picker window.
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
	const [snipping, setSnipping] = useState(
		() => new URLSearchParams(window.location.search).get("mode") === "snip",
	);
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

	useEffect(
		() =>
			window.electronAPI?.onRegionPickerReset?.((mode) => {
				setSnipping(mode === "snip");
				resetPick();
			}),
		[resetPick],
	);

	const cancel = useCallback(() => {
		resetPick();
		void window.electronAPI?.regionPickerCancel?.();
	}, [resetPick]);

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
		const onMouseUp = async (event: MouseEvent) => {
			if (!dragRef.current) return;
			dragRef.current = false;
			const from = startRef.current ?? { x: event.clientX, y: event.clientY };
			const dragged = rectFrom(from, { x: event.clientX, y: event.clientY });
			const moved = dragged.width >= MIN_DRAG_PX || dragged.height >= MIN_DRAG_PX;
			if (moved) {
				// A real drag is a rectangle: never silently upgraded to the window it happened over.
				resetPick();
				void window.electronAPI?.regionPickerConfirm?.(dragged);
				return;
			}
			// Let the last hover probe finish before asking for the exact click position.
			confirming.current = true;
			const revision = pickRevision.current;
			try {
				await hoverProbe.current?.catch(() => null);
				if (revision !== pickRevision.current) return;
				const hit = await window.electronAPI
					?.regionWindowAt?.(event.clientX, event.clientY)
					.catch(() => null);
				if (revision === pickRevision.current && hit) {
					void window.electronAPI?.regionPickerConfirm?.(hit);
				}
			} finally {
				if (revision === pickRevision.current) resetPick();
			}
		};
		window.addEventListener("mouseup", onMouseUp);
		return () => window.removeEventListener("mouseup", onMouseUp);
	}, [resetPick]);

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
		const probe = window.electronAPI?.regionWindowAt?.(event.clientX, event.clientY);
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

	const preview = rect ?? snap;
	const dim = (style: React.CSSProperties) => (
		<div className="absolute bg-black/35" style={{ ...style, pointerEvents: "none" }} />
	);

	return (
		<div
			className="fixed inset-0 select-none overflow-hidden"
			style={{ cursor: "crosshair", background: "rgba(0,0,0,0.35)" }}
			onMouseDown={(event) => {
				if (confirming.current || event.button !== 0) return;
				dragRef.current = true;
				startRef.current = { x: event.clientX, y: event.clientY };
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
						{snipping ? "拖动框选截屏区域 · 单击选择窗口 · Esc 取消" : t("recording.regionHint")}
					</div>
				</div>
			)}
		</div>
	);
}

export default RegionPicker;
