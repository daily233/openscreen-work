// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SnipToolbar, sizeShortcut } from "./SnipToolbar";
import { context, paint } from "./snipDrawing";

afterEach(cleanup);

it("applies text styles and hides color swatches for mosaic and blur", () => {
	const setFont = vi.fn();
	const setBold = vi.fn();
	const setFontSize = vi.fn();
	const setColor = vi.fn();
	const noop = () => undefined;
	const toolbar = (
		<SnipToolbar
			pin={false}
			tool="text"
			select={noop}
			run={noop}
			undo={noop}
			redo={noop}
			canUndo={false}
			canRedo={false}
			width={4}
			setWidth={noop}
			color="#ff4949"
			setColor={setColor}
			font="system"
			setFont={setFont}
			fontSize={20}
			setFontSize={setFontSize}
			bold={false}
			setBold={setBold}
			comparison={true}
			toggle={noop}
			back={noop}
			copyText={noop}
			translation={false}
			crop={false}
		/>
	);
	const { rerender, container } = render(toolbar);
	fireEvent.change(screen.getByLabelText("字体"), { target: { value: "simsun" } });
	fireEvent.click(screen.getByLabelText("粗体"));
	fireEvent.change(screen.getByLabelText("字号"), { target: { value: "30" } });
	fireEvent.click(screen.getByLabelText("蓝色"));
	expect(setFont).toHaveBeenCalledWith("simsun");
	expect(setBold).toHaveBeenCalledWith(true);
	expect(setFontSize).toHaveBeenCalledWith(30);
	expect(setColor).toHaveBeenCalledWith("#3b82f6");
	for (const tool of ["mosaic", "blur"] as const) {
		rerender(<SnipToolbar {...toolbar.props} tool={tool} />);
		expect(container.querySelector(".snip-swatch")).toBeNull();
		expect(screen.getByRole("slider", { name: "粗细" })).toBeTruthy();
		expect(sizeShortcut(new KeyboardEvent("keydown", { key: "1" }), tool, 4, 20)).toBe(3);
		expect(sizeShortcut(new KeyboardEvent("keydown", { key: "2" }), tool, 4, 20)).toBe(5);
	}
	for (const tool of ["brush", "rectangle", "ellipse", "text"] as const) {
		rerender(<SnipToolbar {...toolbar.props} tool={tool} />);
		expect(screen.getByLabelText("蓝色")).toBeTruthy();
	}
});

it("adjusts the active size and leaves numeric keys in the text editor", () => {
	expect(sizeShortcut(new KeyboardEvent("keydown", { key: "1" }), "brush", 4, 20)).toBe(3);
	expect(sizeShortcut(new KeyboardEvent("keydown", { key: "2" }), "text", 4, 20)).toBe(21);
	const input = document.createElement("input");
	const event = new KeyboardEvent("keydown", { key: "2" });
	input.dispatchEvent(event);
	expect(sizeShortcut(event, "text", 4, 20)).toBeUndefined();
});

it("uses the annotation's selected styles for canvas output", () => {
	const fillText = vi.fn();
	const base = document.createElement("canvas");
	const ctx = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), fillText };
	const spy = vi
		.spyOn(base, "getContext")
		.mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
	try {
		const surface = context(base);
		paint(
			surface,
			{
				tool: "text",
				points: [{ x: 2, y: 3 }],
				width: 4,
				color: "#3b82f6",
				font: "simsun",
				fontSize: 30,
				bold: true,
				text: "测试",
			},
			base,
		);
		expect(surface.font).toBe("700 30px SimSun, serif");
		expect(surface.fillStyle).toBe("#3b82f6");
		expect(fillText).toHaveBeenCalledWith("测试", 2, 3);
	} finally {
		spy.mockRestore();
	}
});
