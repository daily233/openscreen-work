import fs from "node:fs/promises";
import path from "node:path";
import { hideRecordingSidecars } from "./sidecarVisibility";

export function sanitizeTakeBaseName(input: string, videoExt: string): string {
	if (
		typeof input !== "string" ||
		/[<>:"/\\|?*]/.test(input) ||
		Array.from(input).some((c) => c.charCodeAt(0) < 32)
	)
		return "";
	let name = input.trim().replace(/[. ]+$/, "");
	const suffix = name.slice(name.lastIndexOf(".")).toLowerCase();
	if (
		suffix.startsWith(".") &&
		[videoExt.toLowerCase(), ".mp4", ".webm", ".mov", ".mp3", ".wav"].includes(suffix)
	) {
		name = name.slice(0, -suffix.length);
	}
	return name.replace(/[. ]+$/, "");
}

async function statIfPresent(file: string) {
	try {
		return await fs.lstat(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return undefined;
	}
}

// Opening with "w" can fail for hidden files on Windows.
async function replaceContents(file: string, data: Buffer) {
	const handle = await fs.open(file, "r+");
	try {
		await handle.writeFile(data);
		await handle.truncate(data.length);
	} finally {
		await handle.close();
	}
}

type TakeResult = {
	success: boolean;
	videoPath?: string;
	webcamVideoPath?: string;
	audioPath?: string;
	message?: string;
};

export async function renameRecordingTakeFiles({
	videoPath,
	newBaseName,
	webcamVideoPath,
}: {
	videoPath: string;
	newBaseName: string;
	webcamVideoPath?: string;
}): Promise<TakeResult> {
	const dir = path.dirname(videoPath);
	const { name: oldBase, ext: videoExt } = path.parse(videoPath);
	const newBase = sanitizeTakeBaseName(newBaseName, videoExt);
	if (!newBase) return { success: false, message: "请输入有效的文件名" };
	if (oldBase === newBase) return { success: true, videoPath, webcamVideoPath };

	const oldStem = path.join(dir, oldBase);
	const newStem = path.join(dir, newBase);
	const newVideoPath = newStem + videoExt;
	const moves: { from: string; to: string }[] = [];
	const undo: (() => Promise<void>)[] = [];
	async function plan(from: string, to: string, collision = "已存在同名文件") {
		const source = await statIfPresent(from);
		if (!source) return false;
		if (!source.isFile()) throw new Error("Invalid recording file");
		const target = await statIfPresent(to);
		const caseOnly = process.platform === "win32" && from.toLowerCase() === to.toLowerCase();
		if (target && !(caseOnly && source.ino === target.ino && source.dev === target.dev))
			throw new Error(collision);
		if (from !== to) moves.push({ from, to });
		return true;
	}

	try {
		if (!(await plan(videoPath, newVideoPath))) throw new Error("Recording file is missing");
		let audioPath: string | undefined;
		for (const ext of [".mp3", ".wav"]) {
			if (await plan(oldStem + ext, newStem + ext, "已存在同名音频文件")) audioPath = newStem + ext;
		}

		let newWebcamVideoPath: string | undefined;
		if (!webcamVideoPath) {
			const webcam = (await fs.readdir(dir)).find(
				(file) =>
					path.parse(file).name === oldBase + "-webcam" &&
					/\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(file),
			);
			if (webcam) webcamVideoPath = path.join(dir, webcam);
		}
		if (webcamVideoPath) {
			const target = path.join(
				path.dirname(webcamVideoPath),
				newBase + "-webcam" + path.extname(webcamVideoPath),
			);
			if (await plan(webcamVideoPath, target)) newWebcamVideoPath = target;
		}

		await plan(videoPath + ".cursor.json", newVideoPath + ".cursor.json");
		await plan(oldStem + ".cursor.json", newStem + ".cursor.json");
		const manifests: { file: string; original: Buffer; updated: Buffer }[] = [];
		for (const stem of [oldStem, videoPath]) {
			const from = stem + ".session.json";
			// Preserve both variants if a take has two distinct manifests.
			const to = (manifests.length ? newVideoPath : newStem) + ".session.json";
			if (!(await plan(from, to))) continue;
			const original = await fs.readFile(from);
			let updated = original;
			try {
				const session = JSON.parse(original.toString("utf8"));
				if (session && typeof session === "object" && !Array.isArray(session)) {
					session.screenVideoPath = newVideoPath;
					if (newWebcamVideoPath) session.webcamVideoPath = newWebcamVideoPath;
					updated = Buffer.from(JSON.stringify(session, null, 2));
				}
			} catch (error) {
				if (!(error instanceof SyntaxError)) throw error;
			}
			manifests.push({ file: to, original, updated });
		}

		for (const { from, to } of moves) {
			await fs.rename(from, to);
			undo.push(() => fs.rename(to, from));
		}
		for (const { file, original, updated } of manifests) {
			if (updated === original) continue;
			undo.push(() => replaceContents(file, original));
			await replaceContents(file, updated);
		}
		hideRecordingSidecars(newVideoPath);
		return {
			success: true,
			videoPath: newVideoPath,
			webcamVideoPath: newWebcamVideoPath,
			audioPath,
		};
	} catch (error) {
		const failures: string[] = [];
		for (const restore of undo.reverse()) {
			try {
				await restore();
			} catch (failure) {
				failures.push(String(failure));
			}
		}
		const message = error instanceof Error ? error.message : String(error);
		return { success: false, message: [message, ...failures].join("\n") };
	}
}
