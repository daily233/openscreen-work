// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SnipSelection } from "./SnipSelection";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function renderSelection() {
	const fillText = vi.fn();
	const context = {
		beginPath: vi.fn(),
		drawImage: vi.fn(),
		fillText,
		measureText: () => ({ width: 40 }),
		save: vi.fn(),
		restore: vi.fn(),
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
		context as unknown as CanvasRenderingContext2D,
	);
	vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,ink");
	const snip = vi.fn(async () => ({ done: true }));
	const cancel = vi.fn();
	vi.stubGlobal("electronAPI", { snip });
	const rect = { x: 0, y: 0, width: 200, height: 150 };
	const view = render(
		<>
			<canvas data-frozen="0,0" width={rect.width} height={rect.height} />
			<SnipSelection rect={rect} bounds={rect} autoPin={false} cancel={cancel} />
		</>,
	);
	const canvas = view.container.querySelector("canvas:not([data-frozen])")!;
	const surface = canvas.parentElement!.parentElement!;
	Object.defineProperty(surface, "setPointerCapture", { value: vi.fn() });
	return { view, surface, snip, rect, fillText, context, cancel };
}

it("commits on a canvas click and preserves text transforms through undo, redo and export", () => {
	const { view, surface, snip, rect, fillText, context } = renderSelection();
	fireEvent.click(view.getByLabelText("文字"));
	fireEvent.pointerDown(surface, { clientX: 10, clientY: 20, button: 0 });
	fireEvent.change(view.getByLabelText("标注文字"), { target: { value: "Sample" } });
	fireEvent.pointerDown(surface, { clientX: 130, clientY: 100, button: 0 });
	expect(view.queryByLabelText("标注文字")).toBeNull();
	expect(fillText).toHaveBeenLastCalledWith("Sample", 10, 20);
	const move = view.container.querySelector('[data-text-handle=""]')!;
	fireEvent.pointerDown(move, { clientX: 12, clientY: 22, button: 0 });
	fireEvent.pointerMove(surface, { clientX: 42, clientY: 47 });
	fireEvent.pointerUp(surface, { clientX: 42, clientY: 47 });
	expect(fillText).toHaveBeenLastCalledWith("Sample", 40, 45);
	fireEvent.keyDown(window, { key: "2" });
	expect(context).toHaveProperty("font", expect.stringContaining("21px"));
	fireEvent.keyDown(window, { key: "z", ctrlKey: true });
	expect(context).toHaveProperty("font", expect.stringContaining("20px"));
	fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
	expect(context).toHaveProperty("font", expect.stringContaining("21px"));
	fireEvent.doubleClick(surface, { clientX: 42, clientY: 47 });
	expect(view.getByLabelText("标注文字")).toHaveValue("Sample");
	fireEvent.keyDown(view.getByLabelText("标注文字"), { key: "Enter" });
	fireEvent.keyDown(window, { key: "p" });
	expect(fillText).toHaveBeenLastCalledWith("Sample", 40, 45);
	expect(snip).toHaveBeenLastCalledWith({
		action: "pin",
		rect,
		image: "data:image/png;base64,ink",
	});
});

it("double-click copies the annotated selection and exits unless editing text", async () => {
	const { view, surface, snip, rect, cancel } = renderSelection();
	fireEvent.click(view.getByLabelText("文字"));
	fireEvent.pointerDown(surface, { clientX: 10, clientY: 20, button: 0 });
	const input = view.getByLabelText("标注文字");
	fireEvent.change(input, { target: { value: "Sample" } });
	fireEvent.doubleClick(input);
	fireEvent.doubleClick(surface, { clientX: 160, clientY: 120 });
	expect(snip).not.toHaveBeenCalled();
	fireEvent.keyDown(input, { key: "Enter" });
	fireEvent.doubleClick(surface, { clientX: 12, clientY: 22 });
	expect(view.getByLabelText("标注文字")).toHaveValue("Sample");
	expect(snip).not.toHaveBeenCalled();
	expect(cancel).not.toHaveBeenCalled();
	fireEvent.keyDown(view.getByLabelText("标注文字"), { key: "Enter" });
	fireEvent.doubleClick(surface, { clientX: 160, clientY: 120 });
	expect(snip).toHaveBeenCalledOnce();
	expect(snip).toHaveBeenLastCalledWith({
		action: "copy",
		rect,
		image: "data:image/png;base64,ink",
	});
	await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
});
