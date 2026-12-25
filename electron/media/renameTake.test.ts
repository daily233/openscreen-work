import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, it } from "vitest";
import { renameRecordingTakeFiles, sanitizeTakeBaseName } from "./renameTake";

let dir: string;
const file = (name: string) => path.join(dir, name);
const rename = (newBaseName: string, webcamVideoPath?: string) =>
	renameRecordingTakeFiles({ videoPath: file("old.mp4"), newBaseName, webcamVideoPath });

beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "rename-take-"));
	await fs.writeFile(file("old.mp4"), "screen");
});

afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

it("moves the screen, both audio formats, discovered webcam, cursor data and session", async () => {
	const suffixes = [".mp3", ".wav", "-webcam.mp4", ".mp4.cursor.json", ".cursor.json"];
	for (const suffix of suffixes) await fs.writeFile(file("old" + suffix), suffix);
	await fs.writeFile(
		file("old.session.json"),
		JSON.stringify({
			screenVideoPath: file("old.mp4"),
			webcamVideoPath: file("old-webcam.mp4"),
			webcamOffsetMs: 123,
		}),
	);
	const result = await rename(" new.MP4 ");
	assert.equal(result.success, true);
	assert.equal(result.videoPath, file("new.mp4"));
	assert.equal(result.webcamVideoPath, file("new-webcam.mp4"));
	assert.equal(result.audioPath, file("new.wav"));
	assert.equal(await fs.readFile(file("new.mp4"), "utf8"), "screen");
	for (const suffix of suffixes)
		assert.equal(await fs.readFile(file("new" + suffix), "utf8"), suffix);
	assert.deepEqual(JSON.parse(await fs.readFile(file("new.session.json"), "utf8")), {
		screenVideoPath: result.videoPath,
		webcamVideoPath: result.webcamVideoPath,
		webcamOffsetMs: 123,
	});
	assert.ok((await fs.readdir(dir)).every((name) => name.startsWith("new")));
});

it("keeps an explicit webcam in its directory and normalizes a video-suffixed manifest", async () => {
	await fs.mkdir(file("camera"));
	await fs.writeFile(file("camera/cam.webm"), "cam");
	await fs.writeFile(file("old.mp4.session.json"), "{}");
	const result = await rename("new.mp3", file("camera/cam.webm"));
	assert.equal(result.webcamVideoPath, file("camera/new-webcam.webm"));
	assert.deepEqual(JSON.parse(await fs.readFile(file("new.session.json"), "utf8")), {
		screenVideoPath: file("new.mp4"),
		webcamVideoPath: result.webcamVideoPath,
	});
});

it("strips a single media extension and trailing dots and spaces", () => {
	for (const suffix of [".mp4", ".MP3", ".Mov", ".webm", ".wav", ".MKV"]) {
		assert.equal(sanitizeTakeBaseName("  demo.v2 " + suffix + " ... ", ".mkv"), "demo.v2");
	}
});

it("rejects invalid names without moving the video", async () => {
	for (const name of [
		"",
		"  ",
		".",
		"..",
		".mp4",
		"../evil",
		"a:b",
		"foo/bar",
		"a\\b",
		"x?",
		"a\x00b",
		"x\x1f",
	]) {
		assert.deepEqual(await rename(name), { success: false, message: "请输入有效的文件名" });
	}
	assert.deepEqual(await fs.readdir(dir), ["old.mp4"]);
});

for (const suffix of [".mp4", ".mp3", ".wav", "-webcam.mp4", ".mp4.cursor.json", ".session.json"]) {
	it("preserves both files on a collision with new" + suffix, async () => {
		await fs.writeFile(file("old" + suffix), "original");
		await fs.writeFile(file("new" + suffix), "existing");
		const result = await rename("new");
		assert.equal(result.success, false);
		assert.equal(
			result.message,
			[".mp3", ".wav"].includes(suffix) ? "已存在同名音频文件" : "已存在同名文件",
		);
		assert.equal(await fs.readFile(file("old" + suffix), "utf8"), "original");
		assert.equal(await fs.readFile(file("new" + suffix), "utf8"), "existing");
		await fs.access(file("old.mp4"));
	});
}

it("rolls earlier moves back if a later rename fails", async () => {
	await fs.writeFile(file("old.mp3"), "audio");
	await fs.writeFile(file("old.wav"), "wav");
	const move = fs.rename;
	try {
		fs.rename = async (from, to) => {
			if (from === file("old.wav")) throw new Error("locked");
			await move(from, to);
		};
		assert.deepEqual(await rename("new"), { success: false, message: "locked" });
	} finally {
		fs.rename = move;
	}
	assert.deepEqual((await fs.readdir(dir)).sort(), ["old.mp3", "old.mp4", "old.wav"]);
	assert.equal(await fs.readFile(file("old.mp3"), "utf8"), "audio");
});

it("renames a take when only the letter case changes", async () => {
	await fs.writeFile(file("old.mp3"), "audio");
	const result = await rename("Old");
	assert.equal(result.success, true);
	assert.deepEqual((await fs.readdir(dir)).sort(), ["Old.mp3", "Old.mp4"]);
});

it("leaves an unchanged take alone", async () => {
	assert.deepEqual(await rename("old"), {
		success: true,
		videoPath: file("old.mp4"),
		webcamVideoPath: undefined,
	});
	assert.equal(await fs.readFile(file("old.mp4"), "utf8"), "screen");
});
