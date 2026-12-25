import {
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from "react";
import { useScopedT } from "@/contexts/I18nContext";
import {
	type EditableCaptionItem,
	moveOrResizeCaptionItem,
	withStoredCaptionTrack,
} from "@/lib/ai-edition/captions";
import { resolveCaptionLane } from "@/lib/ai-edition/captions/settings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import styles from "./CaptionLane.module.css";

function stamp(ms: number) {
	const ticks = Math.round(ms / 100);
	return (
		Math.floor(ticks / 600) +
		":" +
		String(Math.floor(ticks / 10) % 60).padStart(2, "0") +
		"." +
		(ticks % 10)
	);
}
export function CaptionLane({
	tl,
	total,
	canvasRef,
	pxPerSec,
	onSeek,
	onEditCaption,
}: {
	tl: ReturnType<typeof useTimeline>;
	total: number;
	canvasRef: RefObject<HTMLDivElement | null>;
	pxPerSec: number;
	onSeek: (sec: number) => void;
	onEditCaption?: (id: string) => void;
}) {
	const t = useScopedT("timeline");
	const { editableItems, settings, deleteCaption } = useCaptions();
	const selected = useProjectStore((s) => s.selectedCaptionId);
	const cancelRef = useRef<(() => void) | null>(null);
	const moved = useRef(false);
	const [live, setLive] = useState<EditableCaptionItem | null>(null);
	useEffect(() => () => cancelRef.current?.(), []);
	if (!editableItems.length && !settings.enabled) return null;

	function begin(e: ReactPointerEvent, index: number) {
		e.stopPropagation();
		if (e.button !== 0) return;
		cancelRef.current?.();
		moved.current = false;
		const {
			document: source,
			currentTimeSec,
			setDocument,
			saveDocument,
		} = useProjectStore.getState();
		if (!source) return;
		const base = source;
		const item = editableItems[index];
		const mode = (e.target as HTMLElement).dataset.edge ?? "move";
		const origin = e.clientX;
		const scale = (canvasRef.current?.getBoundingClientRect().width || total * pxPerSec) / total;
		if (scale <= 0) return;
		const targets = [
			currentTimeSec * 1000,
			...tl.clips.flatMap((c) => [c.timelineStartSec * 1000, c.timelineEndSec * 1000]),
			0,
			total * 1000,
			...editableItems.flatMap((entry) =>
				entry.id === item.id ? [] : [entry.startMs, entry.endMs],
			),
		];
		let frame = 0;
		let x = origin;
		let next = base;
		function flush() {
			frame = 0;
			if (useProjectStore.getState().document !== next) return;
			const delta = ((x - origin) * 1000) / scale;
			let snap = 0,
				nearest = 6000 / scale;
			const edges =
				mode === "start"
					? [item.startMs]
					: mode === "end"
						? [item.endMs]
						: [item.startMs, item.endMs];
			for (const target of targets)
				for (const edge of edges) {
					const diff = target - edge - delta;
					if (Math.abs(diff) <= nearest) {
						nearest = Math.abs(diff);
						snap = diff;
					}
				}
			const items = moveOrResizeCaptionItem(
				editableItems,
				item.id,
				mode === "start" || mode === "end" ? mode : "move",
				item.startMs + delta + snap,
				item.endMs + delta + snap,
				Math.round(total * 1000),
			);
			const preview =
				items === editableItems
					? base
					: withStoredCaptionTrack(base, {
							lane: resolveCaptionLane(base, settings),
							items,
						});
			if (preview !== next) {
				next = preview;
				setDocument(next, { history: false });
			}
			setLive(items.find((entry) => entry.id === item.id) ?? null);
		}
		function move(event: PointerEvent) {
			if (event.pointerId !== e.pointerId) return;
			x = event.clientX;
			if (!moved.current && Math.abs(x - origin) < 2) return;
			moved.current = true;
			if (!frame) frame = requestAnimationFrame(flush);
		}
		function cleanup() {
			cancelAnimationFrame(frame);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", finish);
			window.removeEventListener("pointercancel", cancel);
			window.removeEventListener("keydown", key, true);
			window.removeEventListener("blur", cancel);
			cancelRef.current = null;
			setLive(null);
		}
		function cancel() {
			cleanup();
			if (next !== base && useProjectStore.getState().document === next)
				setDocument(base, { history: false });
		}
		function key(event: KeyboardEvent) {
			if (event.key === "Escape") {
				event.stopPropagation();
				cancel();
			}
		}
		function finish(event: PointerEvent) {
			if (event.pointerId !== e.pointerId) return;
			if (frame) {
				cancelAnimationFrame(frame);
				flush();
			}
			cleanup();
			if (next !== base && useProjectStore.getState().document === next) {
				tl.selectCaption(item.id);
				void saveDocument(next, { history: true, historyBase: base });
			}
		}
		cancelRef.current = cancel;
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", finish);
		window.addEventListener("pointercancel", cancel);
		window.addEventListener("keydown", key, true);
		window.addEventListener("blur", cancel);
	}
	return (
		<div
			className={styles.lane}
			data-track-kind="caption"
			data-testid="caption-lane"
			role="group"
			aria-label={t("captions.laneTitle")}
		>
			{editableItems.map((item, index) => {
				const duration = (item.endMs - item.startMs) / 1000;
				const label = stamp(item.startMs) + " – " + stamp(item.endMs) + " · " + item.text;
				return (
					<button
						key={item.id}
						type="button"
						className={styles.pill}
						data-selected={item.id === selected}
						aria-label={label}
						title={label + " · " + t("captions.doubleClickHint")}
						style={{
							left: (item.startMs / 1000 / total) * 100 + "%",
							width: Math.max(0.1, (duration / total) * 100) + "%",
						}}
						onPointerDown={(event) => begin(event, index)}
						onClick={(event) => {
							event.stopPropagation();
							if (event.detail && moved.current) return;
							tl.selectCaption(item.id);
							onSeek(item.startMs / 1000);
						}}
						onDoubleClick={() => onEditCaption?.(item.id)}
						onKeyDown={(event) => {
							if (event.key === "Delete" || event.key === "Backspace") deleteCaption(item.id);
							else if (event.key === "Enter") onEditCaption?.(item.id);
							else return;
							event.stopPropagation();
							event.preventDefault();
						}}
					>
						<span data-edge="start" title={t("captions.resizeStart")} />
						{duration * pxPerSec >= 28 ? item.text : null}
						<span data-edge="end" title={t("captions.resizeEnd")} />
					</button>
				);
			})}
			{live && (
				<output
					className={styles.readout}
					style={{ left: (live.startMs / 1000 / total) * 100 + "%" }}
				>
					{stamp(live.startMs)} → {stamp(live.endMs)}
				</output>
			)}
		</div>
	);
}
