// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getStoredCaptionTrack, withStoredCaptionTrack } from "@/lib/ai-edition/captions";
import { createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { CaptionLane } from "./CaptionLane";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));
vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {} } }));

const originalSaveDocument = useProjectStore.getState().saveDocument;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	useProjectStore.getState().clear();
	useProjectStore.setState({ saveDocument: originalSaveDocument });
});

function mount(withNeighbor = false) {
	vi.stubGlobal("PointerEvent", MouseEvent);
	const base = withStoredCaptionTrack(createEmptyDocument({ title: "T", projectId: "p" }), {
		lane: "recording",
		items: [
			{ id: "a", startMs: 1000, endMs: 3000, text: "你好" },
			...(withNeighbor ? [{ id: "b", startMs: 3100, endMs: 4500, text: "再见" }] : []),
		],
	});
	const save = vi.fn().mockResolvedValue(true);
	useProjectStore.setState({ document: base, saveDocument: save });
	const selectCaption = vi.fn(useProjectStore.getState().setSelectedCaptionId),
		seek = vi.fn(),
		edit = vi.fn();
	render(
		<CaptionLane
			tl={{ clips: [], selectCaption } as unknown as Parameters<typeof CaptionLane>[0]["tl"]}
			total={10}
			canvasRef={{ current: null }}
			pxPerSec={100}
			onSeek={seek}
			onEditCaption={edit}
		/>,
	);
	return {
		base,
		save,
		selectCaption,
		seek,
		edit,
		pill: screen.getByRole("button", { name: /你好/ }),
	};
}
it("selects, seeks, edits and deletes", () => {
	const { pill, selectCaption, seek, edit, save } = mount();
	fireEvent.click(pill);
	expect(selectCaption).toHaveBeenCalledWith("a");
	expect(seek).toHaveBeenCalledWith(1);
	expect(pill.dataset.selected).toBe("true");
	fireEvent.doubleClick(pill);
	expect(edit).toHaveBeenCalledWith("a");
	fireEvent.keyDown(pill, { key: "Delete" });
	expect(screen.queryByText("你好")).toBeNull();
	expect(save).toHaveBeenCalledTimes(1);
});
it.each([
	["move", 1500, 3500],
	["start", 1500, 3000],
	["end", 1000, 3500],
] as const)("commits %s once", (mode, startMs, endMs) => {
	const { pill, base, save } = mount();
	const target = mode === "move" ? pill : pill.querySelector('[data-edge="' + mode + '"]');
	if (!target) throw new Error("missing resize handle");
	fireEvent.pointerDown(target, { clientX: 100 });
	fireEvent.pointerMove(window, { clientX: 130 });
	fireEvent.pointerMove(window, { clientX: 150 });
	fireEvent.pointerUp(window, { clientX: 150 });
	const doc = useProjectStore.getState().document;
	expect(getStoredCaptionTrack(doc)?.items[0]).toMatchObject({ startMs, endMs });
	expect(save).toHaveBeenCalledTimes(1);
	expect(save).toHaveBeenCalledWith(doc, { history: true, historyBase: base });
});

it("trims the next pill during a drag and restores both on Escape without saving", () => {
	const { base, pill, save } = mount(true);
	let callback: FrameRequestCallback = vi.fn();
	vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
		callback = fn;
		return 1;
	});
	fireEvent.pointerDown(pill, { clientX: 100 });
	fireEvent.pointerMove(window, { clientX: 130 });
	act(() => callback(0));
	expect(getStoredCaptionTrack(useProjectStore.getState().document)?.items).toMatchObject([
		{ id: "a", startMs: 1300, endMs: 3300 },
		{ id: "b", startMs: 3300, endMs: 4500 },
	]);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(useProjectStore.getState().document).toBe(base);
	expect(save).not.toHaveBeenCalled();
});
