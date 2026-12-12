import type { Rectangle } from "electron";

export function intersectRegion(region: Rectangle, bounds: Rectangle): Rectangle | null {
	const x = Math.max(region.x, bounds.x);
	const y = Math.max(region.y, bounds.y);
	const width = Math.min(region.x + region.width, bounds.x + bounds.width) - x;
	const height = Math.min(region.y + region.height, bounds.y + bounds.height) - y;
	return width > 0 && height > 0 ? { x, y, width, height } : null;
}
