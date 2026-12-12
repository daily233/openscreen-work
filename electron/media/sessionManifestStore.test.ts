import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	deleteSessionManifest,
	migrateSessionManifests,
	readSessionManifest,
	sessionManifestPath,
	sessionStreamPath,
	writeSessionManifest,
} from "./sessionManifestStore";

const onWindows = process.platform === "win32";

let dir: string;
let video: string;

async function writeVideo(name = "take.mp4"): Promise<string> {
	const target = path.join(dir, name);
	await fs.writeFile(target, "video bytes", "utf-8");
	return target;
}

beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "session-manifest-"));
	video = await writeVideo();
});

afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

describe("sessionManifestStore", () => {
	it("names the legacy sibling after the video stem", () => {
		expect(path.basename(sessionManifestPath(video))).toBe("take.session.json");
	});

	it("puts the stream behind the video path", () => {
		expect(sessionStreamPath(video)).toBe(`${video}:openscreen.session`);
	});

	it("round-trips through the manifest path the app already uses", async () => {
		await writeSessionManifest(video, '{"version":1}');
		expect(await readSessionManifest(sessionManifestPath(video))).toBe('{"version":1}');
	});

	it.skipIf(!onWindows)("leaves no file in the folder on Windows", async () => {
		const mode = await writeSessionManifest(video, '{"version":1}');
		expect(mode).toBe("stream");
		const names = await fs.readdir(dir);
		expect(names).toEqual(["take.mp4"]);
	});

	it.skipIf(!onWindows)("drops a stale sibling file it replaced", async () => {
		await fs.writeFile(sessionManifestPath(video), '{"old":true}', "utf-8");
		await writeSessionManifest(video, '{"new":true}');
		await expect(fs.stat(sessionManifestPath(video))).rejects.toMatchObject({ code: "ENOENT" });
		expect(await readSessionManifest(sessionManifestPath(video))).toBe('{"new":true}');
	});

	it.skipIf(!onWindows)("survives the video being deleted", async () => {
		await writeSessionManifest(video, '{"version":1}');
		await fs.rm(video, { force: true });
		await expect(readSessionManifest(sessionManifestPath(video))).rejects.toMatchObject({
			code: "ENOENT",
		});
	});

	it("deletes whatever it wrote", async () => {
		await writeSessionManifest(video, '{"version":1}');
		await deleteSessionManifest(video);
		await expect(readSessionManifest(sessionManifestPath(video))).rejects.toMatchObject({
			code: "ENOENT",
		});
	});

	it.skipIf(!onWindows)("preserves both copies when the ADS stat fails", async () => {
		const legacy = sessionManifestPath(video);
		const stream = sessionStreamPath(video);
		await fs.writeFile(legacy, "legacy");
		await fs.writeFile(stream, "existing");
		const stat = fs.stat.bind(fs);
		const mockedStat = vi.spyOn(fs, "stat").mockImplementation((target, options) => {
			if (target === stream) {
				return Promise.reject(Object.assign(new Error("access denied"), { code: "EACCES" }));
			}
			return stat(target, options);
		});
		try {
			await expect(migrateSessionManifests(dir)).resolves.toEqual({ moved: 0, removed: 0 });
			await expect(fs.readFile(legacy, "utf-8")).resolves.toBe("legacy");
			await expect(fs.readFile(stream, "utf-8")).resolves.toBe("existing");
		} finally {
			mockedStat.mockRestore();
		}
	});

	it.skipIf(!onWindows)("migrates existing manifests into the stream", async () => {
		await fs.writeFile(sessionManifestPath(video), '{"version":1}', "utf-8");
		const result = await migrateSessionManifests(dir);
		expect(result).toEqual({ moved: 1, removed: 0 });
		expect(await fs.readdir(dir)).toEqual(["take.mp4"]);
		expect(await readSessionManifest(sessionManifestPath(video))).toBe('{"version":1}');
	});

	it("preserves a legacy file whose video is missing", async () => {
		const orphan = path.join(dir, "gone.session.json");
		await fs.writeFile(orphan, "{}", "utf-8");
		const result = await migrateSessionManifests(dir);
		expect(result).toEqual({ moved: 0, removed: 0 });
		await expect(fs.readFile(orphan, "utf-8")).resolves.toBe("{}");
	});
});
