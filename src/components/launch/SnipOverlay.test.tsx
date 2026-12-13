// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SnipCommand, SnipOverlayEvent } from "../../../electron/snipCore";
import { SnipOverlay } from "./SnipOverlay";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function capture(selected = false) {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		createImageData: () => ({ data: new Uint8ClampedArray(4) }),
		putImageData: vi.fn(),
	} as unknown as CanvasRenderingContext2D);
	const snip = vi.fn(async ({ action }: SnipCommand) => {
		if (action === "selection-source")
			return { frame: { width: 1, height: 1, bitmap: new Uint8Array(4) } };
		if (action === "read") return { text: "source" };
		if (action === "submit") return { text: "translated" };
		return {};
	});
	let publish: (event: SnipOverlayEvent) => void = () => undefined;
	vi.stubGlobal("electronAPI", {
		snip,
		onSnipOverlay: (callback: typeof publish) => {
			publish = callback;
			return () => undefined;
		},
	});
	const { container } = render(<SnipOverlay />);
	const bounds = { x: 0, y: 0, width: 1200, height: 800 };
	act(() => {
		publish({
			type: "begin",
			generation: 7,
			autoPin: false,
			bounds,
		});
		if (selected) publish({ type: "selection", settled: true, toolbar: true, rect: bounds });
	});
	const surface = container.querySelector(".snip-surface") as HTMLElement;
	return { surface, snip, publish };
}

const close = { action: "close", generation: 7 };

it("exits on a right click before selection and commits an active editor first", () => {
	const { surface, snip } = capture();
	const editor = document.createElement("input");
	surface.append(editor);
	editor.focus();
	fireEvent.contextMenu(editor);
	expect(document.activeElement).toBe(editor);
	fireEvent.contextMenu(surface);
	expect(document.activeElement).not.toBe(editor);
	expect(snip).not.toHaveBeenCalledWith(close);
	fireEvent.contextMenu(surface);
	expect(snip).toHaveBeenCalledWith(close);
});

it("exits from inside a completed selection", () => {
	const { surface, snip } = capture(true);
	fireEvent.contextMenu(surface.querySelector(".outline-emerald-400") as HTMLElement);
	expect(snip).toHaveBeenCalledWith(close);
});

it.each(["提取文字", "翻译"])("prioritizes the %s reader menu over cancellation", async (label) => {
	const { surface, snip } = capture(true);
	fireEvent.click(screen.getByTitle(label));
	const translated = label === "翻译" ? "translated" : "";
	const reader = translated
		? await screen.findByText(translated)
		: await screen.findByDisplayValue("source");
	fireEvent.contextMenu(reader);
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({
			action: "text-menu",
			generation: 7,
			reader: expect.objectContaining({ source: "source", translated }),
		}),
	);
	expect(snip).not.toHaveBeenCalledWith(close);
	fireEvent.contextMenu(surface);
	expect(snip).toHaveBeenCalledWith(close);
});

it("keeps the initial drag live and updates the frozen crop during resize", async () => {
	const { surface, snip, publish } = capture();
	const rect = { x: 30, y: 40, width: 100, height: 80 };
	const select = (settled: boolean, width: number) =>
		publish({ type: "selection", settled, toolbar: settled, rect: { ...rect, width } });
	act(() => select(false, 100));
	expect(snip).not.toHaveBeenCalledWith({ action: "selection-source", generation: 7 });
	await act(async () => select(true, 100));
	const canvas = surface.querySelector("canvas");
	expect(canvas?.parentElement?.style.width).toBe("100px");
	await act(async () => select(false, 160));
	expect(surface.querySelector("canvas")).not.toBe(canvas);
	expect(surface.querySelector("canvas")?.parentElement?.style.width).toBe("160px");
	await act(async () => select(true, 160));
	fireEvent.doubleClick(surface.querySelector(".outline-emerald-400") as HTMLElement);
	expect(snip).toHaveBeenCalledWith(expect.objectContaining({ action: "copy", generation: 7 }));
});
