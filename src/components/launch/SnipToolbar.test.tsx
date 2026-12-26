// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SnipToolbar, sizeShortcut } from "./SnipToolbar";
import { context, paint } from "./snipDrawing";

afterEach(cleanup);

it("applies text styles and hides color swatches for mosaic and blur", () => {
	const setFont = vi.fn();
	const setBold = vi.fn();
	const setItalic = vi.fn();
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
			italic={false}
			setItalic={setItalic}
			comparison={true}
			toggle={noop}
			back={noop}
			copyText={noop}
			translation={false}
			crop={false}
		/>
	);
	const { rerender, container } = render(toolbar);
	const run = vi.fn();
	rerender(<SnipToolbar {...toolbar.props} pin translation run={run} />);
	expect((screen.getByLabelText("复制翻译截图") as HTMLButtonElement).disabled).toBe(true);
	const onHeight = vi.fn();
	const sendControl = vi.fn();
	rerender(
		<SnipToolbar
			{...toolbar.props}
			pin
			translation
			translationReady
			run={run}
			translationOptions={{ engine: "fast", language: "zh-CN" }}
			sendControl={sendControl}
			onHeight={onHeight}
		/>,
	);
	fireEvent.click(screen.getByTitle("目标语言：中文"));
	expect(onHeight).toHaveBeenLastCalledWith(240);
	fireEvent.click(screen.getByRole("button", { name: "English" }));
	expect(onHeight).toHaveBeenLastCalledWith(60);
	fireEvent.click(screen.getByTitle("翻译引擎：极速翻译"));
	expect(onHeight).toHaveBeenLastCalledWith(240);
	fireEvent.click(screen.getByRole("button", { name: "AI 精翻" }));
	expect(onHeight).toHaveBeenLastCalledWith(60);
	expect(sendControl.mock.calls).toEqual([
		[{ action: "language", value: "en" }],
		[{ action: "engine", value: "ai" }],
	]);
	expect(screen.queryByLabelText("复制")).toBeNull();
	const primary = screen.getByLabelText("复制翻译截图");
	expect(primary.getAttribute("data-primary")).toBe("true");
	expect(screen.getByRole("toolbar").lastElementChild).toBe(primary);
	fireEvent.click(primary);
	fireEvent.click(screen.getByLabelText("保存翻译截图"));
	expect(run.mock.calls).toEqual([["copy"], ["save"]]);
	expect(screen.queryByLabelText("贴图翻译结果")).toBeNull();
	rerender(<SnipToolbar {...toolbar.props} crop run={run} />);
	fireEvent.click(screen.getByLabelText("取消"));
	fireEvent.click(screen.getByLabelText("确认裁剪"));
	expect(run.mock.calls.slice(-2)).toEqual([["close"], ["done"]]);
	rerender(<SnipToolbar {...toolbar.props} run={run} />);
	const bar = screen.getByRole("toolbar");
	fireEvent.scroll(bar, { target: { scrollLeft: 84 } });
	expect(bar.style.getPropertyValue("--hud-scroll-x")).toBe("84px");
	expect(bar.querySelectorAll('[data-grouped="true"]')).toHaveLength(4);
	expect(bar.querySelector('[data-primary="true"]')?.getAttribute("aria-label")).toBe("复制");
	expect(screen.queryByLabelText("取消")).toBeNull();
	expect(screen.queryByLabelText("完成")).toBeNull();
	fireEvent.click(screen.getByLabelText("复制"));
	expect(run).toHaveBeenLastCalledWith("copy");
	expect(bar.firstElementChild?.getAttribute("data-tool")).toBe("rectangle");
	expect(bar.querySelector(".snip-color")).toBeNull();
	fireEvent.click(screen.getByLabelText("字体"));
	expect(container.querySelectorAll(".snip-menu button")).toHaveLength(14);
	fireEvent.click(screen.getByRole("button", { name: "SimSun" }));
	expect(container.querySelector(".snip-menu")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "加粗", pressed: false }));
	fireEvent.click(screen.getByRole("button", { name: "倾斜", pressed: false }));
	fireEvent.change(screen.getByLabelText("字号"), { target: { value: "30" } });
	fireEvent.click(screen.getByRole("button", { name: "标注颜色" }));
	fireEvent.click(screen.getByLabelText("蓝色"));
	expect(setFont).toHaveBeenCalledWith("simsun");
	expect(setBold).toHaveBeenCalledWith(true);
	expect(setItalic).toHaveBeenCalledWith(true);
	expect(setFontSize).toHaveBeenCalledWith(30);
	expect(setColor).toHaveBeenCalledWith("#3b82f6");
	for (const tool of ["mosaic", "blur", "erase"] as const) {
		rerender(<SnipToolbar {...toolbar.props} tool={tool} />);
		expect(
			container.querySelector('.snip-color, .snip-quick-color, .snip-swatch, input[type="color"]'),
		).toBeNull();
		if (tool !== "erase") {
			const group = screen.getByRole("group", { name: "切换工具" });
			expect(group.classList.contains("snip-variant-group")).toBe(true);
			expect(container.querySelector(".snip-variant")).toBeNull();
			for (const label of ["马赛克", "高斯模糊"]) {
				expect(group.querySelector(`button[aria-label="${label}"] svg`)).toBeTruthy();
			}
		}
		expect(screen.getByRole("slider", { name: "粗细" })).toBeTruthy();
		expect(sizeShortcut(new KeyboardEvent("keydown", { key: "1" }), tool, 4, 20)).toBe(3);
		expect(sizeShortcut(new KeyboardEvent("keydown", { key: "2" }), tool, 4, 20)).toBe(5);
	}
	for (const tool of ["brush", "text"] as const) {
		const setSize = vi.fn();
		rerender(
			<SnipToolbar
				{...toolbar.props}
				tool={tool}
				width={24}
				fontSize={110}
				setWidth={setSize}
				setFontSize={setSize}
				color="#123abc"
			/>,
		);
		const slider = screen.getByRole("slider") as HTMLInputElement;
		expect(slider.value).toBe(tool === "text" ? "72" : "12");
		expect(slider.style.getPropertyValue("--dot-size")).toBe("18px");
		expect(slider.nextElementSibling?.textContent).toBe(tool === "text" ? "110" : "24");
		expect(screen.getByLabelText("标注颜色").getAttribute("data-active")).toBe("true");
		fireEvent.change(slider, { target: { value: "11" } });
		expect(setSize).toHaveBeenCalledWith(11);
	}
	const tools = ["brush", "rectangle", "ellipse", "arrow", "line", "highlight", "text"] as const;
	for (const tool of tools) {
		rerender(<SnipToolbar {...toolbar.props} tool={tool} />);
		const palette = screen.getByRole("button", { name: "标注颜色" });
		const options = container.querySelector(".snip-tool-options");
		const dots = container.querySelectorAll(".snip-tool-options .snip-quick-color");
		expect(dots).toHaveLength(6);
		expect(dots[0].getAttribute("aria-pressed")).toBe("true");
		expect(dots[5].nextElementSibling).toBe(palette);
		expect(palette.classList.contains("snip-color")).toBe(true);
		fireEvent.click(palette);
		expect(options?.querySelectorAll(".snip-swatch")).toHaveLength(16);
		expect(options?.querySelector('input[type="color"]')).toBeNull();
		fireEvent.click(screen.getByLabelText("自定义颜色"));
		expect(screen.getByLabelText("饱和度与明度")).toBeTruthy();
		expect(screen.getByRole("slider", { name: "色相" })).toBeTruthy();
		fireEvent.change(screen.getByLabelText("HEX"), { target: { value: "#123abc" } });
		expect(setColor).toHaveBeenCalledWith("#123abc");
		fireEvent.click(dots[3]);
		expect(setColor).toHaveBeenLastCalledWith("#38bdf8");
		expect(palette.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(palette);
		expect(screen.queryByLabelText("HEX")).toBeNull();
		fireEvent.click(palette);
		expect(options?.querySelector(".snip-palette")).toBeNull();
	}
});

it("adjusts the active size and leaves numeric keys in the text editor", () => {
	expect(sizeShortcut(new KeyboardEvent("keydown", { key: "1" }), "brush", 4, 20)).toBe(3);
	expect(sizeShortcut(new KeyboardEvent("keydown", { key: "2" }), "text", 4, 20)).toBe(21);
	for (const tool of [
		"brush",
		"rectangle",
		"ellipse",
		"arrow",
		"line",
		"highlight",
		"mosaic",
		"blur",
		"erase",
		"text",
	] as const) {
		expect(sizeShortcut(new KeyboardEvent("keydown", { key: "2" }), tool, 24, 110)).toBe(
			tool === "text" ? 111 : 25,
		);
		expect(sizeShortcut(new KeyboardEvent("keydown", { key: "1" }), tool, 1, 10)).toBe(
			tool === "text" ? 10 : 1,
		);
	}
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
