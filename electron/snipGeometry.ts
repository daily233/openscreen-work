import type { Point, Rectangle as Rect } from "electron";
import { intersectRegion } from "./regionIntersection";

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function rectFrom(a: Point, b: Point): Rect {
	return {
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		width: Math.abs(a.x - b.x),
		height: Math.abs(a.y - b.y),
	};
}

export function adjust(r: Rect, b: Rect, edge: string, dx: number, dy: number) {
	const right = r.x + r.width,
		bottom = r.y + r.height;
	if (edge === "move")
		return {
			...r,
			x: clamp(r.x + dx, b.x, b.x + b.width - r.width),
			y: clamp(r.y + dy, b.y, b.y + b.height - r.height),
		};
	const x = edge.includes("w") ? clamp(r.x + dx, b.x, right - Math.min(8, r.width)) : r.x;
	const y = edge.includes("n") ? clamp(r.y + dy, b.y, bottom - Math.min(8, r.height)) : r.y;
	return {
		x,
		y,
		width: edge.includes("e")
			? clamp(right + dx - x, Math.min(8, r.width), b.x + b.width - x)
			: right - x,
		height: edge.includes("s")
			? clamp(bottom + dy - y, Math.min(8, r.height), b.y + b.height - y)
			: bottom - y,
	};
}

export function desktopBounds(displays: Rect[]): Rect {
	const x = Math.min(...displays.map((r) => r.x));
	const y = Math.min(...displays.map((r) => r.y));
	return {
		x,
		y,
		width: Math.max(...displays.map((r) => r.x + r.width)) - x,
		height: Math.max(...displays.map((r) => r.y + r.height)) - y,
	};
}

export function toolbarDisplay(rect: Rect, displays: Rect[]) {
	const corner = { x: rect.x + rect.width - 1, y: rect.y + rect.height - 1, width: 1, height: 1 };
	let best = -1;
	let area = 0;
	for (const [index, display] of displays.entries()) {
		const part = intersectRegion(rect, display);
		if (!part) continue;
		if (intersectRegion(corner, display)) return index;
		if (part.width * part.height > area) {
			best = index;
			area = part.width * part.height;
		}
	}
	return best;
}

export function localRect(rect: Rect, display: Rect): Rect {
	return { ...rect, x: rect.x - display.x, y: rect.y - display.y };
}
