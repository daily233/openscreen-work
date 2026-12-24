import { expect, it, vi } from "vitest";
import { defaults } from "./snipCore";
import { translateBatch } from "./snipTranslation";

const limited = () => new Response(null, { status: 429 });
function translate(request: typeof fetch) {
	return translateBatch(
		["Hello"],
		{ ...defaults, engine: "google", targetLang: "zh-CN" },
		vi.fn(),
		request,
	);
}
it.each([
	{ data: "你好" },
	{ data: ["你好"] },
	{ data: [["你好", "en"]] },
])("retries Google 429 with clients5 for $data", async ({ data }) => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(Response.json(data));
	await expect(translate(request)).resolves.toEqual(["你好"]);
	expect(request).toHaveBeenCalledTimes(2);
	expect(request).toHaveBeenNthCalledWith(
		2,
		"https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=zh-CN",
		{ method: "POST", body: new URLSearchParams({ q: "Hello" }), signal: expect.any(AbortSignal) },
	);
});
it.each([
	{ data: [[["你"], ["好"]]] },
	{ data: { sentences: [{ trans: "你好" }] } },
])("reads alternate single $data", async ({ data }) => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(Response.json(data));
	await expect(translate(request)).resolves.toEqual(["你好"]);
	expect(request.mock.calls[2][0]).toBe(
		"https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=auto&dt=t&tl=zh-CN",
	);
});
it("uses MyMemory even in Google mode after three rate limits", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(Response.json({ responseData: { translatedText: "你好" } }));
	await expect(translate(request)).resolves.toEqual(["你好"]);
	expect(request.mock.calls[3][0]).toContain("api.mymemory.translated.net");
});
it("reports exhausted fallback in Chinese", async () => {
	await expect(translate(async () => limited())).rejects.toThrow(
		"Google 翻译请求过于频繁 (429)，且备用引擎不可用，请切换 AI 精翻",
	);
});
it("does not retry a primary 503 in Google mode", async () => {
	const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
	await expect(translate(request)).rejects.toThrow("503");
	expect(request).toHaveBeenCalledTimes(1);
});

it("keeps multiline clients5 results aligned without new requests", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(
			Response.json([
				["你好", "en"],
				["再见", "en"],
			]),
		);
	await expect(
		translateBatch(
			["Hello", "Bye"],
			{ ...defaults, engine: "google", targetLang: "zh-CN" },
			vi.fn(),
			request,
		),
	).resolves.toEqual(["你好", "再见"]);
	expect(request).toHaveBeenCalledTimes(2);
});
