import { type PointerEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import { type AnnotationFont, annotationFonts } from "../../../electron/snipCore";
import type { Rect } from "./SnipSelection";
import {
	canvas,
	context,
	flatten,
	type Mark,
	paint,
	type Tool,
	type Transform,
} from "./snipDrawing";

export function useSnipInk(r: Rect, b: Rect, pinned: boolean) {
	const [tool, select] = useState<Tool | null>(null);
	const [color, setColor] = useState("#ff4949");
	const [width, setWidth] = useState(4);
	const [fontSize, setFontSize] = useState(20);
	const [font, setFont] = useState<AnnotationFont>("system");
	const [bold, setBold] = useState(false);
	const [marks, setMarks] = useState<Mark[]>([]);
	const [index, setIndex] = useState(0);
	const [text, setText] = useState<Mark | null>(null);
	const overlay = useRef<HTMLCanvasElement>(null);
	const base = useRef<HTMLCanvasElement | null>(null);
	const active = useRef<Mark | null>(null);
	const committed = useRef<HTMLCanvasElement | null>(null);
	const frame = useRef(0);

	useLayoutEffect(() => {
		const canvas = overlay.current;
		return () => {
			if (canvas) {
				canvas.width = 1;
				canvas.height = 1;
			}
			base.current = null;
			committed.current = null;
			active.current = null;
		};
	}, []);

	// Work in source pixels, independent of the pin's current zoom and monitor DPI.
	const source = useCallback(() => {
		if (base.current) return base.current;
		const key = pinned ? "pin" : b.x + "," + b.y;
		const img = document.querySelector<HTMLImageElement>('[data-frozen="' + key + '"]');
		if (!img?.naturalWidth) throw Error("图片尚未加载");
		const sx = img.naturalWidth / b.width,
			sy = img.naturalHeight / b.height;
		const el = canvas(r.width * sx, r.height * sy);
		context(el).drawImage(img, -Math.floor((r.x - b.x) * sx), -Math.floor((r.y - b.y) * sy));
		base.current = el;
		return el;
	}, [pinned, r, b]);
	function commit(mark: Mark) {
		setMarks([...marks.slice(0, index), mark]);
		setIndex(index + 1);
	}
	const redraw = useCallback(() => {
		const el = overlay.current;
		if (!el) return;
		if (!index && !active.current) {
			el.width = 1;
			committed.current = null;
			return;
		}
		const image = source();
		el.width = image.width;
		el.height = image.height;
		const ctx = context(el);
		if (!committed.current) {
			const saved = canvas(image.width, image.height);
			const ink = context(saved);
			for (const mark of marks.slice(0, index)) paint(ink, mark, image);
			committed.current = saved;
		}
		ctx.drawImage(committed.current, 0, 0);
		if (active.current) paint(ctx, active.current, image);
	}, [index, marks, source]);

	useLayoutEffect(() => {
		base.current = null;
		committed.current = null;
		redraw();
		return () => cancelAnimationFrame(frame.current);
	}, [redraw]);
	function point(e: PointerEvent) {
		const image = source();
		return {
			x: Math.max(0, Math.min(1, (e.clientX - r.x) / r.width)) * image.width,
			y: Math.max(0, Math.min(1, (e.clientY - r.y) / r.height)) * image.height,
		};
	}
	function start(e: PointerEvent) {
		if (!tool || e.button !== 0) return;
		const scale = source().width / r.width;
		const mark = { points: [point(e)], tool, color, width: width * scale };
		if (tool === "text") {
			// Keep the pointer press from blurring the new input before typing starts.
			e.preventDefault();
			setText({ ...mark, fontSize: fontSize * scale, font, bold });
			return;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		active.current = mark;
		redraw();
	}
	function move(e: PointerEvent) {
		const mark = active.current;
		if (!mark) return;
		const p = point(e);
		if (["erase", "brush", "highlight"].includes(mark.tool)) mark.points.push(p);
		else mark.points[1] = p;
		cancelAnimationFrame(frame.current);
		frame.current = requestAnimationFrame(redraw);
	}
	function finish(e: PointerEvent) {
		const mark = active.current;
		if (!mark) return;
		move(e);
		active.current = null;
		commit(mark);
	}
	function exportImage(transform?: Transform, crop?: Rect) {
		if (!index && !transform) return undefined;
		const image = source();
		const sx = image.width / r.width,
			sy = image.height / r.height;
		return flatten(
			image,
			marks.slice(0, index),
			transform,
			crop
				? {
						x: Math.round(crop.x * sx),
						y: Math.round(crop.y * sy),
						width: crop.width * sx,
						height: crop.height * sy,
					}
				: undefined,
		);
	}
	const layer = (
		<>
			<canvas ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full" />
			{text && (
				<input
					autoFocus
					aria-label="标注文字"
					className="absolute z-20 select-text rounded bg-black/50 p-0 leading-none outline outline-1 outline-white"
					style={{
						left: (text.points[0].x / source().width) * r.width,
						top: (text.points[0].y / source().height) * r.height,
						maxWidth: "100%",
						color: text.color,
						fontFamily: annotationFonts[text.font ?? "system"],
						fontWeight: text.bold ? 700 : 400,
						fontSize: ((text.fontSize ?? 20) / source().width) * r.width,
					}}
					onPointerDown={(e) => e.stopPropagation()}
					onBlur={(e) => {
						if (e.target.value) commit({ ...text, text: e.target.value });
						setText(null);
					}}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter") e.currentTarget.blur();
						if (e.key === "Escape") {
							e.stopPropagation();
							setText(null);
						}
					}}
				/>
			)}
		</>
	);
	return {
		layer,
		start,
		move,
		finish,
		exportImage,
		clear: () => {
			setMarks([]);
			setIndex(0);
			base.current = null;
			select(null);
		},
		controls: {
			tool,
			select,
			color,
			setColor,
			width,
			setWidth,
			fontSize,
			setFontSize,
			font,
			setFont,
			bold,
			setBold,
			undo: () => setIndex(Math.max(0, index - 1)),
			redo: () => setIndex(Math.min(marks.length, index + 1)),
			canUndo: index > 0,
			canRedo: index < marks.length,
		},
	};
}
