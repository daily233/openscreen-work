// @vitest-environment jsdom
// The transcript pane's empty state is what a user meets before any transcript
// exists — and, since transcription now runs by itself in the background, it is
// also where they wait for one. These assertions pin the three answers it has
// to give: "it's coming", "here's the button", and "this media has no audio, so
// there is nothing to press".

import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import type { AxcutAsset, AxcutClip, AxcutTranscript } from "@/lib/ai-edition/schema";
import type { TranscriptGateReason } from "@/lib/ai-edition/transcription/status";
import { TranscriptPane } from "./RightPanes";

vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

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
		timelineStartSec: 0,
		timelineEndSec: 12,
		wordRefs: [],
		origin: "user",
		reason: "",
	},
];

function renderPane(
	overrides: {
		isTranscribing?: boolean;
		onRetranscribe?: (assetIds: readonly string[]) => void;
		busyAssetIds?: string[];
		transcripts?: AxcutTranscript[];
		blocked?: { reason: TranscriptGateReason; message?: string };
	} = {},
) {
	return render(
		<I18nProvider>
			<TranscriptPane
				clips={CLIPS}
				audioTracks={[]}
				transcripts={overrides.transcripts ?? []}
				assets={[ASSET]}
				onRetranscribe={overrides.onRetranscribe}
				trimRanges={[]}
				busyAssetIds={overrides.busyAssetIds ?? []}
				onSeek={vi.fn()}
				onTrimTimelineSpan={vi.fn()}
				onRemoveTrimRanges={vi.fn()}
				onSetWordText={vi.fn()}
				onInsertWord={vi.fn()}
				onRemoveWords={vi.fn()}
				onTranscribe={vi.fn()}
				canTranscribe
				isTranscribing={overrides.isTranscribing ?? false}
				blocked={overrides.blocked}
			/>
		</I18nProvider>,
	);
}

afterEach(() => {
	cleanup();
});

describe("transcript pane gating", () => {
	it("re-transcribes the populated lane and disables the action while its asset is busy", () => {
		const onRetranscribe = vi.fn();
		const transcript: AxcutTranscript = {
			assetId: ASSET.id,
			language: "en",
			words: [{ id: "w_1", segmentId: "seg_1", text: "hello", startSec: 0.2, endSec: 0.6 }],
			segments: [
				{ id: "seg_1", kind: "speech", startSec: 0, endSec: 1, text: "hello", wordIds: ["w_1"] },
			],
		};
		const props = { onRetranscribe, transcripts: [transcript] };
		const view = renderPane(props);
		const button = () => screen.getByRole("button", { name: "Re-transcribe" });
		fireEvent.click(button());
		expect(onRetranscribe).toHaveBeenCalledWith(["asset_1"]);
		view.unmount();

		renderPane({ ...props, busyAssetIds: [ASSET.id] });
		expect(button()).toBeDisabled();
	});

	it("offers the button while nothing has been attempted", () => {
		renderPane();
		expect(screen.getByRole("button", { name: "Transcribe now" })).toBeEnabled();
	});

	it("shows the background run in progress instead of an idle button", () => {
		renderPane({ isTranscribing: true });
		const button = screen.getByRole("button", { name: "Starting speech model" });
		expect(button).toBeDisabled();
		expect(screen.queryByRole("button", { name: "Transcribing…" })).toBeNull();
	});

	it("disables the button when the timeline's media have no audio track, and says why", () => {
		renderPane({ blocked: { reason: "no-audio" } });
		expect(screen.getByRole("button", { name: "Transcribe now" })).toBeDisabled();
		expect(screen.getByText("This media has no audio track")).toBeInTheDocument();
	});

	it("keeps the retry available after a transient failure, and surfaces the engine message", () => {
		renderPane({ blocked: { reason: "failed", message: "whisper-server exited" } });
		expect(screen.getByRole("button", { name: "Transcribe now" })).toBeEnabled();
		expect(screen.getByText("whisper-server exited")).toBeInTheDocument();
	});
});
