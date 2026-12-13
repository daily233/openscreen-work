// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RegionPicker } from "./RegionPicker";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));

afterEach(() => {
	cleanup();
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

it("switches hints when the same picker is reused for a screenshot and a recording", () => {
	let reset: ((mode: "snip" | "record") => void) | undefined;
	vi.stubGlobal("electronAPI", {
		onRegionPickerReset: (handler: typeof reset) => {
			reset = handler;
			return () => undefined;
		},
	});
	const { container } = render(<RegionPicker />);
	act(() => reset?.("snip"));
	expect(container).toHaveTextContent("截屏区域");
	act(() => reset?.("record"));
	expect(container).toHaveTextContent("recording.regionHint");
});

it("keeps a frozen selection through translation, comparison and pinning", async () => {
	let reset: ((mode: "snip" | "record") => void) | undefined;
	const copyToClipboard = vi.fn(async () => undefined);
	const revokeObjectURL = vi.fn();
	class TestURL extends URL {
		static createObjectURL = () => "blob:frozen";
		static revokeObjectURL = revokeObjectURL;
	}
	vi.stubGlobal("URL", TestURL);
	// A hidden compositor can indefinitely withhold animation frames.
	vi.stubGlobal("requestAnimationFrame", vi.fn());
	const decode = vi.fn(async () => undefined);
	const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
	Object.defineProperty(HTMLImageElement.prototype, "decode", {
		configurable: true,
		value: decode,
	});
	const regionPickerCancel = vi.fn();
	const snip = vi.fn(async ({ action }: { action: string }) => {
		if (action === "init")
			return {
				generation: 5,
				frames: [{ x: 0, y: 0, width: 800, height: 600, png: new Uint8Array([1]) }],
			};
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
		regionPickerCancel,
		copyToClipboard,
		onRegionPickerReset: (fn: typeof reset) => {
			reset = fn;
		},
	});
	const view = render(<RegionPicker />);
	act(() => reset?.("snip"));
	await waitFor(() =>
		expect(view.container.querySelector("img")).toHaveAttribute("src", "blob:frozen"),
	);
	await waitFor(() => expect(snip).toHaveBeenCalledWith({ action: "frame-ready", generation: 5 }));
	const picker = view.container.firstElementChild as HTMLElement;
	fireEvent.mouseDown(picker, { clientX: 20, clientY: 50 });
	fireEvent.mouseUp(picker, { clientX: 400, clientY: 300 });
	expect(view.container.querySelectorAll("[data-edge]")).toHaveLength(8);
	expect(view.getByRole("toolbar").textContent).toBe("");
	fireEvent.click(view.getByLabelText("提取文字"));
	const editor = await view.findByDisplayValue("hello");
	fireEvent.change(editor, { target: { value: "edited" } });
	fireEvent.click(view.getByLabelText("复制文字"));
	await view.findByText("已复制");
	expect(copyToClipboard).toHaveBeenCalledWith("edited");
	fireEvent.click(view.getByLabelText("关闭文字面板"));
	expect(regionPickerCancel).not.toHaveBeenCalled();
	fireEvent.click(view.getByLabelText("翻译"));
	await view.findByText("你好");
	expect(view.getByText("hello")).toBeVisible();
	fireEvent.click(view.getByRole("switch"));
	expect(view.queryByText("hello")).toBeNull();
	expect(view.getByText("你好").parentElement).toHaveStyle({
		left: "10%",
		top: "20%",
		width: "30%",
		height: "10%",
	});
	fireEvent.click(view.getByLabelText("复制"));
	await view.findByText("已复制");
	expect(copyToClipboard).toHaveBeenCalledWith("你好");
	fireEvent.click(view.getByLabelText("返回"));
	expect(regionPickerCancel).not.toHaveBeenCalled();
	fireEvent.keyDown(window, { key: "p" });
	await waitFor(() => expect(regionPickerCancel).toHaveBeenCalledOnce());
	expect(snip).toHaveBeenLastCalledWith({
		action: "pin",
		rect: { x: 20, y: 50, width: 380, height: 250 },
	});
	act(() => reset?.("record"));
	expect(view.container.querySelector("img")).toBeNull();
	expect(revokeObjectURL).toHaveBeenCalledWith("blob:frozen");
	if (originalDecode) Object.defineProperty(HTMLImageElement.prototype, "decode", originalDecode);
	else Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
});
