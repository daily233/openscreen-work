import { expect, it, vi } from "vitest";
import { defaults, discoverModels, mirrored, pinScale, translate } from "./snipCore";
import { compareVersions } from "./update-checker";

it("clamps pin zoom", () =>
	expect([0, 0.25, 1, 4, 5].map(pinScale)).toEqual([0.25, 0.25, 1, 4, 4]));
it("adds a mirror once or connects directly", () => {
	const url = "https://github.com/daily233/openscreen-work/releases/download/win-x64-latest/a.exe";
	for (const prefix of ["https://ghfast.top", "https://ghfast.top///"])
		expect(mirrored(prefix, url)).toBe("https://ghfast.top/" + url);
	expect(mirrored("", url)).toBe(url);
});
it("compares numeric versions and prereleases", () => {
	expect(compareVersions("2.10.0", "2.3.0")).toBeGreaterThan(0);
	expect(compareVersions("v2.3.0-rc.1", "2.3.0")).toBeLessThan(0);
});
const custom = { ...defaults, base: "https://example.com/v1/", key: "secret", model: "test" };
it("prefers the configured model", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValue(Response.json({ choices: [{ message: { content: "你好" } }] }));
	expect(await translate("hello", custom, request)).toBe("你好");
	expect(request).toHaveBeenCalledTimes(1);
	expect(request.mock.calls[0][0]).toBe("https://example.com/v1/chat/completions");
});
it("falls back on HTTP and network errors without forwarding credentials", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response(null, { status: 401 }))
		.mockRejectedValueOnce(Error())
		.mockResolvedValueOnce(
			Response.json({ responseStatus: 200, responseData: { translatedText: "hello" } }),
		);
	expect(await translate("你好", custom, request)).toBe("hello");
	expect(request.mock.calls[1][0]).toContain(
		"googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN",
	);
	expect(request.mock.calls[2][0]).toContain("mymemory.translated.net");
	for (const [, options] of request.mock.calls.slice(1)) expect(options?.headers).toBeUndefined();
});
it("joins Google segments and stops", async () => {
	const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json([[["你"], ["好"]]]));
	expect(await translate("hello", defaults, request)).toBe("你好");
	expect(request).toHaveBeenCalledTimes(1);
});
it("reports exhausted providers", async () => {
	await expect(translate("hello", defaults, vi.fn().mockRejectedValue(Error()))).rejects.toThrow(
		"翻译失败",
	);
});
it("discovers unique model IDs with manual redirect checks", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValue(Response.json({ data: [{ id: "b" }, { id: "a" }, { id: "b" }, {}] }));
	expect(await discoverModels(custom.base, custom.key, request)).toEqual(["a", "b"]);
	expect(request).toHaveBeenCalledWith(
		"https://example.com/v1/models",
		expect.objectContaining({
			method: "GET",
			redirect: "manual",
			headers: { Authorization: "Bearer secret" },
		}),
	);
	await expect(discoverModels("http://example.com", custom.key, request)).rejects.toThrow();
	expect(request).toHaveBeenCalledOnce();
});

it.each([
	["https://example.com/", "https://example.com/v1/models"],
	["https://example.com/chat/completions/", "https://example.com/v1/models"],
	["https://example.com/v1/chat/completions///", "https://example.com/v1/models"],
	["https://example.com/gateway/chat/completions", "https://example.com/gateway/models"],
])("discovers alternate model lists from %s", async (base, expected) => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValue(Response.json({ models: ["b", { name: " a " }, { id: "b" }] }));
	expect(await discoverModels(base, "secret", request)).toEqual(["a", "b"]);
	expect(request.mock.calls[0][0]).toBe(expected);
});

it("supports an unversioned API at the origin", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response(null, { status: 404 }))
		.mockResolvedValueOnce(Response.json({ models: ["custom"] }));
	await expect(discoverModels("https://example.com", "secret", request)).resolves.toEqual([
		"custom",
	]);
	expect(request.mock.calls.map(([url]) => url)).toEqual([
		"https://example.com/v1/models",
		"https://example.com/models",
	]);
});

it("uses the normalized chat endpoint for translation", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValue(Response.json({ choices: [{ message: { content: "你好" } }] }));
	await expect(
		translate("hello", { ...custom, base: "https://example.com/v1/chat/completions/" }, request),
	).resolves.toBe("你好");
	expect(request.mock.calls[0][0]).toBe("https://example.com/v1/chat/completions");
});

it.each([
	["generativelanguage.googleapis.com", "x-goog-api-key", 401],
	["api.anthropic.com", "x-api-key", 403],
	["demo.openai.azure.com", "api-key", 401],
] as const)("retries %s with native authentication", async (host, header, status) => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response(null, { status }))
		.mockResolvedValueOnce(Response.json({ data: ["model"] }));
	await expect(
		discoverModels("https://" + host, " \nbEaReR   secret \n", request),
	).resolves.toEqual(["model"]);
	expect(request.mock.calls[0][1]?.headers).toEqual({ Authorization: "Bearer secret" });
	expect(request.mock.calls[1][1]?.headers).toEqual({
		[header]: "secret",
		...(header === "x-api-key" ? { "anthropic-version": "2023-06-01" } : {}),
	});
});

it("preserves auth on a trailing slash and blocks cross-origin redirects", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(
			new Response(null, { status: 301, headers: { location: "/v1/models/" } }),
		)
		.mockResolvedValueOnce(Response.redirect("https://elsewhere.example/"));
	await expect(discoverModels(custom.base, custom.key, request)).rejects.toThrow("跨域");
	expect(request).toHaveBeenCalledTimes(2);
	expect(request.mock.calls[1][0]).toBe("https://example.com/v1/models/");
	expect(request.mock.calls[1][1]?.headers).toEqual({ Authorization: "Bearer secret" });
});

it("reports provider rejection details", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValue(Response.json({ error: { message: "invalid key" } }, { status: 401 }));
	await expect(discoverModels(custom.base, custom.key, request)).rejects.toThrow(
		"HTTP 401 invalid key",
	);
});

it("retries Gemini discovery at the beta endpoint when v1 is unavailable", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response(null, { status: 404 }))
		.mockResolvedValueOnce(new Response(null, { status: 401 }))
		.mockResolvedValueOnce(Response.json({ models: [{ name: "models/gemini" }] }));
	const base = "https://generativelanguage.googleapis.com";
	await expect(discoverModels(base, "secret", request)).resolves.toEqual(["models/gemini"]);
	expect(request.mock.calls[2][0]).toBe(base + "/v1beta/models");
	expect(request.mock.calls[2][1]?.headers).toEqual({ "x-goog-api-key": "secret" });
});
