import type { NativeImage, Rectangle } from "electron";
import { expect, it, vi } from "vitest";
import { composeSnip, samplePixelPatch } from "./snipComposite";

type Raster = {
	getSize: () => { width: number; height: number };
	toBitmap: () => Buffer;
	crop: (bounds: Rectangle) => Raster;
	resize: (size: { width: number; height: number }) => Raster;
};
function raster(width: number, height: number, color: number): Raster {
	return {
		getSize: () => ({ width, height }),
		toBitmap: () =>
			Buffer.from(Array.from({ length: width * height }, () => [color, 0, 0, 255]).flat()),
		crop: vi.fn((bounds: Rectangle): Raster => raster(bounds.width, bounds.height, color)),
		resize: vi.fn(
			(size: { width: number; height: number }): Raster => raster(size.width, size.height, color),
		),
	};
}

vi.mock("electron", () => ({
	nativeImage: {
		createFromBitmap: (bitmap: Buffer, size: { width: number; height: number }) => ({
			getSize: () => size,
			toBitmap: () => bitmap,
		}),
	},
}));

function display(rect: Rectangle, image: Raster) {
	return { rect, image: image as unknown as NativeImage };
}

it("composites 100% and 150% source pixels with exact shared edges and transparent gaps", () => {
	const left = raster(4, 4, 10);
	const right = raster(6, 6, 20);
	const result = composeSnip({ x: -3, y: 0, width: 5, height: 3 }, [
		display({ x: -4, y: 0, width: 4, height: 4 }, left),
		display({ x: 0, y: 1, width: 4, height: 4 }, right),
	]);
	expect(left.crop).toHaveBeenCalledWith({ x: 1, y: 0, width: 3, height: 3 });
	expect(right.crop).toHaveBeenCalledWith({ x: 0, y: 0, width: 3, height: 3 });
	expect(result.getSize()).toEqual({ width: 8, height: 5 });
	const pixels = result.toBitmap();
	const row = (y: number) => Array.from({ length: 8 }, (_, x) => pixels[(y * 8 + x) * 4]);
	expect(row(0)).toEqual([10, 10, 10, 10, 10, 0, 0, 0]);
	expect(row(1)).toEqual(row(0));
	expect(row(2)).toEqual([10, 10, 10, 10, 10, 20, 20, 20]);
	expect(row(4)).toEqual(row(2));
	expect(pixels[7 * 4 + 3]).toBe(0);
});

it("keeps a single 150% crop at native resolution and rounds both of its edges", () => {
	const image = raster(6, 6, 20);
	const result = composeSnip({ x: 1, y: 1, width: 2, height: 1 }, [
		display({ x: 0, y: 0, width: 4, height: 4 }, image),
	]);
	expect(image.crop).toHaveBeenCalledWith({ x: 2, y: 2, width: 3, height: 1 });
	expect(result.getSize()).toEqual({ width: 3, height: 1 });
});

it("reads only 11 physical pixels per side at 150% DPI with negative desktop origins", () => {
	const image = raster(150, 150, 4);
	image.crop = vi.fn((rect: Rectangle) => ({
		...raster(rect.width, rect.height, 0),
		toBitmap: () => Buffer.from(Array.from({ length: 121 }, (_, i) => [i, 22, 33, 255]).flat()),
	}));
	const patch = samplePixelPatch(
		[display({ x: -100, y: -10, width: 100, height: 100 }, image)],
		-80,
		20,
	);
	expect(image.crop).toHaveBeenCalledWith({ x: 25, y: 40, width: 11, height: 11 });
	expect(patch?.pixels.byteLength).toBe(484);
	expect(patch?.center).toEqual({ r: 33, g: 22, b: 60 });
	expect(Array.from(patch?.pixels.slice(-4) ?? [])).toEqual([33, 22, 120, 255]);
});
it("pads clipped edges without moving the center and skips desktop gaps", () => {
	const shots = [display({ x: 0, y: 0, width: 2, height: 2 }, raster(2, 2, 99))];
	const patch = samplePixelPatch(shots, 0, 0, 1);
	expect(patch?.pixels[3]).toBe(0);
	expect(patch?.center.b).toBe(99);
	expect(samplePixelPatch(shots, 1, 1, 1)?.pixels[35]).toBe(0);
	expect(samplePixelPatch(shots, 2, 0)).toBeUndefined();
});
