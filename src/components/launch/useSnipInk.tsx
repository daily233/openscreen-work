import {
	type MouseEvent,
	type PointerEvent,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {
	type AnnotationFont,
	annotationFonts,
	type SnipInkState,
} from "../../../electron/snipCore";
import type { Rect } from "./SnipSelection";
import {
	canvas,
	context,
	flatten,
	flattenCanvas,
	type Mark,
	type Point,
	paint,
	type Tool,
	type Transform,
	textBounds,
} from "./snipDrawing";

export type SharedInk = {
	state: SnipInkState | undefined;
	update: (state: SnipInkState) => void;
	preview: (mark: Mark | null) => void;
	remote: Mark | null;
	source: HTMLCanvasElement | null;
	ready: boolean;
	origin: Rect;
};

const initialInk: SnipInkState = {
	history: [[]],
	index: 0,
	tool: null,
	color: "#ff4949",
	width: 4,
	fontSize: 20,
	font: "yahei",
	bold: false,
	italic: false,
};

export function useSnipInk(r: Rect, b: Rect, pinned: boolean, shared?: SharedInk) {
	const [local, setLocal] = useState(initialInk);
	const state = shared ? (shared.state ?? initialInk) : local;
	const { tool, color, width, fontSize, font, bold, italic, history, index } = state;
	const update = (patch: Partial<SnipInkState>) =>
		(shared?.update ?? setLocal)({ ...state, ...patch });
	const select = (tool: Tool | null) => update({ tool });
	const marks = history[index];
	const [selected, setSelected] = useState<number | null>(null);
	const [text, setText] = useState<{ mark: Mark; index?: number } | null>(null);
	const editor = useRef<HTMLInputElement>(null);
	const sharedSource = shared?.source;
	const isShared = !!shared;
	const remote = shared?.remote;
	const remoteMark = useRef<Mark | null>(null);
	const [preview, setPreview] = useState<Mark | null>(null);
	const textDrag = useRef<{
		index: number;
		mark: Mark;
		origin: Point;
		edge?: string;
	} | null>(null);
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
		if (sharedSource) return sharedSource;
		if (base.current) return base.current;
		const key = pinned ? "pin" : b.x + "," + b.y;
		const img = document.querySelector<HTMLImageElement | HTMLCanvasElement>(
			`[data-frozen="${key}"]`,
		);
		if (!img) throw Error("图片尚未加载");
		const width = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
		const height = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
		if (!width || !height) throw Error("图片尚未加载");
		const sx = width / b.width,
			sy = height / b.height;
		const el = canvas(r.width * sx, r.height * sy);
		context(el).drawImage(img, -Math.floor((r.x - b.x) * sx), -Math.floor((r.y - b.y) * sy));
		base.current = el;
		return el;
	}, [pinned, r.width, r.height, r.x, r.y, b.width, b.height, b.x, b.y, sharedSource]);
	function commit(mark: Mark, at = marks.length) {
		const next = [...marks];
		next[at] = mark;
		update({ history: [...history.slice(0, index + 1), next], index: index + 1 });
	}
	function commitText(value: string) {
		if (!text) return;
		const at = text.index ?? marks.length;
		if (value.trim()) {
			if (value !== text.mark.text) commit({ ...text.mark, text: value }, at);
			setSelected(at);
		}
		setText(null);
	}
	const redraw = useCallback(() => {
		const el = overlay.current;
		if (!el) return;
		if ((!marks.length && !active.current && !remoteMark.current) || (isShared && !sharedSource)) {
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
			marks.forEach((mark, at) => {
				if (at === text?.index) return;
				paint(ink, at === selected && preview ? preview : mark, image);
			});
			committed.current = saved;
		}
		ctx.drawImage(committed.current, 0, 0);
		const transient = active.current ?? remoteMark.current;
		if (transient) paint(ctx, transient, image);
	}, [isShared, marks, preview, selected, sharedSource, source, text?.index]);

	useLayoutEffect(() => {
		base.current = null;
		committed.current = null;
		redraw();
		return () => cancelAnimationFrame(frame.current);
	}, [redraw]);
	useLayoutEffect(() => {
		if (remoteMark.current === (remote ?? null)) return;
		remoteMark.current = remote ?? null;
		redraw();
	}, [remote, redraw]);
	function point(e: PointerEvent | MouseEvent) {
		const image = source();
		const outside =
			shared &&
			(e.clientX < 0 ||
				e.clientX >= shared.origin.width ||
				e.clientY < 0 ||
				e.clientY >= shared.origin.height);
		const x = shared && outside ? e.screenX - shared.origin.x : e.clientX;
		const y = shared && outside ? e.screenY - shared.origin.y : e.clientY;
		return {
			x: Math.max(0, Math.min(1, (x - r.x) / r.width)) * image.width,
			y: Math.max(0, Math.min(1, (y - r.y) / r.height)) * image.height,
		};
	}
	function hitText(e: PointerEvent | MouseEvent) {
		if (!marks.some((mark) => mark.tool === "text")) return -1;
		const p = point(e);
		const ctx = context(source());
		for (let at = marks.length - 1; at >= 0; at--) {
			const mark = marks[at];
			if (mark.tool !== "text") continue;
			const { x, y, width, height } = textBounds(ctx, mark);
			if (p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + height) return at;
		}
		return -1;
	}
	function editText(e: MouseEvent) {
		if (shared && !shared.ready) return false;
		const at = hitText(e);
		if (at < 0) return false;
		setSelected(at);
		setText({ mark: marks[at], index: at });
		return true;
	}
	function start(e: PointerEvent) {
		if (e.button !== 0 || (shared && !shared.ready)) return !!tool;
		if (text) {
			e.preventDefault();
			editor.current?.blur();
			return true;
		}
		const target = e.target as HTMLElement;
		const edge = target.dataset.textHandle;
		const at =
			edge !== undefined && selected !== null
				? selected
				: !tool || tool === "text"
					? hitText(e)
					: -1;
		if (at >= 0) {
			e.preventDefault();
			e.currentTarget.setPointerCapture(e.pointerId);
			setSelected(at);
			textDrag.current = { index: at, mark: marks[at], origin: point(e), edge };
			return true;
		}
		setSelected(null);
		if (!tool) return false;
		const scale = source().width / r.width;
		const mark = { points: [point(e)], tool, color, width: width * scale };
		if (tool === "text") {
			// Keep the pointer press from blurring the new input before typing starts.
			e.preventDefault();
			setText({ mark: { ...mark, fontSize: fontSize * scale, font, bold, italic } });
			return true;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		active.current = mark;
		redraw();
		return true;
	}
	function transformText(e: PointerEvent) {
		const drag = textDrag.current;
		if (!drag) return null;
		const { mark, origin, edge } = drag;
		const p = point(e);
		const dx = p.x - origin.x;
		const dy = p.y - origin.y;
		if (!dx && !dy) return mark;
		const image = source();
		const box = textBounds(context(image), mark);
		const xDirection = edge?.includes("w") ? -1 : edge?.includes("e") ? 1 : 0;
		const yDirection = edge?.includes("n") ? -1 : edge?.includes("s") ? 1 : 0;
		const vx = xDirection * box.width;
		const vy = yDirection * box.height;
		const initialSize = mark.fontSize ?? 20;
		const scale = image.width / r.width;
		const size =
			vx || vy
				? Math.max(10 * scale, initialSize * (1 + (dx * vx + dy * vy) / (vx * vx + vy * vy)))
				: initialSize;
		const ratio = size / initialSize;
		const x = box.x + (edge ? (xDirection < 0 ? box.width * (1 - ratio) : 0) : dx);
		const y = box.y + (edge ? (yDirection < 0 ? box.height * (1 - ratio) : 0) : dy);
		return {
			...mark,
			fontSize: size,
			points: [
				{
					x: Math.max(0, Math.min(image.width - box.width * ratio, x)),
					y: Math.max(0, Math.min(image.height - box.height * ratio, y)),
				},
			],
		};
	}
	function move(e: PointerEvent) {
		if (textDrag.current) {
			setPreview(transformText(e));
			return;
		}
		const mark = active.current;
		if (!mark) return;
		const p = point(e);
		if (["erase", "brush", "highlight"].includes(mark.tool)) mark.points.push(p);
		else mark.points[1] = p;
		cancelAnimationFrame(frame.current);
		frame.current = requestAnimationFrame(() => {
			redraw();
			shared?.preview(active.current);
		});
	}
	function finish(e: PointerEvent) {
		const drag = textDrag.current;
		if (drag) {
			const changed = transformText(e);
			textDrag.current = null;
			setPreview(null);
			if (changed && changed !== drag.mark) commit(changed, drag.index);
			return;
		}
		const mark = active.current;
		if (!mark) return;
		move(e);
		active.current = null;
		shared?.preview(null);
		commit(mark);
	}
	function exportImage(transform?: Transform, crop?: Rect) {
		if (!marks.length && !transform) return undefined;
		const image = source();
		const sx = image.width / r.width,
			sy = image.height / r.height;
		return flatten(
			image,
			marks,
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
	const selectedMark =
		selected === null || (shared && !sharedSource) ? undefined : (preview ?? marks[selected]);
	const selectedFontSize =
		selectedMark && !text
			? Math.round(((selectedMark.fontSize ?? 20) * r.width) / source().width)
			: undefined;
	const box = selectedMark && !text ? textBounds(context(source()), selectedMark) : null;
	const editing = shared && !sharedSource ? undefined : text?.mark;
	const layer = (
		<>
			<canvas ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full" />
			{box && (
				<div
					className="pointer-events-none absolute z-10 outline outline-1 outline-sky-300/80"
					style={{
						left: (box.x / source().width) * r.width,
						top: (box.y / source().height) * r.height,
						width: (box.width / source().width) * r.width,
						height: (box.height / source().height) * r.height,
					}}
				>
					<span data-text-handle="" className="pointer-events-auto absolute inset-0 cursor-move" />
					{["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((edge) => (
						<span
							key={edge}
							data-text-handle={edge}
							className="pointer-events-auto absolute size-2 rounded-sm border border-sky-600 bg-white"
							style={{
								left: edge.includes("w") ? 0 : edge.includes("e") ? "100%" : "50%",
								top: edge.includes("n") ? 0 : edge.includes("s") ? "100%" : "50%",
								transform: "translate(-50%, -50%)",
								cursor: edge + "-resize",
							}}
						/>
					))}
				</div>
			)}
			{editing && (
				<input
					ref={editor}
					autoFocus
					defaultValue={editing.text}
					aria-label="标注文字"
					className="absolute z-20 select-text rounded bg-black/50 p-0 leading-none outline outline-1 outline-white"
					style={{
						left: (editing.points[0].x / source().width) * r.width,
						top: (editing.points[0].y / source().height) * r.height,
						maxWidth: "100%",
						color: editing.color,
						fontFamily: annotationFonts[editing.font ?? "system"],
						fontWeight: editing.bold ? 700 : 400,
						fontStyle: editing.italic ? "italic" : "normal",
						fontSize: ((editing.fontSize ?? 20) / source().width) * r.width,
					}}
					onPointerDown={(e) => e.stopPropagation()}
					onDoubleClick={(e) => e.stopPropagation()}
					onBlur={(e) => commitText(e.currentTarget.value)}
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
		getBaseCanvas() {
			if (shared && !shared.ready) return null;
			return marks.length ? flattenCanvas(source(), marks) : source();
		},
		editingText: !!text,
		editText,
		cancelDrag: () => {
			textDrag.current = null;
			setPreview(null);
			if (active.current) {
				active.current = null;
				shared?.preview(null);
				redraw();
			}
		},
		selectedFontSize,
		clear: () => {
			base.current = null;
			committed.current = null;
			update({ history: [[]], index: 0, tool: null });
			setSelected(null);
			setText(null);
		},
		controls: {
			tool,
			select: (next: Tool | null) => {
				if (!next || next !== tool) setSelected(null);
				select(next);
			},
			color,
			setColor: (color: string) => update({ color }),
			width,
			setWidth: (width: number) => update({ width }),
			fontSize: selectedFontSize ?? fontSize,
			setFontSize: (size: number) => {
				if (selected !== null && selectedMark && !text) {
					const image = source();
					const next = [...marks];
					next[selected] = { ...selectedMark, fontSize: (size * image.width) / r.width };
					update({
						fontSize: size,
						history: [...history.slice(0, index + 1), next],
						index: index + 1,
					});
				} else update({ fontSize: size });
			},
			font,
			setFont: (font: AnnotationFont) => update({ font }),
			bold,
			setBold: (bold: boolean) => {
				if (text) setText({ ...text, mark: { ...text.mark, bold } });
				if (selected !== null && selectedMark?.tool === "text" && !text) {
					const next = [...marks];
					next[selected] = { ...selectedMark, bold };
					update({
						bold,
						history: [...history.slice(0, index + 1), next],
						index: index + 1,
					});
				} else update({ bold });
			},
			italic,
			setItalic: (italic: boolean) => {
				if (text) setText({ ...text, mark: { ...text.mark, italic } });
				if (selected !== null && selectedMark?.tool === "text" && !text) {
					const next = [...marks];
					next[selected] = { ...selectedMark, italic };
					update({
						italic,
						history: [...history.slice(0, index + 1), next],
						index: index + 1,
					});
				} else update({ italic });
			},
			undo: () => {
				setSelected(null);
				update({ index: Math.max(0, index - 1) });
			},
			redo: () => {
				setSelected(null);
				update({ index: Math.min(history.length - 1, index + 1) });
			},
			canUndo: index > 0,
			canRedo: index < history.length - 1,
		},
	};
}
