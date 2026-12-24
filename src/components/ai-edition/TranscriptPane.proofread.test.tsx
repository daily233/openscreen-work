// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import type { AxcutAsset, AxcutClip, AxcutTranscript } from "@/lib/ai-edition/schema";
import { TranscriptPane } from "./RightPanes";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
const transcriptProofread = vi.hoisted(() => vi.fn());
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: { transcriptProofread } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ASSET: AxcutAsset = {
	id: "asset_1",
	kind: "video",
	label: "recording.mp4",
	originalPath: "/rec.mp4",
	durationSec: 12,
	cameraTrack: null,
};

const CLIPS: AxcutClip[] = [
	{
		id: "clip_1",
		assetId: "asset_1",
		sourceStartSec: 0,
		sourceEndSec: 12,
		timelineStartSec: 12,
		timelineEndSec: 24,
		wordRefs: [],
		origin: "user",
		reason: "",
	},
];

function mount() {
	const onSeek = vi.fn(),
		onCorrectWords = vi.fn(),
		onRevertAll = vi.fn();
	const transcript: AxcutTranscript = {
		assetId: "asset_1",
		language: "zh",
		words: ["简", "易", "简", "易"].map((text, i) => ({
			text,
			id: String(i),
			segmentId: "s",
			startSec: i,
			endSec: i + 1,
		})),
		segments: [
			{
				id: "s",
				kind: "speech",
				text: "简易简易",
				wordIds: ["0", "1", "2", "3"],
				startSec: 0,
				endSec: 4,
			},
		],
	};
	transcript.words[0].originalText = "剪";
	transcript.words[0].source = "user";
	render(
		<I18nProvider>
			<TranscriptPane
				clips={CLIPS}
				audioTracks={[]}
				assets={[ASSET]}
				transcripts={[transcript]}
				trimRanges={[]}
				busyAssetIds={[]}
				onSeek={onSeek}
				onCorrectWords={onCorrectWords}
				onRevertAll={onRevertAll}
				onTrimTimelineSpan={vi.fn()}
				onRemoveTrimRanges={vi.fn()}
				onTranscribe={vi.fn()}
				canTranscribe
				isTranscribing={false}
				onSetWordText={vi.fn()}
				onInsertWord={vi.fn()}
				onRemoveWords={vi.fn()}
			/>
		</I18nProvider>,
	);
	return { onSeek, onCorrectWords, onRevertAll };
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});
it("seeks in timeline time, cancels a draft and commits the next sentence once", () => {
	const { onSeek, onCorrectWords } = mount();
	fireEvent.click(screen.getByText("Proofread sentences"));
	fireEvent.click(screen.getByText("00:12"));
	expect(onSeek).toHaveBeenCalledWith(12);
	const box = screen.getByDisplayValue("简易简易");
	box.focus();
	fireEvent.change(box, { target: { value: "discard" } });
	fireEvent.keyDown(box, { key: "Escape" });
	expect(onCorrectWords).not.toHaveBeenCalled();
	expect(box).toHaveValue("简易简易");
	box.focus();
	fireEvent.change(box, { target: { value: "简易剪辑" } });
	fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
	expect(onCorrectWords).toHaveBeenCalledTimes(1);
	expect(onCorrectWords.mock.calls[0][0]).toHaveLength(2);
	fireEvent.click(screen.getByText("Revert"));
	expect(onCorrectWords).toHaveBeenLastCalledWith([
		{ assetId: "asset_1", wordId: "0", text: "剪" },
	]);
});
it("navigates matches and submits all replacements together", () => {
	const { onSeek, onCorrectWords, onRevertAll } = mount();
	fireEvent.keyDown(screen.getByText("Edit words"), { ctrlKey: true, key: "f" });
	fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "简易" } });
	fireEvent.click(screen.getByLabelText("Next match"));
	expect(onSeek).toHaveBeenCalledWith(14);
	fireEvent.change(screen.getByPlaceholderText("Replace with"), { target: { value: "剪辑" } });
	fireEvent.click(screen.getByText("Replace all"));
	expect(onCorrectWords).toHaveBeenCalledTimes(1);
	expect(onCorrectWords.mock.calls[0][0]).toHaveLength(4);
	fireEvent.click(screen.getByText("Revert all"));
	expect(onRevertAll).toHaveBeenCalledWith(["asset_1"]);
});
it("saves only the hotwords patch on blur", async () => {
	const setSettings = vi.fn().mockResolvedValue({});
	vi.stubGlobal("electronAPI", {
		stt: { getSettings: async () => ({ hotwords: "one" }), setSettings },
	});
	mount();
	fireEvent.click(screen.getByText("Hotwords"));
	const input = await screen.findByDisplayValue("one");
	fireEvent.change(input, { target: { value: "two" } });
	fireEvent.blur(input);
	expect(setSettings).toHaveBeenCalledWith({ hotwords: "two" });
});

it("reviews current text, seeks and applies checked edits as one gesture", async () => {
	transcriptProofread.mockResolvedValueOnce({
		success: true,
		segments: { "asset_1::s": "建议建议" },
	});
	const { onSeek, onCorrectWords } = mount();
	fireEvent.click(screen.getByText("AI proofread"));
	await screen.findByText("建议建议");
	expect(transcriptProofread).toHaveBeenCalledWith(
		expect.objectContaining({ segments: [{ id: "asset_1::s", text: "简易简易" }] }),
	);
	fireEvent.click(screen.getByText("0:12.0"));
	expect(onSeek).toHaveBeenCalledWith(12);
	const check = screen.getByLabelText(/建议建议/);
	fireEvent.click(check);
	expect(screen.getByText("Apply selected (0)")).toBeDisabled();
	expect(onCorrectWords).not.toHaveBeenCalled();
	fireEvent.click(check);
	fireEvent.click(screen.getByText("Apply selected (1)"));
	expect(onCorrectWords).toHaveBeenCalledTimes(1);
	expect(onCorrectWords.mock.calls[0][0]).toHaveLength(4);
	expect(screen.queryByText("AI suggestions")).toBeNull();
});
