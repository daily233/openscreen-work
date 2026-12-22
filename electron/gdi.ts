import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { BrowserWindow, Rectangle } from "electron";

const run = promisify(execFile);

export function snipGdiHelperPath(packaged: boolean): string | undefined {
	if (process.platform !== "win32") return undefined;
	const root = packaged ? process.resourcesPath : process.env.APP_ROOT || process.cwd();
	return root ? path.join(root, "snip-gdi.exe") : undefined;
}

export function windowHandle(win: BrowserWindow) {
	const data = win.getNativeWindowHandle();
	return String(data.length >= 8 ? data.readBigUInt64LE() : data.readUInt32LE());
}

// Style changes and activation can send synchronous messages back to Electron.
// Keep its UI thread pumping messages until the helper returns.
export async function windowCommand(
	helper: string,
	command: "overlay" | "foreground" | "restore" | "redraw" | "notransition" | "refresh-icons",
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
		const bitmap = data.subarray(offset, offset + length);
		offset += length;
		return { bitmap, width, height };
	});
	if (offset !== data.length) throw Error("Invalid GDI frame length");
	return frames;
}

export function captureFrames(helper: string, rects: Rectangle[]) {
	const size = rects.reduce((n, r) => n + 8 + r.width * r.height * 4, 0);
	const data = Buffer.allocUnsafe(size);
	const header = Buffer.alloc(6);
	const args = rects.flatMap((r) => [r.x, r.y, r.width, r.height].map(String));
	const child = spawn(helper, ["freeze", ...args], { windowsHide: true });
	let offset = 0;
	let closed = false;
	let signal!: (ok: boolean) => void;
	const ready = new Promise<boolean>((resolve) => {
		signal = resolve;
	});
	let complete!: (ok: boolean) => void;
	const received = new Promise<boolean>((resolve) => {
		complete = resolve;
	});
	const timer = setTimeout(fail, 5000);
	function close() {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		signal(false);
		complete(false);
		child.stdin.end("CLOSE\n");
	}
	function fail() {
		close();
		child.kill();
	}
	child.stderr.resume();
	child.stdin.on("error", () => child.kill());
	child.stdout.on("error", fail);
	child.once("error", close);
	child.once("close", close);
	child.stdout.on("data", (chunk: Buffer) => {
		if (closed) return;
		let start = 0;
		if (offset < header.length) {
			start = chunk.copy(header, offset);
			offset += start;
			if (offset < header.length) return;
			if (header.toString() !== "READY\n") return fail();
			signal(true);
		}
		const cursor = offset - header.length;
		if (chunk.length - start > size - cursor) return fail();
		offset += chunk.copy(data, cursor, start);
		if (offset === size + header.length) {
			clearTimeout(timer);
			complete(true);
		}
	});
	const frames = received.then((ok) => (ok ? decodeFrames(data, rects) : undefined));
	return { ready, frames, close };
}
