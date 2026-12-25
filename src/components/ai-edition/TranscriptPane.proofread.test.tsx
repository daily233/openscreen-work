// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { getStoredCaptionTrack } from "@/lib/ai-edition/captions";
import type { AxcutAsset, AxcutClip, AxcutTranscript } from "@/lib/ai-edition/schema";
import { createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { resetTranscriptProofreadStore } from "@/lib/ai-edition/store/transcriptProofreadStore";
import type {
	AiEditionTranscriptProofreadProgress,
	AiEditionTranscriptProofreadResult,
} from "@/native/contracts";
import { TranscriptPane } from "./RightPanes";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
const transcriptProofread = vi.hoisted(() => vi.fn());
const transcriptProofreadCancel = vi.hoisted(() => vi.fn());
vi.mock("@/native/client", () => ({
	nativeBridgeClient: {
		aiEdition: { transcriptProofread, transcriptProofreadCancel },
	},
}));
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

function mount(firstWord = "简", seed = false) {
	const onSeek = vi.fn(),
		onCorrectWords = vi.fn(),
		onRevertAll = vi.fn();
	const transcript: AxcutTranscript = {
		assetId: "asset_1",
		language: "zh",
		words: [firstWord, "易", "简", "易"].map((text, i) => ({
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
	if (seed) {
		const doc = createEmptyDocument({ title: "Test", projectId: "p1" });
		useProjectStore.setState({
			document: {
				...doc,
				assets: [ASSET],
				timeline: { ...doc.timeline, clips: CLIPS },
				transcripts: [transcript],
			},
		});
		vi.spyOn(useProjectStore.getState(), "saveDocument").mockResolvedValue(true);
	}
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
				onRetranscribe={vi.fn()}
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
	vi.restoreAllMocks();
	useProjectStore.getState().clear();
	resetTranscriptProofreadStore();
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});
it("seeks in timeline time, cancels a draft and commits the next sentence once", () => {
	const { onSeek, onCorrectWords } = mount();
	fireEvent.click(screen.getByRole("button", { name: "Proofread sentences" }));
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
	fireEvent.keyDown(screen.getByRole("button", { name: "Edit words" }), {
		ctrlKey: true,
		key: "f",
	});
	fireEvent.change(screen.getByPlaceholderText("Find"), {
		target: { value: "简易" },
	});
	fireEvent.click(screen.getByLabelText("Next match"));
	expect(onSeek).toHaveBeenCalledWith(14);
	fireEvent.change(screen.getByPlaceholderText("Replace with"), {
		target: { value: "剪辑" },
	});
	fireEvent.click(screen.getByText("Replace all"));
	expect(onCorrectWords).toHaveBeenCalledTimes(1);
	expect(onCorrectWords.mock.calls[0][0]).toHaveLength(4);
	fireEvent.click(screen.getByText("Revert all"));
	expect(onRevertAll).toHaveBeenCalledWith(["asset_1"]);
});
it("shows accessible icon controls without hotwords", () => {
	mount();
	for (const name of [
		"AI proofread",
		"Re-transcribe",
		"Captions",
		"Edit words",
		"Proofread sentences",
	]) {
		const button = screen.getByRole("button", { name });
		expect(button).not.toHaveAttribute("title");
		expect(button.textContent).toBe("");
	}
	expect(screen.queryByText(/hotwords/i)).toBeNull();
	expect(screen.queryByLabelText(/hotwords/i)).toBeNull();
});

function pendingRun() {
	let finish!: (result: AiEditionTranscriptProofreadResult) => void;
	transcriptProofread.mockReturnValueOnce(
		new Promise<AiEditionTranscriptProofreadResult>((resolve) => {
			finish = resolve;
		}),
	);
	mount();
	fireEvent.click(screen.getByRole("button", { name: "Proofread sentences" }));
	fireEvent.click(screen.getByRole("button", { name: "AI proofread" }));
	const input = transcriptProofread.mock.calls[0][0];
	expect(input).not.toHaveProperty("hotwords");
	return { finish, runId: input.runId };
}
const usage = { inputTokens: 10, outputTokens: 2, totalTokens: 12 };
it("retains progress, mode, completed review and checkbox state across pane switches", async () => {
	let report!: (event: AiEditionTranscriptProofreadProgress) => void;
	vi.stubGlobal("electronAPI", {
		onAiEditionProofreadProgress: (callback: typeof report) => {
			report = callback;
			return vi.fn();
		},
	});
	const { runId, finish } = pendingRun();
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
	cleanup();
	report({
		runId,
		completedBatches: 1,
		totalBatches: 2,
		completedSegments: 20,
		totalSegments: 40,
		usage,
	});
	mount();
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
	expect(screen.getByText(/12 tokens/)).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Proofread sentences" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	cleanup();
	await act(async () =>
		finish({
			success: true,
			segments: { "asset_1::s": "建议建议" },
			usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
		}),
	);
	mount();
	fireEvent.click(screen.getByLabelText(/建议建议/));
	cleanup();
	mount();
	expect(screen.getByLabelText(/建议建议/)).not.toBeChecked();
	expect(screen.getByText(/25 tokens/)).toBeInTheDocument();
	expect(transcriptProofread).toHaveBeenCalledTimes(1);
});
it("invalidates an active run when the source changes while away", async () => {
	const { runId, finish } = pendingRun();
	cleanup();
	expect(transcriptProofreadCancel).not.toHaveBeenCalled();
	mount("剪");
	expect(transcriptProofreadCancel).toHaveBeenCalledWith(runId);
	await act(async () => finish({ success: true, segments: { "asset_1::s": "建议建议" } }));
	expect(screen.queryByText("建议建议")).toBeNull();
	expect(screen.queryByRole("progressbar")).toBeNull();
});
it("cancels only the active run and ignores its late result", async () => {
	const { runId, finish } = pendingRun();
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect(transcriptProofreadCancel).toHaveBeenCalledWith(runId);
	expect(screen.queryByRole("progressbar")).toBeNull();
	await act(async () => finish({ success: true, segments: { "asset_1::s": "建议建议" } }));
	expect(screen.queryByText("建议建议")).toBeNull();
});
it.each([
	[true, "No obvious typos found"],
	[false, "Offline"],
] as const)("persists a dismissible outcome for success=%s", async (success, label) => {
	const { finish } = pendingRun();
	await act(async () =>
		finish({
			success,
			segments: {},
			usage,
			error: success ? undefined : label,
		}),
	);
	cleanup();
	mount();
	expect(screen.getByText(label)).toBeInTheDocument();
	expect(screen.getByText(/12 tokens/)).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
	expect(screen.queryByText(label)).toBeNull();
});

it("reviews current text, seeks and applies checked edits as one gesture", async () => {
	transcriptProofread.mockResolvedValueOnce({
		success: true,
		segments: { "asset_1::s": "建议建议" },
	});
	const { onSeek, onCorrectWords } = mount();
	fireEvent.click(screen.getByRole("button", { name: "AI proofread" }));
	await screen.findByText("建议建议");
	expect(transcriptProofread).toHaveBeenCalledWith(
		expect.objectContaining({
			segments: [{ id: "asset_1::s", text: "简易简易" }],
		}),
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

it("edits the projected cards, splits, merges, adjusts timing and resets", () => {
	mount("简", true);
	const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
	const track = () => getStoredCaptionTrack(useProjectStore.getState().document)?.items;
	click("Proofread sentences");
	const box = screen.getByDisplayValue("简易简易") as HTMLTextAreaElement;
	fireEvent.change(box, { target: { value: "今天天晴" } });
	fireEvent.blur(box);
	expect(track()?.[0].text).toBe("今天天晴");
	box.setSelectionRange(1, 1);
	fireEvent.keyDown(box, { key: "Enter" });
	expect(track()?.[0].endMs).toBe(13000);
	expect(track()?.[1].text).toBe("天天晴");
	click("Merge with previous");
	click("Adjust timing");
	const start = screen.getByLabelText("Start (s)");
	fireEvent.change(start, { target: { value: "12.4" } });
	fireEvent.blur(start);
	expect(track()?.[0].startMs).toBe(12400);
	click("Delete caption");
	expect(track()).toHaveLength(0);
	click("Add caption");
	const added = screen.getByDisplayValue("New caption");
	expect(added).toHaveFocus();
	fireEvent.change(added, { target: { value: " " } });
	expect(track()).toHaveLength(0);
	click("Add caption");
	fireEvent.keyDown(screen.getByDisplayValue("New caption"), {
		key: "Backspace",
		target: { value: "" },
	});
	expect(track()).toHaveLength(0);
	click("Reset auto-layout");
	expect(screen.getByDisplayValue("简易简易")).toBeInTheDocument();
});

it("blanks every source token when deleting a fallback sentence", () => {
	const { onCorrectWords } = mount();
	fireEvent.click(screen.getByRole("button", { name: "Proofread sentences" }));
	fireEvent.click(screen.getByRole("button", { name: "Delete caption" }));
	expect(onCorrectWords).toHaveBeenCalledWith(
		["0", "1", "2", "3"].map((wordId) => ({ wordId, assetId: "asset_1", text: "" })),
	);
});
