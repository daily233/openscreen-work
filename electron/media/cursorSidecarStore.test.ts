import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	cursorSidecarExists,
	cursorSidecarPath,
	cursorStreamPath,
	deleteCursorSidecar,
	legacyCursorPath,
	migrateVisibleCursorSidecars,
	writeCursorSidecar,
} from "./cursorSidecarStore";

// ADS exists on NTFS only. CI runs Linux, so the stream assertions are pinned to Windows while the
// fallback (a volume without ADS keeps a visible sidecar) is checked everywhere.
const onWindows = process.platform === "win32" ? it : it.skip;

describe("cursorSidecarStore", () => {
	let dir: string;
	let video: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "sidecar-store-"));
		video = path.join(dir, "take.mp4");
		await fs.writeFile(video, "not really a video");
	});

	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("leaves the take with telemetry the editor can find", async () => {
		await writeCursorSidecar(video, '{"samples":[]}');

		await expect(cursorSidecarExists(video)).resolves.toBe(true);
		await expect(cursorSidecarPath(video)).resolves.not.toBeNull();
	});

	onWindows("keeps the telemetry inside the video, so no file appears", async () => {
		await expect(writeCursorSidecar(video, '{"samples":[]}')).resolves.toBe("stream");

		await expect(fs.stat(legacyCursorPath(video))).rejects.toThrow();
		await expect(fs.readFile(cursorStreamPath(video), "utf-8")).resolves.toBe('{"samples":[]}');
		await expect(cursorSidecarPath(video)).resolves.toBe(cursorStreamPath(video));
	});

	onWindows("drops a stale sidecar an earlier build left at the same name", async () => {
		await fs.writeFile(legacyCursorPath(video), '{"samples":[0]}', "utf-8");

		await writeCursorSidecar(video, '{"samples":[1]}');

		await expect(fs.stat(legacyCursorPath(video))).rejects.toThrow();
		await expect(fs.readFile(cursorStreamPath(video), "utf-8")).resolves.toBe('{"samples":[1]}');
	});

	onWindows("deleting the telemetry keeps the video", async () => {
		await writeCursorSidecar(video, "{}");
		await deleteCursorSidecar(video);

		await expect(cursorSidecarExists(video)).resolves.toBe(false);
		await expect(fs.readFile(video, "utf-8")).resolves.toBe("not really a video");
	});

	onWindows("preserves both copies when the ADS stat fails", async () => {
		const legacy = legacyCursorPath(video);
		const stream = cursorStreamPath(video);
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
			await expect(migrateVisibleCursorSidecars(dir)).resolves.toEqual({ moved: 0, removed: 0 });
			await expect(fs.readFile(legacy, "utf-8")).resolves.toBe("legacy");
			await expect(fs.readFile(stream, "utf-8")).resolves.toBe("existing");
		} finally {
			mockedStat.mockRestore();
		}
	});

	onWindows("moves a visible sidecar into its video and removes the file", async () => {
		await fs.writeFile(legacyCursorPath(video), '{"samples":[1]}', "utf-8");

		const result = await migrateVisibleCursorSidecars(dir);

		expect(result).toEqual({ moved: 1, removed: 0 });
		await expect(fs.readFile(cursorStreamPath(video), "utf-8")).resolves.toBe('{"samples":[1]}');
		await expect(fs.stat(legacyCursorPath(video))).rejects.toThrow();
	});

	onWindows("preserves a legacy file whose video is missing", async () => {
		const orphan = path.join(dir, "gone.mp4.cursor.json");
		await fs.writeFile(orphan, "{}", "utf-8");

		const result = await migrateVisibleCursorSidecars(dir);

		expect(result).toEqual({ moved: 0, removed: 0 });
		await expect(fs.readFile(orphan, "utf-8")).resolves.toBe("{}");
	});

	it("reports a take with no telemetry as having none", async () => {
		await expect(cursorSidecarExists(video)).resolves.toBe(false);
		await expect(cursorSidecarPath(video)).resolves.toBeNull();
	});

	it("finds a sidecar an older build left behind", async () => {
		await fs.writeFile(legacyCursorPath(video), '{"samples":[]}', "utf-8");

		await expect(cursorSidecarExists(video)).resolves.toBe(true);
		await expect(cursorSidecarPath(video)).resolves.toBe(legacyCursorPath(video));
	});
});
