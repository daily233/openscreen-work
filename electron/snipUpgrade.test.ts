import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { captureFrames, decodeFrames } from "./gdi";
import { defaults } from "./snipCore";
import { engineFor, translateBatch } from "./snipTranslation";
import { cleanLines, worker } from "./winOcr";

it("matches exact monitor sizes, preserves channels and falls back without a helper", async () => {
	const rects = [{ x: -1, y: 0, width: 1, height: 1 }];
	const frame = Buffer.from([1, 0, 0, 0, 1, 0, 0, 0, 255, 0, 0, 255]);
	expect([...decodeFrames(frame, rects)[0].rgba]).toEqual([255, 0, 0, 255]);
	expect(() => decodeFrames(frame.subarray(0, -1), rects)).toThrow();
	expect(await captureFrames(undefined, rects)).toBeUndefined();
});
it("keeps normalized boxes and code spaces", () => {
	const box = { x: 0.1, y: 0.2, width: 0.4, height: 0.1 };
	expect(cleanLines([{ text: "中 文 字 const x", box }])).toEqual([
		{ text: "中文字 const x", box },
	]);
	expect(() => cleanLines(null)).toThrow();
});
it("streams split SSE lines in a single numbered batch", async () => {
	const config = { ...defaults, base: "https://example.org", model: "test" };
	expect(engineFor(defaults)).toBe("fast");
	expect(engineFor(config)).toBe("ai");
	expect(engineFor({ ...config, engine: "fast" })).toBe("fast");
	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(new TextEncoder().encode(": ping\ndata: keepalive\n"));
			for (const content of ["[1] 你", "好\n[2] 世界"]) {
				const bytes = new TextEncoder().encode(
					"data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\r\n\r\n",
				);
				controller.enqueue(bytes.slice(0, 12));
				controller.enqueue(bytes.slice(12));
			}
			controller.close();
		},
	});
	const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream));
	const update = vi.fn();
	expect(await translateBatch(["hello", "world"], config, update, request)).toEqual([
		"你好",
		"世界",
	]);
	expect(update).toHaveBeenCalledWith(["你", ""]);
	expect(request).toHaveBeenCalledTimes(1);
});
it("maps a reordered fast response without sending model credentials", async () => {
	const request = vi.fn<typeof fetch>().mockRejectedValueOnce(Error("offline"));
	request.mockResolvedValue(
		Response.json([
			[
				["【2】世界", null],
				["[1]你好", null],
			],
		]),
	);
	expect(
		await translateBatch(
			["hello", "world"],
			{ ...defaults, base: "https://example.org", model: "test", key: "secret", engine: "fast" },
			vi.fn(),
			request,
		),
	).toEqual(["你好", "世界"]);
	expect(request).toHaveBeenCalledTimes(2);
	expect(request.mock.calls[1][1]?.headers).toBeUndefined();
});
it("queues OCR requests on one warm process", async () => {
	const command = vi.fn(() => [
		process.execPath,
		"-e",
		`
const reader=require("node:readline").createInterface({input:process.stdin});
let count=0;
reader.on("line",line=>{
 console.log(JSON.stringify([{text:JSON.parse(line)+ ++count}]));
 if(count===2)process.stdin.destroy();
});
`,
	]);
	const run = worker(command);
	expect(await Promise.all([run("a"), run("b")])).toEqual([[{ text: "a1" }], [{ text: "b2" }]]);
	expect(command).toHaveBeenCalledOnce();
});

it("maps Edge arrays literally, caches tokens and refreshes on 401", async () => {
	const result = () =>
		Response.json([{ translations: [{ text: "[2]甲" }] }, { translations: [{ text: "乙" }] }]);
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response("first"))
		.mockResolvedValueOnce(result())
		.mockResolvedValueOnce(new Response(null, { status: 401 }))
		.mockResolvedValueOnce(new Response("second"))
		.mockResolvedValueOnce(result());
	for (let i = 0; i < 2; i++) {
		expect(await translateBatch(["a", "b"], defaults, vi.fn(), request)).toEqual(["[2]甲", "乙"]);
	}
	expect(request.mock.calls[1][0]).toContain("to=zh-Hans");
	expect(request.mock.calls[1][1]?.body).toBe(JSON.stringify([{ Text: "a" }, { Text: "b" }]));
	expect(request.mock.calls[4][1]?.headers).toMatchObject({ Authorization: "Bearer second" });
});

it("falls back to MyMemory after incomplete Edge results and Google failure", async () => {
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response("token"))
		.mockResolvedValueOnce(Response.json([]))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
		.mockResolvedValueOnce(Response.json({ responseData: { translatedText: "hello" } }));
	expect(await translateBatch(["你好"], defaults, vi.fn(), request)).toEqual(["hello"]);
	expect(request.mock.calls[2][0]).toContain("googleapis.com");
	expect(request.mock.calls[3][0]).toContain("mymemory.translated.net");
});

it("reads plain AI JSON and reports streaming and HTTP errors", async () => {
	const config = { ...defaults, base: "https://example.org", model: "test" };
	const run = (response: Response) => translateBatch(["hi"], config, vi.fn(), async () => response);
	expect(await run(Response.json({ choices: [{ message: { content: "你好" } }] }))).toEqual([
		"你好",
	]);
	await expect(run(new Response('data: {"error":{"message":"quota"}}'))).rejects.toThrow("quota");
	await expect(run(new Response("busy", { status: 503 }))).rejects.toThrow("503 busy");
});

it("highlights the collapsed grip on both axes", () => {
	const css = readFileSync("src/components/launch/LaunchWindow.module.css", "utf8");
	expect(css).toContain(".hudGrip {\n\twidth: 116px;\n\theight: 8px;");
	expect(css).toContain(".hudGrip {\n\theight: 116px;\n\twidth: 8px;");
	expect(css).toContain("inset 0 0 0 1px #ddfff0cc, 0 0 6px #34d39966");
});

it.each([
	[undefined, "zh-Hans", "Simplified Chinese"],
	["zh-CN", "zh-Hans", "Simplified Chinese"],
	["zh-TW", "zh-Hant", "Traditional Chinese"],
	["en", "en", "English"],
	["ja", "ja", "Japanese"],
	["ko", "ko", "Korean"],
] as const)("routes mixed text to %s", async (targetLang, edge, name) => {
	const config = { ...defaults, targetLang };
	const lines = ["Open 文件 日本語です"];
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response("token"))
		.mockResolvedValueOnce(Response.json([]))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
		.mockResolvedValueOnce(Response.json({ responseData: { translatedText: "ok" } }))
		.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "[1] ok" } }] }));
	await translateBatch(lines, config, vi.fn(), request);
	const calls = request.mock.calls;
	const query = (i: number) => new URL(String(calls[i][0])).searchParams;
	expect(query(1).get("to")).toBe(edge);
	expect(query(2).get("tl")).toBe(targetLang ?? "zh-CN");
	expect(query(3).get("langpair")?.split("|")[1]).toBe(targetLang ?? "zh-CN");
	await translateBatch(
		lines,
		{ ...config, base: "https://example.org", model: "test" },
		vi.fn(),
		request,
	);
	expect(calls[4][1]?.body).toContain(
		"Translate every numbered line into " + name + " regardless of the source language",
	);
});
