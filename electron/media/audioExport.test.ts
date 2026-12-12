import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	AUDIO_EXPORT_FORMATS,
	audioExportArgs,
	audioExportExtension,
	audioSiblingPath,
	transcodeAndDiscardIntermediate,
	wavSiblingPath,
} from "./audioExport";

describe("audio export arguments", () => {
	it("always drops the picture stream", () => {
		for (const format of AUDIO_EXPORT_FORMATS) {
			expect(audioExportArgs(format, `out.${format}`)).toContain("-vn");
		}
	});

	it("uses the encoder the bundled LGPL ffmpeg actually has", () => {
		// Same rule as extensionClip.test.ts: the shipped ffmpeg is the LGPL shared build, so
		// an encoder it does not carry would fail at export time, not at build time.
		expect(audioExportArgs("mp3", "out.mp3")).toContain("libmp3lame");
		expect(audioExportArgs("m4a", "out.m4a")).toContain("aac");
		expect(audioExportArgs("flac", "out.flac")).toContain("flac");
		expect(audioExportArgs("wav", "out.wav")).toContain("pcm_s16le");
	});

	it("puts the output path last, once", () => {
		const args = audioExportArgs("mp3", "C:/tmp/out.mp3");
		expect(args.filter((arg) => arg === "C:/tmp/out.mp3")).toHaveLength(1);
		expect(args[args.length - 1]).toBe("C:/tmp/out.mp3");
	});

	it("names the file after the format", () => {
		for (const format of AUDIO_EXPORT_FORMATS) {
			expect(audioExportExtension(format)).toBe(format);
		}
	});
});

describe("wavSiblingPath", () => {
	it("puts the WAV beside the take, same stem", () => {
		expect(wavSiblingPath("D:\\录屏\\openscreen-2026-11-27.webm")).toBe(
			"D:\\录屏\\openscreen-2026-11-27.wav",
		);
	});

	it("does the same for the MP3 the recorder can also write", () => {
		expect(audioSiblingPath("D:\\录屏\\take.mp4", "mp3")).toBe("D:\\录屏\\take.mp3");
	});

	it("keeps the rest of the name when the stem already has dots", () => {
		expect(wavSiblingPath("/tmp/take.2026.11.27.mp4")).toBe("/tmp/take.2026.11.27.wav");
	});

	it("does not mistake a directory with a dot for an extension", () => {
		expect(wavSiblingPath("/tmp/os.takes/take")).toBe("/tmp/os.takes/take.wav");
	});
});

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

it("kills ffmpeg on cancellation and removes uniquely named temporary files", async () => {
	const dir = mkdtempSync(path.join(tmpdir(), "audio-export-"));
	const output = path.join(dir, "out.wav");
	const controller = new AbortController();
	const outputs: string[] = [];
	const kill = vi.fn<(signal: string) => void>();
	vi.mocked(spawn).mockImplementation((_exe, args) => {
		const temp = args?.at(-1);
		if (typeof temp !== "string") throw new Error("Missing ffmpeg output path");
		outputs.push(temp);
		writeFileSync(temp, "partial output");
		const child = new EventEmitter();
		return Object.assign(child, {
			kill: (signal: string) => {
				kill(signal);
				child.emit("close", null);
			},
		}) as ReturnType<typeof spawn>;
	});
	try {
		const jobs = ["first.mp4", "second.mp4"].map((name) => {
			const input = path.join(dir, name);
			writeFileSync(input, "intermediate");
			return transcodeAndDiscardIntermediate({
				input,
				output,
				format: "wav",
				ffmpeg: "ffmpeg",
				signal: controller.signal,
			});
		});
		controller.abort();
		const results = await Promise.allSettled(jobs);
		expect(results).toEqual([
			{ status: "rejected", reason: new Error("Audio export cancelled.") },
			{ status: "rejected", reason: new Error("Audio export cancelled.") },
		]);
		expect(new Set(outputs).size).toBe(2);
		expect(kill.mock.calls).toEqual([["SIGKILL"], ["SIGKILL"]]);
		expect(readdirSync(dir)).toEqual([]);
	} finally {
		vi.mocked(spawn).mockReset();
		rmSync(dir, { recursive: true, force: true });
	}
});
