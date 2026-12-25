// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults, type PinControl } from "../electron/snipCore";
import { SnipWindow } from "./SnipWindow";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});
it("saves Google as the translation engine", async () => {
	const snip = vi.fn().mockResolvedValue({ state: { mode: "settings", config: defaults } });
	vi.stubGlobal("electronAPI", { snip });
	render(<SnipWindow />);
	fireEvent.click(await screen.findByRole("tab", { name: "翻译设置" }));
	const engine = screen.getByRole("combobox", { name: "翻译引擎" });
	expect(screen.getByRole("tablist", { name: "设置" }).closest(".snip-header")).toBeTruthy();
	fireEvent.keyDown(engine, { key: "ArrowDown" });
	expect(screen.getByRole("listbox")).toBeTruthy();
	fireEvent.keyDown(engine, { key: "Escape" });
	expect(screen.queryByRole("listbox")).toBeNull();
	expect(document.activeElement).toBe(engine);
	expect(snip).not.toHaveBeenCalledWith({ action: "close" });
	fireEvent.click(engine);
	fireEvent.click(screen.getByRole("option", { name: "Google 翻译" }));
	fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
	expect(snip).toHaveBeenCalledWith({
		action: "configure",
		config: { ...defaults, engine: "google" },
	});
});

it("saves custom pin gestures", async () => {
	const snip = vi.fn().mockResolvedValue({ state: { mode: "settings", config: defaults } });
	vi.stubGlobal("electronAPI", { snip });
	render(<SnipWindow />);
	fireEvent.change(await screen.findByLabelText("调整透明度"), { target: { value: "alt+wheel" } });
	fireEvent.change(screen.getByLabelText("关闭贴图"), { target: { value: "ctrl+w" } });
	fireEvent.change(screen.getByLabelText("重置贴图"), { target: { value: "ctrl+0" } });
	fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
	expect(snip).toHaveBeenCalledWith({
		action: "configure",
		config: {
			...defaults,
			pinOpacityGesture: "alt+wheel",
			pinCloseGesture: "ctrl+w",
			pinResetGesture: "ctrl+0",
		},
	});
});

it("resets once when middle click is assigned to both actions", async () => {
	const config = { ...defaults, pinCloseGesture: "middle" };
	const snip = vi.fn().mockResolvedValue({ state: { mode: "pin", image: "pin.png", config } });
	vi.stubGlobal("electronAPI", { snip });
	render(<SnipWindow />);
	await screen.findByAltText("贴图");
	const surface = document.querySelector("[data-move-pin]") as HTMLElement;
	snip.mockClear();
	for (const type of ["pointerdown", "auxclick"])
		fireEvent(surface, new MouseEvent(type, { button: 1, bubbles: true, cancelable: true }));
	expect(snip.mock.calls).toEqual([[{ action: "reset" }]]);
});
it("routes configured pin gestures and ignores unbound modifiers", async () => {
	const config = {
		...defaults,
		pinOpacityGesture: "alt+wheel",
		pinCloseGesture: "ctrl+w",
		pinResetGesture: "ctrl+0",
	};
	const snip = vi.fn().mockResolvedValue({ state: { mode: "pin", image: "pin.png", config } });
	vi.stubGlobal("electronAPI", { snip });
	render(<SnipWindow />);
	await screen.findByAltText("贴图");
	const surface = document.querySelector("[data-move-pin]") as HTMLElement;
	snip.mockClear();
	fireEvent.doubleClick(surface);
	fireEvent.wheel(surface, { ctrlKey: true, deltaY: 1 });
	expect(snip).not.toHaveBeenCalled();
	fireEvent.wheel(surface, { altKey: true, deltaY: 1 });
	expect(snip).toHaveBeenLastCalledWith({ action: "opacity", y: -1 });
	fireEvent.wheel(surface, { deltaY: -1 });
	expect(snip).toHaveBeenLastCalledWith({ action: "scale", y: 1 });
	expect(fireEvent.keyDown(window, { ctrlKey: true, key: "0" })).toBe(false);
	expect(snip).toHaveBeenLastCalledWith({ action: "reset" });
	expect(fireEvent.keyDown(window, { ctrlKey: true, key: "w" })).toBe(false);
	expect(snip).toHaveBeenLastCalledWith({ action: "close" });
});

