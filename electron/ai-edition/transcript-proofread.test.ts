import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	AiEditionService,
	type AiEditionServiceOptions,
} from "../native-bridge/services/aiEditionService";
import { parseProofreadReply, proofreadTranscriptSegments } from "./transcript-proofread";

const { create, invoke } = vi.hoisted(() => ({ create: vi.fn(), invoke: vi.fn() }));
vi.mock("./deep-agent/chat-model", () => ({
	createOpenScreenChatModel: create,
	messageContentToText: (s: string) => s,
}));
const options = {
	provider: "openai-compatible",
	model: "test",
	apiKey: "key",
	segments: [
		{ id: "a", text: "歌词" },
		{ id: "b", text: "hello" },
	],
};
beforeEach(() => {
	create.mockReset().mockResolvedValue({ invoke });
	invoke.mockReset();
});
describe("parseProofreadReply", () => {
	it("unwraps fences and prose", () => {
		const json = '[{"id":"a","text":" 你 "}]';
		for (const value of [
			json,
			"Here: " + json + " done",
			"\x60\x60\x60json\n" + json + "\n\x60\x60\x60",
		])
			expect(parseProofreadReply(value)).toEqual({ a: "你" });
	});
	it("rejects malformed entries", () => {
		expect(parseProofreadReply('[null,{},{"id":"a","text":" "},{"id":"b","text":42}]')).toEqual({});
	});
});
describe("proofreadTranscriptSegments", () => {
	it("filters hallucinations and accepts partial results", async () => {
		invoke.mockResolvedValue({ content: '[{"id":"a","text":"歌辞"},{"id":"x","text":"extra"}]' });
		expect(await proofreadTranscriptSegments(options)).toEqual({
			success: true,
			segments: { a: "歌辞" },
		});
	});
	it("reuses the model and passes language and hotwords with every batch", async () => {
		invoke
			.mockResolvedValueOnce({ content: '[{"id":"a","text":"歌词"},{"id":"b","text":"wrong"}]' })
			.mockResolvedValueOnce({ content: '[{"id":"b","text":"Hello!"}]' });
		expect(
			await proofreadTranscriptSegments({
				...options,
				batchSize: 1,
				hotwords: "星空, OpenScreen",
				sourceLanguage: "zh",
			}),
		).toEqual({ success: true, segments: { a: "歌词", b: "Hello!" } });
		expect(create).toHaveBeenCalledTimes(1);
		expect(invoke).toHaveBeenCalledTimes(2);
		invoke.mock.calls.forEach(([messages], i) => {
			expect(messages[0].content).toContain("华语歌曲歌词");
			expect(messages[1].content).toContain("星空, OpenScreen");
			expect(messages[1].content).toContain("zh");
			expect(messages[1].content).toContain(JSON.stringify([options.segments[i]]));
		});
	});
	it("returns completed batches on failure", async () => {
		invoke
			.mockResolvedValueOnce({ content: '[{"id":"a","text":"歌词"}]' })
			.mockRejectedValueOnce(new Error("offline"));
		expect(await proofreadTranscriptSegments({ ...options, batchSize: 1 })).toEqual({
			success: false,
			error: "offline",
			segments: { a: "歌词" },
		});
	});
	it.each([
		"",
		"oops",
		'[{"id":"unknown","text":"extra"}]',
	])("reports unusable replies %s", async (content) => {
		invoke.mockResolvedValue({ content });
		expect(await proofreadTranscriptSegments(options)).toMatchObject({
			success: false,
			segments: {},
		});
	});
	it("avoids blank requests", async () => {
		expect(
			await proofreadTranscriptSegments({ ...options, segments: [{ id: "a", text: " " }] }),
		).toEqual({ success: true, segments: {} });
		expect(create).not.toHaveBeenCalled();
	});
	it("reports model setup errors and cancellation", async () => {
		create.mockRejectedValueOnce(new Error("setup"));
		expect((await proofreadTranscriptSegments(options)).error).toBe("setup");
		const controller = new AbortController();
		controller.abort();
		expect(
			(await proofreadTranscriptSegments({ ...options, signal: controller.signal })).success,
		).toBe(false);
		expect(invoke).not.toHaveBeenCalled();
	});
});

const { readFile, decryptString } = vi.hoisted(() => ({
	readFile: vi.fn(),
	decryptString: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({ readFile }));
vi.mock("electron", () => ({ app: { getPath: () => "userData" }, safeStorage: { decryptString } }));
function service(config: unknown = null) {
	return new AiEditionService({
		llmConfig: () => ({ getConfig: () => config, getCredential: () => ({ value: "primary" }) }),
	} as unknown as AiEditionServiceOptions);
}
describe("proofreading provider selection", () => {
	it("uses AI Edition credentials first", async () => {
		readFile.mockClear();
		invoke.mockResolvedValue({ content: JSON.stringify(options.segments) });
		await service({ provider: "openai", model: "preferred" }).transcriptProofread({
			segments: options.segments,
		});
		expect(readFile).not.toHaveBeenCalled();
		expect(create).toHaveBeenCalledWith(
			expect.objectContaining({ model: "preferred", apiKey: "primary" }),
		);
	});
	it("decrypts the screenshot key only in the main process", async () => {
		readFile.mockResolvedValueOnce(
			JSON.stringify({ base: "https://example.org/v1", model: "fallback", key: "YWJj" }),
		);
		decryptString.mockReturnValueOnce("secret");
		invoke.mockResolvedValue({ content: JSON.stringify(options.segments) });
		const result = await service().transcriptProofread({ segments: options.segments });
		expect(decryptString).toHaveBeenCalledWith(Buffer.from("abc"));
		expect(create).toHaveBeenCalledWith(
			expect.objectContaining({
				provider: "openai-compatible",
				baseUrl: "https://example.org/v1",
				model: "fallback",
				apiKey: "secret",
			}),
		);
		expect(result).toEqual({ success: true, segments: { a: "歌词", b: "hello" } });
	});
	it("explains missing settings", async () => {
		readFile.mockRejectedValueOnce(new Error("missing"));
		expect(await service().transcriptProofread({ segments: options.segments })).toEqual({
			success: false,
			segments: {},
			error: "请先在 AI 设置或截屏设置中配置 AI 模型接口",
		});
		expect(create).not.toHaveBeenCalled();
	});
});
