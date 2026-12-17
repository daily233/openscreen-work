import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { captureFrames, decodeFrames } from "./gdi";
import { defaults } from "./snipCore";
import { engineFor, translateBatch } from "./snipTranslation";
import { cleanLines, worker } from "./winOcr";

vi.mock("node:child_process", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:child_process")>();
	return { ...actual, spawn: vi.fn(actual.spawn) };
});

it("matches exact monitor sizes and preserves BGRA channels", () => {
	const rects = [{ x: -1, y: 0, width: 1, height: 1 }];
	const frame = Buffer.from([1, 0, 0, 0, 1, 0, 0, 0, 255, 0, 0, 255]);
	expect([...decodeFrames(frame, rects)[0].bitmap]).toEqual([255, 0, 0, 255]);
	expect(() => decodeFrames(frame.subarray(0, -1), rects)).toThrow();
});

it("decodes fragmented READY and editing records without waiting for process exit", async () => {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: vi.fn(),
	});
	vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
	const capture = captureFrames("snip-gdi.exe", [{ x: -1, y: 0, width: 1, height: 1 }]);
	expect(spawn).toHaveBeenCalledWith("snip-gdi.exe", ["freeze", "-1", "0", "1", "1"], {
		windowsHide: true,
	});
	const received = vi.fn();
	void capture.frames.then(received);
	child.stdout.write("REA");
	child.stdout.write(Buffer.from([68, 89, 10, 1, 0]));
	expect(await capture.ready).toBe(true);
	expect(received).not.toHaveBeenCalled();
	child.stdout.write(Buffer.from([0, 0, 1, 0, 0, 0, 30, 20, 10, 255]));
	expect((await capture.frames)?.[0].bitmap).toEqual(Buffer.from([30, 20, 10, 255]));
	capture.close();
	capture.close();
	expect(child.stdin.read()?.toString()).toBe("CLOSE\n");
	expect(child.kill).not.toHaveBeenCalled();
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
it("preserves MyMemory fallback alignment without sending model credentials", async () => {
	const request = vi.fn<typeof fetch>().mockRejectedValueOnce(Error("offline"));
	request.mockImplementation(async (url) => {
		const q = new URL(String(url)).searchParams.get("q");
		const translatedText = q === "hello" ? "你好" : "世界";
		return Response.json({ responseData: { translatedText } });
	});
	expect(
		await translateBatch(
			["hello", "world"],
			{ ...defaults, base: "https://example.org", model: "test", key: "secret", engine: "fast" },
			vi.fn(),
			request,
		),
	).toEqual(["你好", "世界"]);
	expect(request).toHaveBeenCalledTimes(3);
	for (const [, options] of request.mock.calls) expect(options?.headers).toBeUndefined();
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
	await run();
	expect(command).toHaveBeenCalledOnce();
	expect(await Promise.all([run("a"), run("b")])).toEqual([[{ text: "a1" }], [{ text: "b2" }]]);
	expect(command).toHaveBeenCalledOnce();
});

it("posts plain lines once and keeps literal markers, numbers and symbols", async () => {
	const response = Response.json([[["[2]甲\n"], ["123\n"], ["!"]]]);
	const request = vi.fn<typeof fetch>().mockResolvedValue(response);
	const lines = ["a", "123", "!"];
	const result = await translateBatch(lines, defaults, vi.fn(), request);
	expect(result).toEqual(["[2]甲", "123", "!"]);
	expect(request).toHaveBeenCalledOnce();
	const [url, options] = request.mock.calls[0];
	expect(url).toBe(
		"https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=zh-CN",
	);
	expect(options?.method).toBe("POST");
	expect(new URLSearchParams(String(options?.body)).get("q")).toBe(lines.join("\n"));
});

it.each(["zh-CN", "zh-TW"] as const)("groups Google sources for %s", async (targetLang) => {
	const lines = ["点击 Settings", "日本語です", "打开 Export", "Hello"];
	const request = vi.fn<typeof fetch>(async (url, options) => {
		const params = new URL(String(url)).searchParams;
		expect(params.get("tl")).toBe(targetLang);
		const input = new URLSearchParams(String(options?.body)).get("q");
		if (params.get("sl") === "en") {
			expect(input).toBe("点击 Settings\n打开 Export");
			return Response.json([[["设置\n导出"]]]);
		}
		expect(params.get("sl")).toBe("auto");
		expect(input).toBe("日本語です\nHello");
		return Response.json([[["日语\n你好"]]]);
	});
	const result = await translateBatch(lines, { ...defaults, targetLang }, vi.fn(), request);
	expect(result).toEqual(["设置", "日语", "导出", "你好"]);
	expect(request).toHaveBeenCalledTimes(2);
});

it.each([6, 4])("limits parallel translations to %i and preserves alignment", async (limit) => {
	const lines = ["a", "", "b", "c", "d", "e", "f", "g"];
	let active = 0;
	let peak = 0;
	const request = vi.fn<typeof fetch>(async (url, options) => {
		const memory = String(url).includes("mymemory.translated.net");
		expect(memory).toBe(limit === 4);
		const params = memory
			? new URL(String(url)).searchParams
			: new URLSearchParams(String(options?.body));
		const text = "!" + params.get("q");
		peak = Math.max(peak, ++active);
		await Promise.resolve();
		active--;
		return memory
			? Response.json({ responseData: { translatedText: text } })
			: Response.json([[[text]]]);
	});
	request.mockResolvedValueOnce(
		limit === 6 ? Response.json([[["merged"]]]) : new Response(null, { status: 503 }),
	);
	const result = await translateBatch(lines, defaults, vi.fn(), request);
	expect(result).toEqual(lines.map((line) => (line ? "!" + line : "")));
	expect(request).toHaveBeenCalledTimes(8);
	expect(peak).toBe(limit);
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
	[undefined, "Simplified Chinese"],
	["zh-CN", "Simplified Chinese"],
	["zh-TW", "Traditional Chinese"],
	["en", "English"],
	["ja", "Japanese"],
	["ko", "Korean"],
] as const)("routes mixed text to %s", async (targetLang, name) => {
	const config = { ...defaults, targetLang };
	const lines = ["Open 文件 日本語です"];
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
		.mockResolvedValueOnce(Response.json({ responseData: { translatedText: "ok" } }))
		.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "[1] ok" } }] }));
	await translateBatch(lines, config, vi.fn(), request);
	const calls = request.mock.calls;
	const query = (i: number) => new URL(String(calls[i][0])).searchParams;
	expect(query(0).get("tl")).toBe(targetLang ?? "zh-CN");
	expect(query(1).get("langpair")?.split("|")[1]).toBe(targetLang ?? "zh-CN");
	await translateBatch(
		lines,
		{ ...config, base: "https://example.org", model: "test" },
		vi.fn(),
		request,
	);
	expect(calls[2][1]?.body).toContain(
		"Translate every numbered line into " + name + " regardless of the source language",
	);
});