it("discovers models, refreshes, and keeps manual input after provider failure", async () => {
	const snip = vi
		.fn()
		.mockResolvedValueOnce({
			state: { mode: "settings", config: { ...defaults, base: "https://example.test/v1" } },
		})
		.mockResolvedValueOnce({ models: ["sample-model"] })
		.mockRejectedValueOnce(Error("404"));
	vi.stubGlobal("electronAPI", { snip });
	render(<SnipWindow />);
	fireEvent.click(await screen.findByRole("tab", { name: "翻译设置" }));
	fireEvent.change(await screen.findByLabelText("API Key"), {
		target: { value: "  Bearer sample-key  " },
	});
	const model = await screen.findByRole("combobox", { name: "可用模型" }, { timeout: 3000 });
	expect(snip).toHaveBeenCalledWith({
		action: "models",
		provider: { base: "https://example.test/v1", key: "sample-key" },
	});
	fireEvent.click(model);
	fireEvent.click(screen.getByRole("option", { name: "sample-model" }));
	expect((screen.getByLabelText("Model") as HTMLInputElement).value).toBe("sample-model");
	fireEvent.click(screen.getByLabelText("刷新模型"));
	await screen.findByText(/无法获取模型.*可手动输入/, {}, { timeout: 3000 });
	fireEvent.change(screen.getByLabelText("Model"), { target: { value: "custom-model" } });
	expect(screen.getByDisplayValue("custom-model")).toBeTruthy();
});
it("translates edited OCR in a pin and copies through the Electron bridge", async () => {
	const snip = vi.fn().mockImplementation(async ({ action }) => {
		if (action === "init") return { state: { mode: "pin", image: "snip.png" } };
		if (action === "read") return { text: "文字" };
		if (action === "submit") return { text: "hello" };
		return {};
	});
	const copyToClipboard = vi.fn().mockResolvedValue(undefined);
	let control: (value: PinControl) => void = () => undefined;
	vi.stubGlobal("electronAPI", {
		snip,
		copyToClipboard,
		onPinControl: (callback: typeof control) => {
			control = callback;
			return () => undefined;
		},
	});
	render(<SnipWindow />);
	await screen.findByAltText("贴图");
	fireEvent.contextMenu(document.querySelector("[data-move-pin]") as HTMLElement);
	expect(snip).toHaveBeenCalledWith({ action: "pin-menu" });
	act(() => control({ action: "run", value: "ocr" }));
	fireEvent.change(await screen.findByDisplayValue("文字"), { target: { value: "你好" } });
	act(() => control({ action: "run", value: "translate" }));
	await screen.findByText("hello");
	act(() => control({ action: "copyText" }));
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({
			action: "submit",
			text: "你好",
			batch: ["你好"],
			requestId: expect.any(String),
		}),
	);
	expect(copyToClipboard).toHaveBeenCalledWith("hello");
	await screen.findByText("已复制");
	fireEvent.click(screen.getByLabelText("翻译引擎"));
	fireEvent.click(screen.getByRole("button", { name: "Google 翻译" }));
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({ action: "submit", engine: "google", batch: ["你好"] }),
	);
	fireEvent.click(screen.getByLabelText("翻译引擎"));
	fireEvent.click(screen.getByRole("button", { name: "AI 精翻" }));
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({ action: "submit", engine: "ai", batch: ["你好"] }),
	);
});

