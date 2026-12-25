// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SnipOverlayEvent } from "../../../electron/snipCore";
import { RegionPicker } from "./RegionPicker";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	window.history.replaceState({}, "", "/");
	vi.unstubAllGlobals();
});

it("shows a fresh dashed preview after confirming a drag and reopening the picker", async () => {
	const bounds = { x: 40, y: 50, width: 300, height: 220 };
	const regionWindowAt = vi.fn(async () => bounds);
	const regionPickerConfirm = vi.fn(async () => undefined);
	let resetPicker: (() => void) | undefined;
	vi.stubGlobal("electronAPI", {
		regionWindowAt,
		regionPickerConfirm,
		onRegionPickerReset: (callback: () => void) => {
			resetPicker = callback;
			return () => undefined;
		},
	});
	const { container } = render(<RegionPicker />);
	const picker = container.firstElementChild as HTMLElement;
	fireEvent.mouseMove(picker, { clientX: 60, clientY: 75 });
	await waitFor(() => expect(container.querySelector(".border-dashed")).toBeInTheDocument());

	fireEvent.mouseDown(picker, { clientX: 100, clientY: 120 });
	fireEvent.mouseMove(picker, { clientX: 350, clientY: 240 });
	fireEvent.mouseUp(picker, { clientX: 350, clientY: 240 });
	expect(regionPickerConfirm).toHaveBeenCalledWith({ x: 100, y: 120, width: 250, height: 120 });

	act(() => resetPicker?.());
	fireEvent.mouseMove(picker, { clientX: 70, clientY: 90 });
	await waitFor(() => expect(container.querySelector(".border-dashed")).toBeInTheDocument());
	expect(regionWindowAt).toHaveBeenLastCalledWith(70, 90);
});

it("keeps a frozen selection through translation, comparison and pinning", async () => {
	window.history.replaceState({}, "", "/?mode=snip");
	let receive: ((message: SnipOverlayEvent) => void) | undefined;
	const copyToClipboard = vi.fn(async () => undefined);
	const putImageData = vi.fn();
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		createImageData: () => ({ data: new Uint8ClampedArray(4) }),
		putImageData,
		drawImage: vi.fn(),
		scale: vi.fn(),
	} as unknown as CanvasRenderingContext2D);
	const snip = vi.fn(async ({ action }: { action: string }) => {
		if (action === "selection-source")
			return { frame: { width: 1, height: 1, bitmap: new Uint8Array([10, 20, 30, 255]) } };
		if (action === "read")
			return {
				text: "hello",
				lines: [{ text: "hello", box: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 } }],
			};
		if (action === "submit") return { text: "你好" };
		return { done: true };
	});
	vi.stubGlobal("electronAPI", {
		snip,
		copyToClipboard,
		onSnipOverlay: (callback: typeof receive) => {
			receive = callback;
		},
	});
	const view = render(<RegionPicker />);
	const bounds = { x: -800, y: 0, width: 1600, height: 600 };
	act(() =>
		receive?.({
			type: "begin",
			generation: 5,
			autoPin: false,
			bounds,
			nativeBackdrop: false,
		}),
	);
	expect(putImageData).not.toHaveBeenCalled();
	act(() =>
		receive?.({
			type: "selection",
			rect: { x: -150, y: 50, width: 550, height: 250 },
			settled: true,
			toolbar: true,
		}),
	);
	await waitFor(() =>
		expect(putImageData).toHaveBeenCalledWith(
			{ data: new Uint8ClampedArray([30, 20, 10, 255]) },
			0,
			0,
		),
	);
	const crop = view.container.querySelector(".overflow-hidden > canvas:not(.size-full)");
	expect(crop?.parentElement).toHaveStyle({
		left: "650px",
		top: "50px",
		width: "550px",
		height: "250px",
	});
	expect(view.container.querySelectorAll("[data-edge]")).toHaveLength(8);
	expect(view.getByRole("toolbar").textContent).toBe("");
	fireEvent.click(view.getByLabelText("提取文字"));
	const live = await view.findByText("hello");
	fireEvent.doubleClick(live);
	expect(snip).not.toHaveBeenCalledWith(expect.objectContaining({ action: "copy" }));
	expect(live.parentElement).toHaveStyle({ left: "10%", top: "20%" });
	fireEvent.click(view.getByLabelText("编辑"));
	const editor = await view.findByDisplayValue("hello");
	fireEvent.change(editor, { target: { value: "edited" } });
	fireEvent.click(view.getByLabelText("复制全部"));
	await view.findByText("已复制");
	expect(copyToClipboard).toHaveBeenCalledWith("edited");
	fireEvent.click(view.getByLabelText("关闭"));
	expect(snip).not.toHaveBeenCalledWith({ action: "close", generation: 5 });
	fireEvent.click(view.getByLabelText("翻译"));
	fireEvent.doubleClick(await view.findByText("你好"));
	expect(snip).not.toHaveBeenCalledWith(expect.objectContaining({ action: "copy" }));
	fireEvent.click(view.getByLabelText("仅显示译文 · 切换原文对比"));
	expect(view.getByText("你好").closest(".snip-compare-panel")).toHaveAttribute(
		"data-side",
		"below",
	);
	expect(view.container.querySelector(".snip-compare-canvas")).toBeVisible();
	fireEvent.click(view.getByLabelText("原文对比 · 切换仅显示译文"));
	expect(view.queryByText("hello")).toBeNull();
	expect(view.getByText("你好").parentElement).toHaveStyle({
		left: "10%",
		top: "20%",
		width: "30%",
		height: "10%",
	});
	expect(view.queryByLabelText("复制译文")).toBeNull();
	expect(view.queryByLabelText("关闭")).toBeNull();
	expect(view.getByLabelText("复制翻译截图")).toBeInTheDocument();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(snip).not.toHaveBeenCalledWith({ action: "close", generation: 5 });
	fireEvent.keyDown(window, { key: "p" });
	await waitFor(() => expect(snip).toHaveBeenCalledWith({ action: "close", generation: 5 }));
	expect(snip).toHaveBeenCalledWith({
		action: "pin",
		generation: 5,
	});
	act(() => receive?.({ type: "clear" }));
	expect(view.container.querySelector("canvas")).toBeNull();
});
