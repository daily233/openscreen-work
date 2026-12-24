import { type AnnotationFont, annotationFonts } from "../../../electron/snipCore";
import type { Rect } from "./SnipSelection";

export const fontChoices: readonly [AnnotationFont, string][] = [
	["yahei", "Microsoft YaHei"],
	["simhei", "SimHei"],
	["simsun", "SimSun"],
	["kaiti", "KaiTi"],
	["fangsong", "FangSong"],
	["dengxian", "DengXian"],
	["youyuan", "YouYuan"],
	["lisu", "LiSu"],
	["segoe", "Segoe UI"],
	["arial", "Arial"],
	["georgia", "Georgia"],
	["mono", "Consolas"],
	["impact", "Impact"],
	["comic", "Comic Sans MS"],
];

export type Tool =
	| "brush"
	| "rectangle"
	| "ellipse"
	| "arrow"
	| "line"
	| "highlight"
	| "mosaic"
	| "blur"
	| "text"
	| "erase";
export type Point = { x: number; y: number };
export type Mark = {
	tool: Tool;
	points: Point[];
	color: string;
	width: number;
	text?: string;
	fontSize?: number;
	font?: AnnotationFont;
	bold?: boolean;
	italic?: boolean;
};
export type Transform = "flipX" | "flipY" | "rotate" | "crop";
export function canvas(w: number, h: number) {
	const el = document.createElement("canvas");
	el.width = Math.max(1, Math.round(w));
	el.height = Math.max(1, Math.round(h));
	return el;
}
export function context(el: HTMLCanvasElement) {
	const ctx = el.getContext("2d");
	if (!ctx) throw Error("无法创建画布");
	return ctx;
}
function textFont(mark: Mark) {
	const style = mark.italic ? "italic " : "";
	const family = annotationFonts[mark.font ?? "system"];
	return `${style}${mark.bold ? 700 : 400} ${mark.fontSize ?? 20}px ${family}`;
}

export function textBounds(ctx: CanvasRenderingContext2D, mark: Mark): Rect {
	ctx.save();
	ctx.font = textFont(mark);
	const width = ctx.measureText(mark.text ?? "").width;
	ctx.restore();
	return { ...mark.points[0], width: Math.max(1, width), height: (mark.fontSize ?? 20) * 1.2 };
}

export function paint(ctx: CanvasRenderingContext2D, mark: Mark, base: HTMLCanvasElement) {
	const { tool, points, width, color } = mark;
	const a = points[0],
		b = points[points.length - 1];
	const dx = b.x - a.x,
		dy = b.y - a.y;
	ctx.save();
	ctx.lineWidth = width;
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	ctx.beginPath();
	switch (tool) {
		case "text":
			ctx.font = textFont(mark);
			ctx.textBaseline = "top";
			ctx.fillText(mark.text ?? "", a.x, a.y);
			break;
		case "rectangle":
			ctx.strokeRect(a.x, a.y, dx, dy);
			break;
		case "ellipse":
			ctx.ellipse(
				(a.x + b.x) / 2,
				(a.y + b.y) / 2,
				Math.abs(dx) / 2,
				Math.abs(dy) / 2,
				0,
				0,
				Math.PI * 2,
			);
			ctx.stroke();
			break;
		case "line":
		case "arrow":
			ctx.moveTo(a.x, a.y);
			ctx.lineTo(b.x, b.y);
			if (tool === "arrow") {
				const direction = Math.atan2(dy, dx);
				const length = Math.min(Math.hypot(dx, dy), width * 5);
				for (const angle of [direction - 0.5, direction + 0.5]) {
					ctx.moveTo(b.x, b.y);
					ctx.lineTo(b.x - length * Math.cos(angle), b.y - length * Math.sin(angle));
				}
			}
			ctx.stroke();
			break;
		case "mosaic":
		case "blur": {
			const x = Math.min(a.x, b.x),
				y = Math.min(a.y, b.y),
				w = Math.abs(dx),
				h = Math.abs(dy);
			if (!w || !h) break;
			ctx.rect(x, y, w, h);
			ctx.clip();
			if (tool === "mosaic") {
				const small = canvas(w / (width * 2), h / (width * 2));
				context(small).drawImage(base, x, y, w, h, 0, 0, small.width, small.height);
				ctx.imageSmoothingEnabled = false;
				ctx.drawImage(small, x, y, w, h);
			} else {
				ctx.filter = "blur(" + width * 2 + "px)";
				ctx.drawImage(base, 0, 0);
			}
			break;
		}
		default:
			if (tool === "erase") {
				ctx.globalCompositeOperation = "destination-out";
				ctx.lineWidth = width * 5;
			}
			if (tool === "highlight") {
				ctx.globalAlpha = 0.38;
				ctx.lineWidth = width * 5;
			}
			ctx.moveTo(a.x, a.y);
			for (const point of points) ctx.lineTo(point.x, point.y);
			ctx.stroke();
	}
	ctx.restore();
}
export function flattenCanvas(
	base: HTMLCanvasElement,
	marks: Mark[],
	transform?: Transform,
	crop?: Rect,
) {
	const { width: w, height: h } = base;
	const layer = canvas(w, h);
	const ink = context(layer);
	for (const mark of marks) paint(ink, mark, base);
	const result =
		transform === "rotate" ? canvas(h, w) : canvas(crop?.width ?? w, crop?.height ?? h);
	const ctx = context(result);
	if (crop) ctx.translate(-crop.x, -crop.y);
	if (transform === "rotate") {
		ctx.translate(h, 0);
		ctx.rotate(Math.PI / 2);
	}
	if (transform === "flipX") {
		ctx.translate(w, 0);
		ctx.scale(-1, 1);
	}
	if (transform === "flipY") {
		ctx.translate(0, h);
		ctx.scale(1, -1);
	}
	ctx.drawImage(base, 0, 0);
	ctx.drawImage(layer, 0, 0);
	return result;
}

export function flatten(...args: Parameters<typeof flattenCanvas>) {
	return flattenCanvas(...args).toDataURL("image/png");
}
