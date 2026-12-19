import { spawnSync } from "node:child_process";
import type { ProgressInfo } from "builder-util-runtime";
import { app } from "electron";
import type { HotUpdateManifest, StagedHotUpdate } from "./hot-updater";
import { type InstallChannel, ownsItsUpdates } from "./install-channel";
import { defaults, type Preferences, releaseMirrors } from "./snipCore";
import { compareVersions } from "./update-checker";

let pendingHotUpdate: { manifest: HotUpdateManifest; mirrorIndex: number } | null = null;
let stagedHotUpdate: StagedHotUpdate | null = null;
let generation = 0;

export function getActiveUpdateMode(): "hot" | "full" {
	return pendingHotUpdate || stagedHotUpdate ? "hot" : "full";
}

export const activeUpdateMode = getActiveUpdateMode;

let installerSource: number | undefined;
export const rollingWindows = process.platform === "win32" && process.arch === "x64";
export const updatePreferences: Preferences = { ...defaults };

// In-place updates for the artifacts we build and can replace: NSIS, the macOS .app, AppImage,
// deb, rpm and pacman. Everything else — Microsoft Store, Flathub, Snap, Nix — is filtered out
// before we get here by `platformOwnsUpdates`; see install-channel.ts for why that is a hard
// rule rather than a best effort.
//
// electron-updater replaces the WHOLE payload, not just the JS: the Swift/C++ capture helpers,
// the Rust compositor addon, the ffmpeg libraries and the whisper binaries all ship inside the
// bundle and come along. What does NOT come along is anything under userData — recordings,
// projects, and the ~500 MB STT model — which is exactly what we want.

export type UpdateOutcome =
	| { kind: "unsupported" }
	| { kind: "current" }
	| { kind: "downloaded"; version: string }
	| { kind: "failed"; error: Error };

/** Reasons an install must not start right now. Kept separate from "can this channel update at
 *  all" because these are transient — the answer changes as the user works. */
export interface InstallReadiness {
	recording: boolean;
	/** A Windows handoff cannot wait on the editor's close prompt with input disabled. */
	editorHasUnsavedChanges?: boolean;
	/** macOS only. Gatekeeper runs a quarantined app from a read-only image (App Translocation),
	 *  where Squirrel cannot replace the bundle; worse, an app can BECOME translocated after an
	 *  update and then never update again. */
	inApplicationsFolder: boolean;
	platform: NodeJS.Platform;
}

/** Pure so the veto can be tested without an updater, a Mac, or a recording. */
export function blockedFromInstalling(state: InstallReadiness): string | null {
	if (state.recording) return "recording";
	if (state.platform === "win32" && state.editorHasUnsavedChanges) return "unsaved-changes";
	if (state.platform === "darwin" && !state.inApplicationsFolder) return "not-in-applications";
	return null;
}

/** Loaded lazily: importing electron-updater costs startup time on every launch, and the
 *  channels that cannot use it must not pay for it at all. */
async function getUpdater() {
	const { autoUpdater } = await import("electron-updater");
	// Never surprise the user with a 240 MB download or an install they did not ask for.
	// `window-all-closed` quits this app, and the HUD is a window — with the default
	// `autoInstallOnAppQuit` simply closing the HUD would kick off an installer.
	//
	// Reapplied on every call rather than set once behind a flag: these are three property
	// writes, so memoising them buys nothing measurable, and a "configured" flag would mean
	// anything that later reset them is never corrected — while making the guarantee hold only
	// for whichever caller happened to come first.
	autoUpdater.autoDownload = false;
	autoUpdater.autoInstallOnAppQuit = false;
	autoUpdater.logger = null;
	return autoUpdater;
}

