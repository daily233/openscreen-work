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
	const [snipping, setSnipping] = useState(
		() => new URLSearchParams(window.location.search).get("mode") === "snip",
	);
	const [frames, setFrames] = useState<(Rect & { url: string })[]>([]);
	const [generation, setGeneration] = useState<number>();
	const [session, setSession] = useState(0);
	const init = useRef<{ session: number; data: ReturnType<typeof window.electronAPI.snip> } | null>(
		null,
	);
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

	useEffect(
		() =>
			window.electronAPI?.onRegionPickerReset?.((mode) => {
				init.current = null;
				setSession((n) => n + 1);
				setSelected(null);
				setFrames([]);
				setBounds(null);
				setAutoPin(false);
				setGeneration(undefined);
				setSnipping(mode === "snip");
				resetPick();
			}),
		[resetPick],
	);

	const cancel = useCallback(() => {
		init.current = null;
		setSelected(null);
		setFrames([]);
		setBounds(null);
		setAutoPin(false);
		setGeneration(undefined);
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
		if (!snipping || !window.electronAPI?.snip) return;
		let active = true;
		const urls: string[] = [];
		if (init.current?.session !== session)
			init.current = { session, data: window.electronAPI.snip({ action: "init" }) };
		void init.current.data
			.then((data) => {
				if (active && init.current?.session === session) {
					if (!data.frames?.length) {
						cancel();
						return;
					}
					setGeneration(data.generation);
					setFrames(
						data.frames.map(({ png, ...rect }) => {
							const url = URL.createObjectURL(
								new Blob([Uint8Array.from(png)], { type: "image/png" }),
							);
							urls.push(url);
							return { ...rect, url };
						}),
					);
					setAutoPin(!!data.autoPin);
				}
			})
			.catch(() => {
				if (active && init.current?.session === session) cancel();
			});
		return () => {
			active = false;
			for (const url of urls) URL.revokeObjectURL(url);
		};
	}, [snipping, session, cancel]);

	useEffect(() => {
		if (!frames.length || generation === undefined) return;
		let active = true;
		let animation = 0;
		const images = document.querySelectorAll<HTMLImageElement>("img[data-frozen]");
		void Promise.all(Array.from(images, (image) => image.decode()))
			.then(() => {
				if (!active) return;
				animation = requestAnimationFrame(() => {
					animation = requestAnimationFrame(() => {
						if (active) void window.electronAPI.snip({ action: "frame-ready", generation });
					});
				});
			})
			.catch(() => {
				if (active) cancel();
			});
		return () => {
			active = false;
			cancelAnimationFrame(animation);
		};
	}, [frames, generation, cancel]);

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
				if (clipped && clipped.rect.width > 0 && clipped.rect.height > 0) {
					setBounds(clipped.bounds);
					setSelected(clipped.rect);
				}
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
				const hit = await window.electronAPI
					?.regionWindowAt?.(event.clientX, event.clientY)
					.catch(() => null);
				if (revision === pickRevision.current && hit) {
					choose(hit);
				}
			} finally {
				if (revision === pickRevision.current) resetPick();
			}
		};
		window.addEventListener("mouseup", onMouseUp);
		return () => window.removeEventListener("mouseup", onMouseUp);
	}, [resetPick, snipping, frames]);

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

	const preview =
		selected ??
		(snipping && start && rect ? clipToDisplay(rect, start, frames)?.rect : (rect ?? snap));
	const dim = (style: React.CSSProperties) => (
		<div className="absolute bg-black/35" style={{ ...style, pointerEvents: "none" }} />
	);

	return (
		<div
			className="fixed inset-0 select-none overflow-hidden"
			style={{ cursor: "crosshair", background: snipping ? "#111827" : "rgba(0,0,0,0.35)" }}
			onMouseDown={(event) => {
				if (selected || (snipping && !frames.length) || confirming.current || event.button !== 0)
					return;
				dragRef.current = true;
				startRef.current = { x: event.clientX, y: event.clientY };
				setStart({ x: event.clientX, y: event.clientY });
				setCurrent({ x: event.clientX, y: event.clientY });
			}}
			onMouseMove={selected ? undefined : onMouseMove}
		>
			{frames.map((f) => (
				<img
					key={f.x + "," + f.y}
					data-frozen={f.x + "," + f.y}
					alt=""
					draggable={false}
					src={f.url}
					className="pointer-events-none absolute max-w-none"
					style={{ left: f.x, top: f.y, width: f.width, height: f.height }}
				/>
			))}
			{snipping && !preview && dim({ inset: 0 })}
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
