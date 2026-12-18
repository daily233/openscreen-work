import { describe, expect, it } from "vitest";
import {
	buildHotApplyPowerShellScript,
	isHotUpdateCompatible,
	parseHotUpdateManifest,
} from "./hot-updater";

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

	it.each([true, false])("quotes paths and selects the relaunch method (admin=%s)", (elevated) => {
		const script = buildHotApplyPowerShellScript({
			pid: 42,
			stagingAsar: "C:\\测试 O'Brien\\app.staging",
			targetAsar: "D:\\resources\\app.asar",
			exePath: "D:\\Open Screen.exe",
			elevated,
		});
		expect(script).toContain("测试 O''Brien");
		expect(script).toContain("$parentId = 42");
		expect(script).toContain("[IO.File]::Replace($new, $targetAsar, $bak)");
		expect(script).toContain("[IO.File]::Move($bak, $targetAsar)");
		expect(script.includes("explorer.exe")).toBe(elevated);
		expect(script.includes("Start-Process -FilePath $exePath")).toBe(!elevated);
	});
});
