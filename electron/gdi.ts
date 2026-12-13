import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { BrowserWindow, Rectangle } from "electron";

const run = promisify(execFile);

export function windowHandle(win: BrowserWindow) {
	const data = win.getNativeWindowHandle();
	return String(data.length >= 8 ? data.readBigUInt64LE() : data.readUInt32LE());
}

// Style changes and activation can send synchronous messages back to Electron.
// Keep its UI thread pumping messages until the helper returns.
export async function windowCommand(
	helper: string,
	command: "overlay" | "foreground" | "restore" | "redraw",
	hwnd?: string,
) {
	try {
		const args = hwnd ? [command, hwnd] : [command];
		const { stdout, stderr } = await run(helper, args, { windowsHide: true, timeout: 1500 });
		if (stderr) console.warn(stderr);
		return stdout.trim();
	} catch (error) {
		console.warn("Snip window command failed", command, error);
		return "";
	}
}

export async function configureOverlay(helper: string, win: BrowserWindow) {
	const bounds = await windowCommand(helper, "overlay", windowHandle(win));
	if (!bounds) return;
	const [x, y, width, height] = JSON.parse(bounds);
	return { x, y, width, height } satisfies Rectangle;
}

export function decodeFrames(data: Buffer, rects: Rectangle[]) {
	let offset = 0;
	const frames = rects.map(({ width, height }) => {
		const length = width * height * 4;
		if (data.readUInt32LE(offset) !== width || data.readUInt32LE(offset + 4) !== height)
			throw Error("Invalid GDI dimensions");
		offset += 8;
		const rgba = data.subarray(offset, offset + length);
		offset += length;
		return { rgba, width, height };
	});
	if (offset !== data.length) throw Error("Invalid GDI frame length");
	return frames;
}

export async function captureFrames(helper: string | undefined, rects: Rectangle[]) {
	if (!helper) return;
	const planeSize = rects.reduce((n, r) => n + r.width * r.height * 4, 0);
	const display = Buffer.allocUnsafe(planeSize + 8 * rects.length);
	const editing = Buffer.allocUnsafe(planeSize);
	const child = spawn(
		helper,
		rects.flatMap((r) => [r.x, r.y, r.width, r.height].map(String)),
		{ windowsHide: true, timeout: 5000 },
	);
	let offset = 0;
	let painted: () => void;
	const ready = new Promise<void>((resolve) => {
		painted = resolve;
	});
	const complete = new Promise<boolean>((resolve) => {
		child.stdout.on("data", (chunk: Buffer) => {
			let start = 0;
			if (offset < display.length) {
				start = chunk.copy(display, offset);
				offset += start;
				if (offset === display.length) painted();
			}
			if (start < chunk.length) {
				chunk.copy(editing, offset - display.length, start);
				offset += chunk.length - start;
			}
		});
		child.once("error", () => resolve(false));
		child.once("close", (code) =>
			resolve(code === 0 && offset === display.length + editing.length),
		);
	});
	if ((await Promise.race([ready, complete])) === false) throw Error("GDI capture failed");
	let cursor = 0;
	return decodeFrames(display, rects).map((frame) => {
		const bitmap = editing.subarray(cursor, cursor + frame.rgba.length);
		cursor += frame.rgba.length;
		return { ...frame, bitmap, complete };
	});
}
