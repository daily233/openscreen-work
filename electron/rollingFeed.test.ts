import { createHash } from "node:crypto";
import type { AppUpdater } from "electron-updater";
import type { ProviderRuntimeOptions } from "electron-updater/out/providers/Provider.js";
import { afterEach, expect, it, vi } from "vitest";
import { rollingFeed } from "./rollingFeed";
import { defaults, releaseMirrors } from "./snipCore";

afterEach(() => {
	vi.unstubAllGlobals();
});
const feed = () =>
	new Response("version: 2.3.0\nfiles:\n  - url: setup.exe\n    sha512: test-digest");
function provider(token = "", source: () => number | undefined = () => undefined) {
	const Feed = rollingFeed({ ...defaults, token }, source);
	return new Feed({ provider: "custom" }, {} as AppUpdater, {} as ProviderRuntimeOptions);
}
it("checks metadata through built-in mirrors and falls back to GitHub", async () => {
	const request = vi
		.fn()
		.mockRejectedValueOnce(Error("offline"))
		.mockResolvedValueOnce(new Response("not metadata"))
		.mockResolvedValueOnce(feed());
	vi.stubGlobal("fetch", request);
	let source: number | undefined;
	const client = provider("", () => source);
	const info = await client.getLatestVersion();
	const root = "https://github.com/daily233/openscreen-work/releases/latest/download/";
	expect(request.mock.calls.map(([url]) => url.href)).toEqual(
		releaseMirrors.map((prefix) => prefix + root + "latest.yml"),
	);
	expect(client.resolveFiles(info)[0].url.href).toBe(root + "setup.exe");
	source = 1;
	expect(client.resolveFiles(info)[0].url.href).toBe(releaseMirrors[1] + root + "setup.exe");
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

it("rejects metadata a mirror changed and accepts a verified second mirror", async () => {
	const original = await feed().text();
	const digest = "sha256:" + createHash("sha256").update(original).digest("hex");
	const request = vi
		.fn()
		.mockResolvedValueOnce(new Response(original.replace("2.3.0", "99.0.0")))
		.mockResolvedValueOnce(Response.json({ assets: [{ name: "latest.yml", digest }] }))
		.mockResolvedValueOnce(feed());
	vi.stubGlobal("fetch", request);
	const client = provider();
	const info = await client.getLatestVersion();
	expect(info.version).toBe("2.3.0");
	expect(client.resolveFiles(info)[0].url.href).toBe(
		releaseMirrors[1] +
			"https://github.com/daily233/openscreen-work/releases/latest/download/setup.exe",
	);
});
