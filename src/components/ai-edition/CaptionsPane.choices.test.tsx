// @vitest-environment jsdom

import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { getCaptionSettings } from "@/lib/ai-edition/captions";
import { type AxcutDocument, createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useTranscriptionStore } from "@/lib/ai-edition/store/transcriptionStore";
import { CaptionsPane } from "./CaptionsPane";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function show(legacyEditor: Record<string, unknown> = {}) {
	const base = createEmptyDocument({ title: "T", projectId: "p1" });
	useProjectStore.setState({
		document: { ...base, legacyEditor: { captions: { enabled: true }, ...legacyEditor } },
	});
	render(
		<I18nProvider>
			<CaptionsPane />
		</I18nProvider>,
	);
}

const stored = () => getCaptionSettings(useProjectStore.getState().document as AxcutDocument);

beforeEach(() => {
	useTranscriptionStore.getState().reset();
	useProjectStore.getState().clear();
});

afterEach(() => {
	cleanup();
});

describe("caption choices", () => {
	it("offers the display language only once there is a translation to switch to", () => {
		show();
		expect(screen.queryByRole("group", { name: "Display" })).not.toBeInTheDocument();
		cleanup();

		show({ captionTranslations: { fr: { label: "Français", byAsset: {} } } });
		const row = screen.getByRole("group", { name: "Display" });
		expect(within(row).getByRole("button", { name: "Original (transcript)" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		fireEvent.click(within(row).getByRole("button", { name: "Français" }));
		expect(stored().language).toBe("fr");
	});

	it("applies presets and shows custom settings after a font change", () => {
		show();
		const style = screen.getByRole("combobox", { name: "Style" });
		expect(
			within(style)
				.getAllByRole("option")
				.map((option) => option.textContent),
		).toEqual(["Classic", "Bold", "Minimal", "Light"]);
		fireEvent.change(style, { target: { value: "bold" } });
		expect(stored().fontFamily).toBe("Oswald");
		const font = screen.getByRole("combobox", { name: "Font" });
		const families = within(font)
			.getAllByRole("option")
			.map((option) => option.getAttribute("value"));
		expect(families).toHaveLength(11);
		expect(families).toEqual(
			expect.arrayContaining([
				"Poppins",
				"ZCOOL QingKe HuangYou",
				"Smiley Sans",
				"ZCOOL KuaiLe",
				"ZCOOL XiaoWei",
				"Ma Shan Zheng",
			]),
		);
		expect(within(font).getByRole("option", { name: "得意黑 (Smiley Sans)" })).toHaveStyle({
			fontFamily: "Smiley Sans",
		});
		fireEvent.change(font, { target: { value: "Smiley Sans" } });
		expect(stored().fontFamily).toBe("Smiley Sans");
		expect(style).toHaveValue("custom");
		expect(within(style).getByRole("option", { name: "Customize" })).toBeDisabled();
	});

	it("puts language after line controls and omits explanatory notes", () => {
		show({ captionTrack: { lane: "recording", items: [] } });
		const language = screen.getByText("Language");
		for (const text of ["Line length", "Reset auto-layout"]) {
			expect(
				screen.getByText(text).compareDocumentPosition(language) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		}
		expect(
			screen.queryByText(
				/derived live from|Captions come from|Translations are stored|Manual captions keep/i,
			),
		).not.toBeInTheDocument();
	});
	it("changes the visual budget and punctuation and restores automatic layout", () => {
		show({ captionTrack: { lane: "recording", items: [] } });
		fireEvent.change(screen.getByRole("slider", { name: "Max chars per line" }), {
			target: { value: "9" },
		});
		for (const name of ["Split by punctuation", "Hide punctuation", "Reset auto-layout"])
			fireEvent.click(screen.getByRole("button", { name }));
		expect(stored()).toMatchObject({
			maxCharsPerLine: 9,
			splitByPunctuation: false,
			stripPunctuation: true,
		});
		expect(useProjectStore.getState().document?.legacyEditor?.captionTrack).toBeUndefined();
	});
});
