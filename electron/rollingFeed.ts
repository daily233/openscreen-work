import type { CustomPublishOptions, UpdateInfo } from "builder-util-runtime";
import type { AppUpdater } from "electron-updater";
import {
	getFileList,
	Provider,
	type ProviderRuntimeOptions,
	parseUpdateInfo,
} from "electron-updater/out/providers/Provider.js";
import { mirrored, type Preferences, releaseRepo as repo } from "./snipCore";

const api = "https://api.github.com/repos/" + repo + "/releases/";

const download = "https://github.com/" + repo + "/releases/download/win-x64-latest/";

// Keep the digest on GitHub even when a third party serves the installer.
export function rollingFeed({ token, mirror }: Preferences, direct = () => false) {
	return class RollingFeed extends Provider<UpdateInfo> {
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
			const url = this.asset("latest.yml");
			const response = await fetch(url, { signal, headers: this.fileExtraDownloadHeaders ?? {} });
			if (!response.ok) throw Error("latest.yml HTTP " + response.status);
			return parseUpdateInfo(await response.text(), "latest.yml", url);
		}
		resolveFiles(update: UpdateInfo) {
			return getFileList(update).map((info) => {
				if (!info.sha512) throw Error("Missing installer checksum");
				const url = this.asset(info.url);
				return { info, url: token || direct() ? url : new URL(mirrored(mirror, url.href)) };
			});
		}
	};
}
