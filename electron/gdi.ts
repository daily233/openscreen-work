import { spawn } from "node:child_process";
import type { Rectangle } from "electron";

export function decodeFrames(data: Buffer, rects: Rectangle[]) {
	let offset = 0;
	const frames = rects.map(({ width, height }) => {
		const length = width * height * 4;
		if (data.readUInt32LE(offset) !== width || data.readUInt32LE(offset + 4) !== height)
			throw Error("Invalid GDI dimensions");
		offset += 8;
		const rgba = data.subarray(offset, offset + length);
		offset += length;
		const bitmap = data.subarray(offset, offset + length);
		offset += length;
		return { rgba, bitmap, width, height };
	});
	if (offset !== data.length) throw Error("Invalid GDI frame length");
	return frames;
}

export async function captureFrames(helper: string | undefined, rects: Rectangle[]) {
	if (!helper) return;
	const data = Buffer.allocUnsafe(rects.reduce((n, r) => n + 8 + r.width * r.height * 8, 0));
	const child = spawn(
		helper,
		rects.flatMap((r) => [r.x, r.y, r.width, r.height].map(String)),
		{ windowsHide: true, timeout: 5000 },
	);
	let offset = 0;
	await new Promise<void>((resolve, reject) => {
		child.stdout.on("data", (chunk: Buffer) => {
			chunk.copy(data, offset);
			offset += chunk.length;
		});
		child.once("error", reject);
		child.once("close", (code) =>
			code === 0 && offset === data.length ? resolve() : reject(Error("GDI capture failed")),
		);
	});
	return decodeFrames(data, rects);
}
