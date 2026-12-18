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
			const response = await fetchAsset(asarFile, token, index, AbortSignal.timeout(60000));
			if (!response.body) throw new Error("Missing update body");
			const body = response.body as unknown as AsyncIterable<Uint8Array>;
			await pipeline(limited(body, gzSize, onProgress), createWriteStream(gzip, { flags: "wx" }));
			onPhase?.("verifying");
			await verify(gzip, gzSha256);
			await pipeline(
				createReadStream(gzip),
				createGunzip(),
				(source: AsyncIterable<Buffer>) => limited(source, asarSize),
				createWriteStream(stagingAsarPath, { flags: "wx" }),
			);
			await verify(stagingAsarPath, asarSha256);
			return { version, stagingAsarPath, asarSha256 };
		} catch (error) {
			failure = error;
			await rm(stagingAsarPath, { force: true });
		} finally {
			await rm(gzip, { force: true });
		}
	}
	throw failure;
}

export function buildHotApplyPowerShellScript(opts: {
	pid: number;
	stagingAsar: string;
	targetAsar: string;
	exePath: string;
	elevated: boolean;
	asarSha256?: string;
}): string {
	const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
	const launch = opts.elevated
		? 'Start-Process -FilePath "$env:WINDIR\\explorer.exe" -ArgumentList @($exePath)'
		: "Start-Process -FilePath $exePath";
	return `$ErrorActionPreference = 'Stop'
$parentId = ${opts.pid}
$stagingAsar = ${quote(opts.stagingAsar)}
$targetAsar = ${quote(opts.targetAsar)}
$exePath = ${quote(opts.exePath)}
$expected = ${quote(opts.asarSha256 ?? "")}
$new = "$targetAsar.new"
$bak = "$targetAsar.bak"
$timer = [Diagnostics.Stopwatch]::StartNew()
while (Get-Process -Id $parentId -ErrorAction SilentlyContinue) {
	if ($timer.Elapsed.TotalSeconds -ge 20) { exit 1 }
	Start-Sleep -Milliseconds 120
}
Start-Sleep -Milliseconds 250
try {
	[IO.File]::Copy($stagingAsar, $new, $true)
	if ($expected -and (Get-FileHash -LiteralPath $new -Algorithm SHA256).Hash -ne $expected) {
		throw 'Invalid staged update'
	}
	for ($i = 0; $i -lt 25; $i++) {
		try {
			[IO.File]::Replace($new, $targetAsar, $bak)
			break
		} catch {
			if (![IO.File]::Exists($targetAsar) -and [IO.File]::Exists($bak)) {
				[IO.File]::Move($bak, $targetAsar)
			}
			if ($i -eq 24) { throw }
			Start-Sleep -Milliseconds 200
		}
	}
	Remove-Item -LiteralPath $bak -Force -ErrorAction SilentlyContinue
} finally {
	Remove-Item -LiteralPath $new, $stagingAsar -Force -ErrorAction SilentlyContinue
	${launch}
}`;
}

export async function applyStagedHotUpdate(
	staged: StagedHotUpdate,
	canInstall: () => boolean,
): Promise<boolean> {
	const { stagingAsarPath, version, asarSha256 } = staged;
	await verify(stagingAsarPath, asarSha256);
	const probe = path.join(process.resourcesPath, `.hot-update-probe-${process.pid}`);
	let elevated = false;
	try {
		await writeFile(probe, "", { flag: "wx" });
		await unlink(probe);
	} catch {
		elevated = true;
	}
	const script = buildHotApplyPowerShellScript({
		pid: process.pid,
		stagingAsar: stagingAsarPath,
		targetAsar: path.join(process.resourcesPath, "app.asar"),
		exePath: process.execPath,
		elevated,
		asarSha256,
	});
	const file = path.join(path.dirname(stagingAsarPath), `apply-${version}.ps1`);
	await rm(file, { force: true });
	await writeFile(file, "\uFEFF" + script, { flag: "wx" });
	const policy = ["-NoProfile", "-ExecutionPolicy", "Bypass"];
	const args = [...policy, "-WindowStyle", "Hidden", "-File", file];
	if (!canInstall()) return false;
	if (elevated) return runWindowsHandoff(["powershell.exe", ...args]);
	await new Promise<void>((resolve, reject) => {
		const child = spawn("powershell.exe", args, {
			detached: true,
			stdio: "ignore",
			windowsHide: true,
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
