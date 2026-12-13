import { createHash } from "node:crypto";
import type { CustomPublishOptions, UpdateInfo } from "builder-util-runtime";
import type { AppUpdater } from "electron-updater";
import {
	getFileList,
	Provider,
	type ProviderRuntimeOptions,
	parseUpdateInfo,
} from "electron-updater/out/providers/Provider.js";
import { mirrored, type Preferences, releaseMirrors, releaseRepo as repo } from "./snipCore";

const api = "https://api.github.com/repos/" + repo + "/releases/";

const download = "https://github.com/" + repo + "/releases/latest/download/";

export function rollingFeed(
	{ token }: Preferences,
	installerSource = () => undefined as number | undefined,
) {
	return class RollingFeed extends Provider<UpdateInfo> {
		private source = 0;
		private assets = new Map<string, number>();
		constructor(
			_options: CustomPublishOptions,
			_updater: AppUpdater,
			runtime: ProviderRuntimeOptions,
		) {
			super({ ...runtime, isUseMultipleRangeRequest: false });
		}
		get fileExtraDownloadHeaders() {
			return token ? { authorization: "token " + token, accept: "application/octet-stream" } : null;
		}
		private async originDigest(): Promise<string> {
			const response = await fetch(api + "latest", {
				signal: AbortSignal.timeout(5000),
				headers: { Accept: "application/vnd.github+json" },
			});
			if (!response.ok) throw Error("GitHub Release HTTP " + response.status);
			const release = (await response.json()) as {
				assets: Array<{ name: string; digest?: string }>;
			};
			const digest = release.assets.find((asset) => asset.name === "latest.yml")?.digest;
			if (!digest?.startsWith("sha256:")) throw Error("Missing GitHub release metadata digest");
			return digest;
		}
		private asset(name: string) {
			if (!token) return new URL(download + encodeURIComponent(name));
			const id = this.assets.get(name);
			if (!Number.isSafeInteger(id)) throw Error("Missing release asset: " + name);
			return new URL(api + "assets/" + id);
		}
		async getLatestVersion() {
			const signal = AbortSignal.timeout(20000);
			if (token) {
				const response = await fetch(api + "tags/win-x64-latest", {
					signal,
					headers: { Authorization: "Bearer " + token },
				});
				if (!response.ok) throw Error("GitHub Release HTTP " + response.status);
				for (const asset of (await response.json()).assets) this.assets.set(asset.name, asset.id);
			}
			const origin = this.asset("latest.yml");
			const sources = token ? [""] : releaseMirrors;
			let lastError: unknown;
			let originDigest: string | undefined;
			for (const [index, prefix] of sources.entries()) {
				const url = new URL(mirrored(prefix, origin.href));
				try {
					const response = await fetch(url, {
						signal: token ? signal : AbortSignal.timeout(6000),
						headers: this.fileExtraDownloadHeaders ?? {},
					});
					if (!response.ok) throw Error("latest.yml HTTP " + response.status);
					const bytes = Buffer.from(await response.arrayBuffer());
					const info = parseUpdateInfo(bytes.toString("utf8"), "latest.yml", url);
					if (typeof info.version !== "string" || !getFileList(info).every((f) => f.sha512)) {
						throw Error("Invalid Windows update metadata");
					}
					if (prefix) {
						// Release installers can be unsigned. Authenticate the feed independently
						// before using the installer SHA-512 it supplies.
						originDigest ??= await this.originDigest();
						if ("sha256:" + createHash("sha256").update(bytes).digest("hex") !== originDigest) {
							throw Error("Mirror metadata does not match the GitHub release");
						}
					}
					this.source = index;
					return info;
				} catch (error) {
					lastError = error;
				}
			}
			throw lastError;
		}
		resolveFiles(update: UpdateInfo) {
			return getFileList(update).map((info) => {
				if (!info.sha512) throw Error("Missing installer checksum");
				const url = this.asset(info.url);
				return {
					info,
					url: token
						? url
						: new URL(mirrored(releaseMirrors[installerSource() ?? this.source], url.href)),
				};
			});
		}
	};
}
