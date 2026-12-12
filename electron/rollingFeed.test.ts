import type { AppUpdater } from "electron-updater";
import type { ProviderRuntimeOptions } from "electron-updater/out/providers/Provider.js";
import { afterEach, expect, it, vi } from "vitest";
import { rollingFeed } from "./rollingFeed";
import { defaults } from "./snipCore";

afterEach(() => {
	vi.unstubAllGlobals();
});
const feed = () =>
	new Response("version: 2.3.0\nfiles:\n  - url: setup.exe\n    sha512: test-digest");
function provider(token = "", direct = () => false) {
	const Feed = rollingFeed({ ...defaults, token }, direct);
	return new Feed({ provider: "custom" }, {} as AppUpdater, {} as ProviderRuntimeOptions);
}
it("keeps metadata on GitHub and retries the same installer directly", async () => {
	const request = vi.fn().mockResolvedValue(feed());
	vi.stubGlobal("fetch", request);
	let retry = false;
	const client = provider("", () => retry);
	const info = await client.getLatestVersion();
	const root = "https://github.com/daily233/openscreen-work/releases/download/win-x64-latest/";
	expect(request.mock.calls[0][0].href).toBe(root + "latest.yml");
	expect(client.resolveFiles(info)[0].url.href).toBe(defaults.mirror + root + "setup.exe");
	retry = true;
	expect(client.resolveFiles(info)[0].url.href).toBe(root + "setup.exe");
	expect(client.fileExtraDownloadHeaders).toBeNull();
});
it("uses only authenticated GitHub assets for a private feed", async () => {
	const request = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json({
				assets: [
					{ name: "latest.yml", id: 2 },
					{ name: "setup.exe", id: 3 },
				],
			}),
		)
		.mockResolvedValueOnce(feed());
	vi.stubGlobal("fetch", request);
	const client = provider("test-token");
	const info = await client.getLatestVersion();
	const root = "https://api.github.com/repos/daily233/openscreen-work/releases/";
	expect(request.mock.calls[0][0]).toBe(root + "tags/win-x64-latest");
	expect(request.mock.calls[1][0].href).toBe(root + "assets/2");
	expect(client.resolveFiles(info)[0].url.href).toBe(root + "assets/3");
	expect(client.fileExtraDownloadHeaders?.authorization).toBe("token test-token");
});