/** Is an update available, and can this install apply it itself? */
export async function checkForSelfUpdate(channel: InstallChannel): Promise<UpdateOutcome> {
	if (!ownsItsUpdates(channel) || !app.isPackaged) return { kind: "unsupported" };
	const check = ++generation;
	pendingHotUpdate = null;
	try {
		const autoUpdater = await getUpdater();
		if (rollingWindows) {
			const { rollingFeed } = await import("./rollingFeed");
			autoUpdater.disableDifferentialDownload = true;
			autoUpdater.setFeedURL({
				provider: "custom",
				updateProvider: rollingFeed(updatePreferences, () => installerSource),
			});
		}
		const result = await autoUpdater.checkForUpdates();
		// null when no feed resolved; equal versions come back with no downloadPromise.
		const version = result?.updateInfo?.version;
		if (
			!version ||
			result?.isUpdateAvailable === false ||
			compareVersions(version, app.getVersion()) <= 0
		)
			return { kind: "current" };
		if (rollingWindows && stagedHotUpdate?.version !== version) {
			let candidate = null;
			try {
				const { probeHotUpdate } = await import("./hot-updater");
				const result = await probeHotUpdate(updatePreferences, app.getVersion());
				if (result.eligible && result.manifest.version === version) candidate = result;
			} catch (error) {
				console.warn("[updates] hot update unavailable", error);
			}
			if (check === generation) {
				stagedHotUpdate = null;
				pendingHotUpdate = candidate;
			}
		}
		return { kind: "downloaded", version };
	} catch (error) {
		// A missing or malformed feed is the expected failure on any release published before
		// this shipped. The caller falls back to opening the release page, which still works.
		return { kind: "failed", error: error instanceof Error ? error : new Error(String(error)) };
	}
}

async function downloadInstaller(autoUpdater: Awaited<ReturnType<typeof getUpdater>>) {
	try {
		return await autoUpdater.downloadUpdate();
	} catch (error) {
		if (!rollingWindows || updatePreferences.token) throw error;
		let lastError = error;
		const failedSource = installerSource;
		for (const source of releaseMirrors.keys()) {
			if (source === failedSource) continue;
			installerSource = source;
			try {
				// Keep the successful route for the elevated installer's cache lookup.
				return await autoUpdater.downloadUpdate();
			} catch (retryError) {
				lastError = retryError;
			}
		}
		installerSource = undefined;
		throw lastError;
	}
}

/** Download the pending update. Separate from the check so the user approves the transfer. */
export async function downloadSelfUpdate(
	onProgress?: (progress: ProgressInfo) => void,
	onPhase?: (phase: "downloading" | "verifying") => void,
	onLog?: (message: string) => void,
): Promise<UpdateOutcome> {
	try {
		const pending = pendingHotUpdate;
		if (stagedHotUpdate) return { kind: "downloaded", version: stagedHotUpdate.version };
		if (pending) {
			try {
				const { downloadHotUpdate } = await import("./hot-updater");
				let previous = 0;
				stagedHotUpdate = await downloadHotUpdate(
					pending.manifest,
					updatePreferences,
					pending.mirrorIndex,
					(progress) => {
						const delta = progress.transferred - previous;
						previous = progress.transferred;
						onProgress?.({ ...progress, delta });
					},
					onPhase,
					onLog,
				);
				return { kind: "downloaded", version: stagedHotUpdate.version };
			} catch (error) {
				console.warn("[updates] falling back to installer", error);
				pendingHotUpdate = null;
				stagedHotUpdate = null;
				onLog?.("热更新不可用，自动回退为完整安装包下载…");
			}
		}
		onPhase?.("downloading");
		onLog?.("正在下载 Windows 完整安装包…");
		const updater = await getUpdater();
		if (onProgress) updater.on("download-progress", onProgress);
		try {
			await downloadInstaller(updater);
			onPhase?.("verifying");
			onLog?.("完整安装包下载完成，正在校验签名与完整性…");
		} finally {
			if (onProgress) updater.removeListener("download-progress", onProgress);
		}
		return { kind: "downloaded", version: app.getVersion() };
	} catch (error) {
		return { kind: "failed", error: error instanceof Error ? error : new Error(String(error)) };
	}
}

/** Where electron-builder's NSIS installer records an install: `Software\<UUID v5 of appId>`,
 *  under HKLM per machine and HKCU per user. auto-updater.test.ts pins it to the appId. */
