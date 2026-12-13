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
	const request = vi.fn<typeof fetch>().mockResolvedValue(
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
	expect(request).toHaveBeenCalledTimes(1);
	expect(request.mock.calls[0][1]?.headers).toBeUndefined();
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
