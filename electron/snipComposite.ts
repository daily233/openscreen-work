import { type NativeImage, nativeImage, type Rectangle } from "electron";
import { intersectRegion } from "./regionIntersection";

export type Shot = { image: NativeImage; rect: Rectangle };

// Round shared edges once in each coordinate space so adjacent tiles meet at mixed DPI.
function pixels(rect: Rectangle, origin: Rectangle, sx: number, sy: number) {
	const x = Math.round((rect.x - origin.x) * sx);
	const y = Math.round((rect.y - origin.y) * sy);
	return {
		x,
		y,
		width: Math.round((rect.x + rect.width - origin.x) * sx) - x,
		height: Math.round((rect.y + rect.height - origin.y) * sy) - y,
	};
}

export function composeSnip(region: Rectangle, shots: Shot[], targetScale?: number) {
	const tiles = shots.flatMap(({ image, rect }) => {
		const part = intersectRegion(region, rect);
		if (!part) return [];
		const size = image.getSize();
		const sx = size.width / rect.width;
		const sy = size.height / rect.height;
		return [{ image, part, crop: pixels(part, rect, sx, sy), sx, sy }];
	});
	if (!tiles.length) throw Error("所选区域不在屏幕内");
	const [first] = tiles;
	const scale = targetScale ?? Math.max(...tiles.map(({ sx, sy }) => Math.max(sx, sy)));
	const { width, height } = pixels(region, region, scale, scale);
	if (
		tiles.length === 1 &&
		first.part.width === region.width &&
		first.part.height === region.height &&
		(targetScale === undefined || (first.crop.width === width && first.crop.height === height))
	)
		return first.image.crop(first.crop);

	if (width > 32767 || height > 32767 || width * height > 100_000_000) throw Error("截图区域太大");
	const bitmap = Buffer.alloc(width * height * 4);
	for (const { part, image, crop } of tiles) {
		const dest = pixels(part, region, scale, scale);
		if (!dest.width || !dest.height || !crop.width || !crop.height) continue;
		const tile = image.crop(crop);
		const resized =
			crop.width === dest.width && crop.height === dest.height
				? tile
				: tile.resize({ width: dest.width, height: dest.height, quality: "good" });
		const data = resized.toBitmap();
		for (let row = 0; row < dest.height; row++) {
			const start = row * dest.width * 4;
			data.copy(bitmap, ((dest.y + row) * width + dest.x) * 4, start, start + dest.width * 4);
		}
	}
	return nativeImage.createFromBitmap(bitmap, { width, height });
}

export interface PixelPatch {
	width: number;
	height: number;
	center: { r: number; g: number; b: number };
	pixels: Uint8Array;
}

// Crop before reading bytes. Pad outside this monitor without shifting the reticle.
export function samplePixelPatch(
	shots: Shot[],
	desktopX: number,
	desktopY: number,
	radius = 5,
): PixelPatch | undefined {
	const shot = shots.find(
		({ rect }) =>
			desktopX >= rect.x &&
			desktopY >= rect.y &&
			desktopX < rect.x + rect.width &&
			desktopY < rect.y + rect.height,
	);
	if (!shot) return;
	const { image, rect } = shot;
	const size = image.getSize();
	const left = Math.floor(((desktopX - rect.x) * size.width) / rect.width) - radius;
	const top = Math.floor(((desktopY - rect.y) * size.height) / rect.height) - radius;
	const width = 2 * radius + 1;
	const pixels = new Uint8Array(width * width * 4);
	const x = Math.max(0, left),
		y = Math.max(0, top);
	const crop = {
		x,
		y,
		width: Math.min(size.width, left + width) - x,
		height: Math.min(size.height, top + width) - y,
	};
	const bytes = image.crop(crop).toBitmap();
	for (let row = 0; row < crop.height; row++) {
		for (let col = 0; col < crop.width; col++) {
			const i = (row * crop.width + col) * 4;
			const j = ((row + y - top) * width + col + x - left) * 4;
			pixels[j] = bytes[i + 2];
			pixels[j + 1] = bytes[i + 1];
			pixels[j + 2] = bytes[i];
			pixels[j + 3] = bytes[i + 3];
		}
	}
	const mid = (width * width - 1) * 2;
	return {
		width,
		height: width,
		pixels,
		center: { r: pixels[mid], g: pixels[mid + 1], b: pixels[mid + 2] },
	};
}
