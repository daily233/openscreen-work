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
		fireEvent.click(style);
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
			"Classic",
			"Bold",
			"Minimal",
			"Light",
		]);
		fireEvent.click(screen.getByRole("option", { name: "Bold" }));
		expect(stored().fontFamily).toBe("Oswald");
		expect(style).toHaveTextContent("Bold");
		const font = screen.getByRole("combobox", { name: "Font" });
		fireEvent.click(font);
		expect(screen.getByRole("option", { name: "Oswald" })).toHaveAttribute("aria-selected", "true");
		fireEvent.click(screen.getByRole("option", { name: "霞鹜漫黑 · 综艺粗体" }));
		expect(stored().fontFamily).toBe("LXGW Marker Gothic");
		expect(style).toHaveTextContent("Customize");
		expect(font).toHaveAttribute("aria-expanded", "false");
	});

	it("previews each family in its language group", () => {
		show();
		fireEvent.click(screen.getByRole("combobox", { name: "Font" }));
		const chinese = within(screen.getByRole("group", { name: "中文字体" })).getAllByRole("option");
		const previews = [
			["LXGW Marker Gothic", "霞鹜漫黑 · 综艺粗体"],
			["Smiley Sans", "得意黑 · 动感斜黑"],
			["ZCOOL KuaiLe", "站酷快乐体 · 综艺圆体"],
			["ZCOOL QingKe HuangYou", "站酷庆科黄油体 · 现代黑"],
			["ZCOOL XiaoWei", "站酷小薇体 · 精致衬线"],
			["Zhi Mang Xing", "志莽行书 · 综艺花字"],
			["Long Cang", "龙藏体 · 活力手写"],
			["Ma Shan Zheng", "马善政楷书 · 毛笔书法"],
			["Liu Jian Mao Cao", "流江毛草 · 夸张狂草"],
		];
		expect(chinese).toHaveLength(9);
		previews.forEach(([fontFamily, label], i) => {
			expect(chinese[i]).toHaveAccessibleName(label);
			expect(chinese[i]).toHaveStyle({ fontFamily });
		});
		const latin = within(screen.getByRole("group", { name: "English / Latin" })).getAllByRole(
			"option",
		);
		expect(latin).toHaveLength(6);
		["Inter", "Poppins", "Lora", "Oswald", "Caveat", "IBM Plex Mono"].forEach((fontFamily, i) => {
			expect(latin[i]).toHaveAccessibleName(fontFamily);
			expect(latin[i]).toHaveStyle({ fontFamily });
		});
	});

	it("navigates translation targets and dismisses without committing", () => {
		show();
		const target = screen.getByRole("combobox", { name: "Language" });
		fireEvent.keyDown(target, { key: "Enter" });
		expect(screen.getByRole("listbox")).toHaveAttribute("data-drop-up", "true");
		fireEvent.keyDown(target, { key: "ArrowDown" });
		fireEvent.keyDown(target, { key: "Escape" });
		expect(target).toHaveTextContent("Français");
		expect(screen.queryByRole("listbox")).toBeNull();
		fireEvent.click(target);
		fireEvent.keyDown(target, { key: "ArrowUp" });
		fireEvent.keyDown(target, { key: "Enter" });
		expect(target).toHaveTextContent("English");
		fireEvent.click(target);
		fireEvent.pointerDown(document.body);
		expect(target).toHaveAttribute("aria-expanded", "false");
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