it("selects OCR text in place and keeps its boxes when translating", async () => {
	const lines = [{ text: "hello world", box: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 } }];
	const snip = vi.fn().mockImplementation(async ({ action }) => {
		if (action === "init") return { state: { mode: "pin", image: "snip.png" } };
		if (action === "text-menu") return { selectAll: true };
		if (action === "read") return { text: "hello world", lines };
		if (action === "submit") return { results: ["你好世界"] };
		return {};
	});
	const copyToClipboard = vi.fn().mockResolvedValue(undefined);
	let control: (value: PinControl) => void = () => undefined;
	vi.stubGlobal("electronAPI", {
		snip,
		copyToClipboard,
		onPinControl: (callback: typeof control) => {
			control = callback;
			return () => undefined;
		},
	});
	render(<SnipWindow />);
	await screen.findByAltText("贴图");
	act(() => control({ action: "run", value: "ocr" }));
	const line = await screen.findByText("hello world");
	expect(line.parentElement?.style.left).toBe("10%");
	const range = document.createRange();
	range.setStart(line.childNodes[0], 6);
	range.setEnd(line.childNodes[0], 11);
	window.getSelection()?.removeAllRanges();
	window.getSelection()?.addRange(range);
	fireEvent.keyDown(window, { key: "c", ctrlKey: true });
	expect(copyToClipboard).toHaveBeenCalledWith("world");
	expect(fireEvent.contextMenu(line)).toBe(false);
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({
			action: "text-menu",
			reader: { selected: "world", source: "hello world", translated: "" },
		}),
	);
	await waitFor(() => expect(window.getSelection()?.toString()).toBe("hello world"));
	fireEvent.click(screen.getByLabelText("复制全部"));
	expect(copyToClipboard).toHaveBeenCalledWith("hello world");
	fireEvent.click(screen.getByLabelText("翻译"));
	const output = await screen.findByText("你好世界");
	window.getSelection()?.selectAllChildren(output);
	expect(fireEvent.contextMenu(output)).toBe(false);
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({
			action: "text-menu",
			reader: { selected: "你好世界", source: "hello world", translated: "你好世界" },
		}),
	);
	expect(snip).not.toHaveBeenCalledWith(expect.objectContaining({ action: "close" }));
	expect(output.parentElement?.style.top).toBe("20%");
	expect(snip.mock.calls.filter(([cmd]) => cmd.action === "read")).toHaveLength(1);
	fireEvent.click(screen.getByLabelText("仅显示译文 · 切换原文对比"));
	expect(screen.getByText("hello world").closest(".snip-interleaved")).toBeTruthy();
	expect(document.querySelector(".snip-compare-panel")).toBeNull();
	expect(screen.getByText("你好世界").classList.contains("snip-interleaved-trans")).toBe(true);
	expect(screen.queryByLabelText("复制译文")).toBeNull();
	expect(screen.queryByLabelText("关闭")).toBeNull();
	const primary = screen.getByLabelText("复制翻译截图");
	expect(primary.getAttribute("data-primary")).toBe("true");
	expect(screen.getByRole("toolbar", { name: "文字操作" }).lastElementChild).toBe(primary);
	fireEvent.click(screen.getByLabelText("原文对比 · 切换仅显示译文"));
	expect(screen.queryByText("hello world")).toBeNull();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByText("你好世界")).toBeNull();
});

it("reveals each credential independently and masks it again without changing it", async () => {
	vi.stubGlobal("electronAPI", {
		snip: vi.fn().mockResolvedValue({
			state: { mode: "settings", config: { ...defaults, key: "secret", token: "private" } },
		}),
	});
	render(<SnipWindow />);
	fireEvent.click(await screen.findByRole("tab", { name: "翻译设置" }));
	const key = (await screen.findByLabelText("API Key")) as HTMLInputElement;
	const token = screen.getByLabelText("GitHub Token") as HTMLInputElement;
	expect([key.type, token.type]).toEqual(["password", "password"]);
	fireEvent.click(screen.getByLabelText("显示 API Key"));
	expect([key.type, token.type]).toEqual(["text", "password"]);
	fireEvent.click(screen.getByLabelText("隐藏 API Key"));
	fireEvent.click(screen.getByLabelText("显示 GitHub Token"));
	expect([key.type, token.type]).toEqual(["password", "text"]);
	fireEvent.click(screen.getByLabelText("隐藏 GitHub Token"));
	expect(token.type).toBe("password");
	expect([key.value, token.value]).toEqual(["secret", "private"]);
});

it("records mouse and keyboard gestures alongside global shortcuts", async () => {
	const snip = vi.fn().mockResolvedValue({ state: { mode: "settings", config: defaults } });
	vi.stubGlobal("electronAPI", { snip });
	render(<SnipWindow />);
	await screen.findByRole("tab", { name: "快捷键", selected: true });
	expect(screen.getByLabelText("截屏快捷键")).toBeTruthy();
	expect(screen.queryByLabelText("翻译引擎")).toBeNull();
	const opacity = screen.getByLabelText("调整透明度");
	const close = screen.getByLabelText("关闭贴图");
	const reset = screen.getByLabelText("重置贴图");
	fireEvent.wheel(opacity, { ctrlKey: true, shiftKey: true, deltaY: 1 });
	fireEvent.doubleClick(close, { ctrlKey: true, altKey: true });
	expect(screen.getByDisplayValue("Ctrl + Alt + 双击左键")).toBe(close);
	fireEvent.mouseDown(close, { button: 1, altKey: true });
	fireEvent.keyDown(reset, { key: "Delete" });
	expect(screen.getByDisplayValue("禁用")).toBe(reset);
	fireEvent.keyDown(reset, { key: "q", altKey: true });
	fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
	expect(snip).toHaveBeenCalledWith({
		action: "configure",
		config: {
			...defaults,
			pinOpacityGesture: "ctrl+shift+wheel",
			pinCloseGesture: "alt+middle",
			pinResetGesture: "alt+q",
		},
	});
	reset.focus();
	fireEvent.keyDown(reset, { key: "Escape" });
	expect(snip).not.toHaveBeenCalledWith({ action: "close" });
	fireEvent.keyDown(window, { key: "Escape" });
	expect(snip).toHaveBeenCalledWith({ action: "close" });
});
