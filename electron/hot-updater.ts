import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { app } from "electron";
import { mirrored, type Preferences, releaseMirrors, releaseRepo } from "./snipCore";
import { compareVersions } from "./update-checker";
import { runWindowsHandoff } from "./windows-update";

export interface HotUpdateManifest {
	version: string;
	runtimeHash: string;
	asarFile: string;
	asarSha256: string;
	gzSha256: string;
	asarSize: number;
	gzSize: number;
	releaseDate?: string;
}

export interface HotUpdateProgress {
	percent: number;
	transferred: number;
	total: number;
	bytesPerSecond: number;
}

export interface StagedHotUpdate {
	version: string;
	stagingAsarPath: string;
	asarSha256: string;
}

const api = `https://api.github.com/repos/${releaseRepo}/releases/`;
const origin = `https://github.com/${releaseRepo}/releases/latest/download/`;
const metadata = "hot-update-win-x64.json";

function isHash(value: unknown): value is string {
	return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function isSize(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parseHotUpdateManifest(raw: unknown): HotUpdateManifest | null {
	if (!raw || typeof raw !== "object") return null;
	const m = raw as Partial<HotUpdateManifest>;
	if (
		typeof m.version !== "string" ||
		m.version.trim() !== m.version ||
		m.version.includes("..") ||
		m.version.endsWith(".") ||
		!isHash(m.runtimeHash) ||
		typeof m.asarFile !== "string" ||
		!/^[a-z0-9][a-z0-9._-]*$/i.test(m.asarFile) ||
		m.asarFile.includes("..") ||
		!isHash(m.asarSha256) ||
		!isHash(m.gzSha256) ||
		!isSize(m.asarSize) ||
		!isSize(m.gzSize) ||
		(m.releaseDate !== undefined && typeof m.releaseDate !== "string")
	)
		return null;
	try {
		compareVersions(m.version, "0.0.0");
	} catch {
		return null;
	}
	return m as HotUpdateManifest;
}

export function isHotUpdateCompatible(
	localRuntimeHash: string | null,
	manifest: HotUpdateManifest,
	currentVersion: string,
): boolean {
	return (
		!!localRuntimeHash &&
		localRuntimeHash === manifest.runtimeHash &&
		compareVersions(manifest.version, currentVersion) > 0
	);
}

export function readLocalRuntimeHash(resourcesPath = process.resourcesPath): string | null {
	try {
		const file = path.join(resourcesPath, "runtime-fingerprint.json");
		const { runtimeHash } = JSON.parse(readFileSync(file, "utf8"));
		return isHash(runtimeHash) ? runtimeHash : null;
	} catch {
		return null;
	}
}

async function request(url: string, token: string, signal: AbortSignal, asset = false) {
	const headers: Record<string, string> = {};
	if (token) {
		headers.Authorization = `Bearer ${token}`;
		if (asset) headers.Accept = "application/octet-stream";
	}
	const response = await fetch(url, { headers, signal });
	if (!response.ok) throw new Error(`Release HTTP ${response.status}`);
	return response;
}

async function releaseAsset(name: string, token: string, signal: AbortSignal) {
	const url = api + (token ? "tags/win-x64-latest" : "latest");
	const response = await request(url, token, signal);
	type Asset = { name: string; id: number; digest?: string };
	const release: { assets: Asset[] } = await response.json();
	const asset = release.assets.find((item) => item.name === name);
	if (!asset) throw new Error(`Missing release asset: ${name}`);
	return asset;
}

async function fetchAsset(name: string, token: string, index: number, signal: AbortSignal) {
	if (token) {
		const { id } = await releaseAsset(name, token, signal);
		if (!isSize(id)) throw new Error("Invalid release asset ID");
		return request(`${api}assets/${id}`, token, signal, true);
	}
	return request(mirrored(releaseMirrors[index], origin + name), "", signal);
}

type ProbeResult =
	| { eligible: true; manifest: HotUpdateManifest; mirrorIndex: number; assetId?: number }
	| { eligible: false; reason: string };

export async function probeHotUpdate(
	{ token }: Preferences,
	currentVersion: string,
): Promise<ProbeResult> {
	const local = readLocalRuntimeHash();
	if (!local) return { eligible: false, reason: "no-local-fingerprint" };
	if (!app.isPackaged || process.platform !== "win32" || process.arch !== "x64")
		return { eligible: false, reason: "unsupported" };

	const deadline = AbortSignal.timeout(8000);
	let digest: string | undefined;
	for (const [mirrorIndex, prefix] of (token ? [""] : releaseMirrors).entries()) {
		try {
			const signal = AbortSignal.any([deadline, AbortSignal.timeout(token ? 8000 : 2500)]);
			const response = await fetchAsset(metadata, token, mirrorIndex, signal);
			const bytes = Buffer.from(await response.arrayBuffer());
			if (prefix) {
				digest ??= (await releaseAsset(metadata, "", signal)).digest;
				if ("sha256:" + createHash("sha256").update(bytes).digest("hex") !== digest) continue;
			}
			const manifest = parseHotUpdateManifest(JSON.parse(bytes.toString("utf8")));
			if (manifest && isHotUpdateCompatible(local, manifest, currentVersion))
				return { eligible: true, manifest, mirrorIndex };
			return { eligible: false, reason: "incompatible" };
		} catch {
			if (deadline.aborted) break;
		}
	}
	return { eligible: false, reason: "manifest-unavailable" };
}

async function verify(file: string, expected: string) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	if (hash.digest("hex") !== expected.toLowerCase()) throw new Error("Update checksum mismatch");
}

async function* limited(
	source: AsyncIterable<Uint8Array>,
	total: number,
	progress?: (value: HotUpdateProgress) => void,
) {
	const start = Date.now();
	let last = 0;
	let transferred = 0;
	for await (const chunk of source) {
		transferred += chunk.length;
		if (transferred > total) throw new Error("Oversized update");
		const now = Date.now();
		if (progress && (now - last >= 80 || transferred === total)) {
			last = now;
			progress({
				transferred,
				total,
				percent: (100 * transferred) / total,
				bytesPerSecond: (1000 * transferred) / Math.max(1, now - start),
			});
		}
		yield chunk;
	}
	if (transferred !== total) throw new Error("Incomplete update");
}

export async function downloadHotUpdate(
	manifest: HotUpdateManifest,
	{ token }: Preferences,
	preferredMirror: number,
	onProgress?: (progress: HotUpdateProgress) => void,
	onPhase?: (phase: "downloading" | "verifying") => void,
	onLog?: (message: string) => void,
): Promise<StagedHotUpdate> {
	if (!parseHotUpdateManifest(manifest)) throw new Error("Invalid hot update");
	const { version, asarFile, gzSize, gzSha256, asarSize, asarSha256 } = manifest;
	const dir = path.join(tmpdir(), "openscreen-hot-update");
	await mkdir(dir, { recursive: true });
	const gzip = path.join(dir, `app-${version}.asar.gz`);
	const stagingAsarPath = path.join(dir, `app-${version}.asar.staging`);
	const sources = token ? [0] : new Set([preferredMirror, ...releaseMirrors.keys()]);
	await rm(gzip, { force: true });
	await rm(stagingAsarPath, { force: true });
	let failure: unknown;
	for (const index of sources) {
		try {
			onPhase?.("downloading");
			onLog?.(index === 0 ? "正在连接 GitHub 官方源…" : `正在连接加速镜像 #${index}…`);
			const response = await fetchAsset(asarFile, token, index, AbortSignal.timeout(60000));
			onLog?.(`开始下载 ${asarFile} (${(gzSize / 1048576).toFixed(1)} MB)…`);
			if (!response.body) throw new Error("Missing update body");
			const body = response.body as unknown as AsyncIterable<Uint8Array>;
			await pipeline(limited(body, gzSize, onProgress), createWriteStream(gzip, { flags: "wx" }));
			onPhase?.("verifying");
			onLog?.("下载完成，正在校验压缩包 SHA-256…");
			await verify(gzip, gzSha256);
			onLog?.(`压缩包校验通过，正在解压核心包 (${(asarSize / 1048576).toFixed(1)} MB)…`);
			await pipeline(
				createReadStream(gzip),
				createGunzip(),
				(source: AsyncIterable<Buffer>) => limited(source, asarSize),
				createWriteStream(stagingAsarPath, { flags: "wx" }),
			);
			onLog?.("解压完成，正在校验核心包 SHA-256…");
			await verify(stagingAsarPath, asarSha256);
			onLog?.("热更新包校验通过，准备替换核心包");
			return { version, stagingAsarPath, asarSha256 };
		} catch (error) {
			failure = error;
			onLog?.(
				`当前源下载失败：${error instanceof Error ? error.message : String(error)}，尝试备用源…`,
			);
			await rm(stagingAsarPath, { force: true });
		} finally {
			await rm(gzip, { force: true });
		}
	}
	throw failure;
}

export function buildHotApplyNodeScript(opts: {
	pid: number;
	stagingAsar: string;
	targetAsar: string;
	exePath: string;
	elevated: boolean;
	asarSha256?: string;
}): string {
	return String.raw`process.noAsar = true;
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const path = require("node:path");
const {
	pid: parentId, stagingAsar, targetAsar, exePath, elevated, asarSha256,
} = ${JSON.stringify(opts)};
const newPath = targetAsar + ".new";
const bakPath = targetAsar + ".bak";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function remove(file) {
	try {
		fs.rmSync(file, { force: true });
	} catch {}
}

function logError(err) {
	try {
		fs.writeFileSync(
			path.join(path.dirname(stagingAsar), "last-error.log"),
			String(err && err.stack ? err.stack : err),
		);
	} catch {}
}

async function apply() {
	const deadline = Date.now() + 30000;
	while (true) {
		try {
			process.kill(parentId, 0);
		} catch (err) {
			if (err.code === "ESRCH") break;
		}
		const remaining = deadline - Date.now();
		if (remaining <= 0) {
			logError("Timed out waiting for parent process to exit after 30 seconds");
			process.exit(1);
		}
		await sleep(Math.min(120, remaining));
	}
	await sleep(250);

	try {
		fs.copyFileSync(stagingAsar, newPath);
		if (asarSha256) {
			const hash = crypto.createHash("sha256").update(fs.readFileSync(newPath)).digest("hex");
			if (hash !== asarSha256.toLowerCase()) throw new Error("Invalid staged update");
		}
		for (let attempt = 0; attempt < 25; attempt++) {
			try {
				remove(bakPath);
				fs.renameSync(targetAsar, bakPath);
				fs.renameSync(newPath, targetAsar);
				remove(bakPath);
				break;
			} catch (err) {
				if (!fs.existsSync(targetAsar) && fs.existsSync(bakPath)) {
					fs.renameSync(bakPath, targetAsar);
				}
				if (attempt === 24) throw err;
				await sleep(200);
			}
		}
	} catch (err) {
		logError(err);
	} finally {
		remove(newPath);
		remove(stagingAsar);
		remove(__filename);
		const relaunchEnv = { ...process.env };
		delete relaunchEnv.ELECTRON_RUN_AS_NODE;
		const options = { detached: true, stdio: "ignore", env: relaunchEnv };
		if (elevated) {
			const explorer = path.join(process.env.WINDIR || "C:\\Windows", "explorer.exe");
			spawn(explorer, [exePath], options).unref();
		} else {
			spawn(exePath, [], options).unref();
		}
	}
}

apply();
`;
}

export async function applyStagedHotUpdate(
	staged: StagedHotUpdate,
	canInstall: () => boolean,
	onLog?: (message: string) => void,
): Promise<boolean> {
	const { stagingAsarPath, version, asarSha256 } = staged;
	onLog?.("正在二次校验暂存更新包…");
	await verify(stagingAsarPath, asarSha256);
	const probe = path.join(process.resourcesPath, `.hot-update-probe-${process.pid}`);
	let elevated = false;
	try {
		await writeFile(probe, "", { flag: "wx" });
		await unlink(probe);
	} catch {
		elevated = true;
	}
	const script = buildHotApplyNodeScript({
		pid: process.pid,
		stagingAsar: stagingAsarPath,
		targetAsar: path.join(process.resourcesPath, "app.asar"),
		exePath: process.execPath,
		elevated,
		asarSha256,
	});
	const file = path.join(path.dirname(stagingAsarPath), `apply-${version}.cjs`);
	await rm(file, { force: true });
	onLog?.("正在生成热更新替换脚本…");
	await writeFile(file, script, { flag: "wx", encoding: "utf8" });
	const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
	if (!canInstall()) return false;
	onLog?.(
		elevated ? "需要管理员权限，正在请求授权并交接更新…" : "已启动后台热更新进程，正在退出并重启…",
	);
	if (elevated) return runWindowsHandoff([process.execPath, file], nodeEnv);
	await new Promise<void>((resolve, reject) => {
		const child = spawn(process.execPath, [file], {
			detached: true,
			stdio: "ignore",
			windowsHide: true,
			env: nodeEnv,
		});
		child.once("error", reject);
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
	app.quit();
	return true;
}
