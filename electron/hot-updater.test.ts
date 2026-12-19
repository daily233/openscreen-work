import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Script } from "node:vm";
import { app } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
	applyStagedHotUpdate,
	buildHotApplyNodeScript,
	isHotUpdateCompatible,
	parseHotUpdateManifest,
} from "./hot-updater";
import { runWindowsHandoff } from "./windows-update";

vi.mock("electron", () => ({ app: { quit: vi.fn() } }));
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("./windows-update", () => ({ runWindowsHandoff: vi.fn() }));

const manifest = {
	version: "2.5.8",
	runtimeHash: "a".repeat(64),
	asarFile: "app-win-x64.asar.gz",
	asarSha256: "b".repeat(64),
	gzSha256: "c".repeat(64),
	asarSize: 500,
	gzSize: 200,
};

describe("hot update", () => {
	it("accepts a complete manifest and requires every field", () => {
		expect(parseHotUpdateManifest(manifest)).toEqual(manifest);
		for (const key of Object.keys(manifest)) {
			expect(parseHotUpdateManifest({ ...manifest, [key]: undefined })).toBeNull();
		}
	});

	it("rejects unsafe names, invalid hashes and invalid sizes", () => {
		for (const patch of [
			{ version: "../../2.5.8" },
			{ asarFile: "../app.gz" },
			{ asarFile: "C:\\app.gz" },
			{ asarFile: "app%2fgz" },
			{ runtimeHash: "z".repeat(64) },
			{ asarSha256: "abc" },
			{ gzSha256: "" },
			{ asarSize: Infinity },
			{ gzSize: 0 },
		]) {
			expect(parseHotUpdateManifest({ ...manifest, ...patch })).toBeNull();
		}
	});

	it("requires a matching runtime and a strictly newer version", () => {
		const { runtimeHash } = manifest;
		expect(isHotUpdateCompatible(runtimeHash, manifest, "2.5.7")).toBe(true);
		for (const hash of [null, "", manifest.gzSha256]) {
			expect(isHotUpdateCompatible(hash, manifest, "2.5.7")).toBe(false);
		}
		expect(isHotUpdateCompatible(runtimeHash, manifest, "2.5.8")).toBe(false);
		expect(isHotUpdateCompatible(runtimeHash, manifest, "2.5.10")).toBe(false);
	});

	it.each([true, false])("generates a standalone Node applier (admin=%s)", (elevated) => {
		const script = buildHotApplyNodeScript({
			pid: 42,
			stagingAsar: "C:\\测试 O'Brien\\app.staging",
			targetAsar: "D:\\resources\\app.asar",
			exePath: "D:\\Open Screen.exe",
			elevated,
			asarSha256: manifest.asarSha256,
		});
		expect(() => new Script(script)).not.toThrow();
		expect(script.startsWith("process.noAsar = true;\n")).toBe(true);
		expect(script).toContain("测试 O'Brien");
		expect(script).not.toMatch(/powershell|cmd\.exe|-encodedcommand/i);
		expect(script).toContain("process.kill(parentId, 0)");
		expect(script).toContain("Date.now() + 30000");
		expect(script).toContain("process.exit(1)");
		expect(script).toContain('createHash("sha256").update(fs.readFileSync(newPath))');
		expect(script).toContain("hash !== asarSha256.toLowerCase()");
		expect(script).toContain('targetAsar + ".bak"');
		expect(script).toContain("fs.renameSync(bakPath, targetAsar)");
		expect(script).toContain('"last-error.log"');
		expect(script).toMatch(/delete relaunchEnv\.ELECTRON_RUN_AS_NODE;[\s\S]*spawn\(/);
		expect(script).toContain("env: relaunchEnv");
		expect(script).toContain("explorer.exe");
		expect(script).toContain("spawn(exePath, [], options)");
	});

	it.each([false, true])("hands off the staged script (admin=%s)", async (elevated) => {
		const dir = await mkdtemp(path.resolve(".hot-update-"));
		const resources = process.resourcesPath;
		const stagingAsarPath = path.join(dir, "app.staging");
		const file = path.join(dir, "apply-2.5.13.cjs");
		const asarSha256 = createHash("sha256").update("update").digest("hex");
		const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
		try {
			Object.assign(process, { resourcesPath: elevated ? path.join(dir, "missing") : dir });
			await writeFile(stagingAsarPath, "update");
			vi.mocked(runWindowsHandoff).mockResolvedValueOnce(true);
			vi.mocked(spawn).mockImplementation(() => {
				queueMicrotask(() => child.emit("spawn"));
				return child as unknown as ReturnType<typeof spawn>;
			});
			const staged = { version: "2.5.13", stagingAsarPath, asarSha256 };
			expect(await applyStagedHotUpdate(staged, () => true)).toBe(true);
			expect((await readFile(file, "utf8")).startsWith("process.noAsar = true;")).toBe(true);
			const env = expect.objectContaining({ ELECTRON_RUN_AS_NODE: "1" });
			if (elevated) {
				expect(runWindowsHandoff).toHaveBeenCalledWith([process.execPath, file], env);
				expect(spawn).not.toHaveBeenCalled();
			} else {
				expect(spawn).toHaveBeenCalledWith(process.execPath, [file], {
					detached: true,
					stdio: "ignore",
					windowsHide: true,
					env,
				});
				expect(child.unref).toHaveBeenCalledOnce();
				expect(app.quit).toHaveBeenCalledOnce();
			}
		} finally {
			Object.assign(process, { resourcesPath: resources });
			vi.resetAllMocks();
			await rm(dir, { recursive: true, force: true });
		}
	});
});