export const NSIS_INSTALL_KEY = "Software\\5b412b41-8d8b-5faf-b557-de4fe681e5fc";

function nsisInstallStatus(hive: "HKLM" | "HKCU"): number | null {
	const key = `${hive}\\${NSIS_INSTALL_KEY}`;
	const args = ["query", key, "/v", "InstallLocation", "/reg:64"];
	const { status } = spawnSync("reg", args, { windowsHide: true });
	if (status !== 1) return status;
	// reg's exit 1 means any failure, including access denied. Confirm absence by
	// successfully enumerating the parent, without parsing localized error text.
	const parent = spawnSync("reg", ["query", `${hive}\\Software`, "/reg:64"], {
		windowsHide: true,
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
	if (parent.status !== 0) return null;
	const root = hive === "HKLM" ? "HKEY_LOCAL_MACHINE" : "HKEY_CURRENT_USER";
	const keys = parent.stdout.split(/\r?\n/).map((line) => line.trim().toLowerCase());
	return keys.includes(`${root}\\${NSIS_INSTALL_KEY}`.toLowerCase()) ? null : 1;
}

function hasNsisInstall(hive: "HKLM" | "HKCU"): boolean {
	// Status 1 is returned only after confirming absence. Any uncertain result counts
	// as present, so this selector never treats an uncertain copy as absent. The installer
	// coordinator below refuses failed queries rather than quitting with an unknown target.
	return nsisInstallStatus(hive) !== 1;
}

/** Whether the installer can run with /S. Without it the assisted NSIS installer shows its whole
 *  wizard (#1437). A silent upgrade of a per-machine install still elevates itself
 *  (UAC_RunElevated in electron-builder's installer.nsi), so the user sees only UAC. But /S
 *  always picks the per-machine copy when one exists, so with both a per-user and a per-machine
 *  install it could update the copy that is not running: there, let the wizard ask. */
export function installsSilently(
	platform: NodeJS.Platform = process.platform,
	hasInstall: (hive: "HKLM" | "HKCU") => boolean = hasNsisInstall,
): boolean {
	return platform !== "win32" || !(hasInstall("HKLM") && hasInstall("HKCU"));
}

/** Hand over to the installer. Callers MUST have checked `blockedFromInstalling`. */
export async function installSelfUpdate(
	canInstall: () => boolean = () => true,
	onLog?: (message: string) => void,
): Promise<boolean> {
	if (stagedHotUpdate) {
		try {
			const { applyStagedHotUpdate } = await import("./hot-updater");
			return await applyStagedHotUpdate(stagedHotUpdate, canInstall, onLog);
		} catch (error) {
			console.warn("[updates] hot install failed", error);
			stagedHotUpdate = null;
			pendingHotUpdate = null;
			throw error;
		}
	}
	const autoUpdater = await getUpdater();
	let silent = true;
	function prepareLaunch() {
		if (!canInstall()) return false;
		onLog?.(
			silent ? "正在拉起静默安装程序，安装完成后会自动重启（约需 15–30 秒）…" : "正在启动安装向导…",
		);
		return true;
	}
	if (process.platform === "win32") {
		const { installWindowsUpdate, assertWindowsUpdateIdle, isWindowsUpdatePending } = await import(
			"./windows-update"
		);
		// A concurrent check must not fall back to quitting while another UAC is pending.
		assertWindowsUpdateIdle();
		const installed = { HKLM: nsisInstallStatus("HKLM"), HKCU: nsisInstallStatus("HKCU") };
		if (Object.values(installed).some((status) => status !== 0 && status !== 1)) {
			throw new Error("Could not confirm the Windows installation type. Please retry the update.");
		}
		silent = installsSilently("win32", (hive) => installed[hive] === 0);
		if (silent && installed.HKLM === 0) {
			await installWindowsUpdate(() => downloadInstaller(autoUpdater), prepareLaunch);
			return isWindowsUpdatePending();
		}
	}
	if (!prepareLaunch()) return false;
	// isForceRunAfter=true so the app comes back up.
	autoUpdater.quitAndInstall(silent, true);
	return true;
}
