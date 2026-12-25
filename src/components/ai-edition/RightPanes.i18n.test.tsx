// @vitest-environment jsdom
// Guards the right-rail settings panes against untranslated strings creeping
// back in: every pane used to hardcode its English labels (title, tabs, slider
// labels, help popover), so switching the app locale left the whole inspector
// in English. These render each pane under a non-English locale and assert the
// localized text is what actually reaches the DOM.

import "@testing-library/jest-dom";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { LOCALE_STORAGE_KEY } from "@/i18n/config";
import { CursorPane, LayoutPane, TranscriptPane, VideoEffectsPane } from "./RightPanes";

function renderIn(locale: string, ui: ReactElement) {
	localStorage.setItem(LOCALE_STORAGE_KEY, locale);
	return render(<I18nProvider>{ui}</I18nProvider>);
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe("right-rail panes are localized", () => {
	it("renders the background section of the effects pane in Simplified Chinese", () => {
		// Background stopped being its own pane when the two facets merged; it is a section
		// of the effects pane now, so the same strings must survive under the new heading.
		renderIn("zh-CN", <VideoEffectsPane />);
		expect(screen.getByRole("heading", { name: "画面合成" })).toBeInTheDocument();
		expect(screen.getByText("背景")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "帮助" })).not.toBeInTheDocument();
	});

	it("renders the background picker in Simplified Chinese", () => {
		renderIn("zh-CN", <VideoEffectsPane />);
		expect(screen.getByRole("button", { name: "上传自定义" })).toBeInTheDocument();
		// wallpaper swatches interpolate their index through the catalog
		expect(screen.getByRole("button", { name: "背景 1" })).toBeInTheDocument();
	});

	it("renders the video-effects pane in Japanese", () => {
		renderIn("ja-JP", <VideoEffectsPane />);
		expect(screen.getByRole("heading", { name: "コンポジション" })).toBeInTheDocument();
		expect(screen.getByText("モーションブラー")).toBeInTheDocument();
		expect(screen.getByText("影")).toBeInTheDocument();
		// the merged pane's own section headers
		expect(screen.getByText("フレーム")).toBeInTheDocument();
		expect(screen.getByText("モーション")).toBeInTheDocument();
	});

	it("renders the layout pane in Japanese", () => {
		renderIn("ja-JP", <LayoutPane />);
		expect(screen.getByRole("heading", { name: "カメラレイアウト" })).toBeInTheDocument();
		// the preset tiles are named from the shared layout.* catalog
		expect(screen.getByRole("button", { name: "ピクチャーインピクチャ" })).toBeInTheDocument();
	});

	it("renders the cursor pane in Simplified Chinese", () => {
		renderIn("zh-CN", <CursorPane />);
		expect(screen.getByRole("heading", { name: "光标" })).toBeInTheDocument();
		expect(screen.getByText("平滑")).toBeInTheDocument();
		expect(screen.getByText("点击弹跳")).toBeInTheDocument();
		expect(screen.getByText("闲置时隐藏")).toBeInTheDocument();
		expect(screen.getByText("3D 光标")).toBeInTheDocument();
	});

	it("renders the cursor pane in Japanese", () => {
		renderIn("ja-JP", <CursorPane />);
		expect(screen.getByRole("heading", { name: "カーソル" })).toBeInTheDocument();
		expect(screen.getByText("スムージング")).toBeInTheDocument();
		expect(screen.getByText("クリックバウンス")).toBeInTheDocument();
		expect(screen.getByText("非アクティブ時に非表示")).toBeInTheDocument();
	});

	it("falls back to English when the locale is English", () => {
		renderIn("en", <VideoEffectsPane />);
		expect(screen.getByRole("heading", { name: "Composition" })).toBeInTheDocument();
		expect(screen.getByText("Blur background")).toBeInTheDocument();
	});

	it("renders the transcript pane title in Simplified Chinese", () => {
		const noop = () => {
			/* noop */
		};
		renderIn(
			"zh-CN",
			<TranscriptPane
				clips={[]}
				audioTracks={[]}
				transcripts={[]}
				assets={[]}
				trimRanges={[]}
				busyAssetIds={[]}
				onSeek={noop}
				onTrimTimelineSpan={noop}
				onRemoveTrimRanges={noop}
				onSetWordText={noop}
				onInsertWord={noop}
				onRemoveWords={noop}
				onTranscribe={noop}
				canTranscribe={false}
				isTranscribing={false}
			/>,
		);
		expect(screen.getByRole("heading", { name: "转录" })).toBeInTheDocument();
	});

	it("renders the transcript pane title as 'Transcript' in English", () => {
		const noop = () => {
			/* noop */
		};
		renderIn(
			"en",
			<TranscriptPane
				clips={[]}
				audioTracks={[]}
				transcripts={[]}
				assets={[]}
				trimRanges={[]}
				busyAssetIds={[]}
				onSeek={noop}
				onTrimTimelineSpan={noop}
				onRemoveTrimRanges={noop}
				onSetWordText={noop}
				onInsertWord={noop}
				onRemoveWords={noop}
				onTranscribe={noop}
				canTranscribe={false}
				isTranscribing={false}
			/>,
		);
		expect(screen.getByRole("heading", { name: "Transcript" })).toBeInTheDocument();
	});
});
