// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PinControl, SnipCommand, SnipOverlayEvent } from "../../../electron/snipCore";
import { SnipOverlay } from "./SnipOverlay";
import { computeComparisonPanelLayout, SnipSelection } from "./SnipSelection";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function capture(selected = false, nativeBackdrop = false, begin = true, boxed = false) {
	const drawImage = vi.fn();
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		getImageData: (_x: number, _y: number, w: number, h: number) => ({
			data: new Uint8ClampedArray(w * h * 4).fill(32),
		}),
		createImageData: () => ({ data: new Uint8ClampedArray(4) }),
		putImageData: vi.fn(),
		drawImage,
		scale: vi.fn(),
		fillRect: vi.fn(),
		fillText: vi.fn(),
		measureText: () => ({ width: 40 }),
	} as unknown as CanvasRenderingContext2D);
	const snip = vi.fn(async ({ action }: SnipCommand) => {
		if (action === "pixel-sample")
			return {
				patch: {
					width: 1,
					height: 1,
					pixels: new Uint8Array([56, 189, 248, 255]),
					center: { r: 56, g: 189, b: 248 },
				},
			};
		if (action === "selection-source")
			return { frame: { width: 1, height: 1, bitmap: new Uint8Array(4) } };
		if (action === "copy" || action === "save" || action === "pin") return { done: true };
		if (action === "read" && boxed)
			return {
				text: "source",
				lines: [{ text: "source", box: { x: 0.9, y: 0.1, width: 0.1, height: 0.5 } }],
			};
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
	if (begin)
		act(() => {
			publish({
				type: "begin",
				generation: 7,
				autoPin: false,
				bounds,
				nativeBackdrop,
			});
			if (selected) publish({ type: "selection", settled: true, toolbar: true, rect: bounds });
		});
	const surface = container.querySelector(".snip-surface") as HTMLElement;
	return { surface, snip, publish, drawImage };
}

const close = { action: "close", generation: 7 };

it("keeps a warm dim veil and acknowledges only the current generation after two frames", () => {
	vi.useFakeTimers();
	try {
		const { surface, snip, publish } = capture(false, true, false);
		const expectDim = () =>
			expect(
				surface.querySelector<HTMLElement>("[style*='background-color']")?.style.backgroundColor,
			).toBe("rgba(0, 0, 0, 0.35)");
		expectDim();
		const begin = (generation: number) =>
			publish({
				type: "begin",
				generation,
				autoPin: false,
				nativeBackdrop: true,
				bounds: { x: 0, y: 0, width: 1200, height: 800 },
			});
		act(() => begin(6));
		act(() => begin(7));
		vi.advanceTimersToNextFrame();
		expect(snip.mock.calls).toEqual([[{ action: "overlay-online" }]]);
		vi.advanceTimersToNextFrame();
		expect(snip).toHaveBeenCalledWith({ action: "overlay-painted", generation: 7 });
		act(() => begin(8));
		act(() => publish({ type: "clear" }));
		vi.advanceTimersByTime(100);
		expectDim();
		expect(snip).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

it("keeps the native cutout transparent while loading editing pixels", async () => {
	const { surface, snip } = capture(true, true);
	await vi.waitFor(() =>
		expect(snip).toHaveBeenCalledWith({ action: "selection-source", generation: 7 }),
	);
	expect(surface.querySelector(".overflow-hidden > canvas")).toBeNull();
});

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
	const canvas = surface.querySelector(".overflow-hidden > canvas:not(.size-full)");
	expect(canvas?.parentElement?.style.width).toBe("100px");
	await act(async () => select(false, 160));
	const resized = surface.querySelector(".overflow-hidden > canvas:not(.size-full)");
	expect(resized).not.toBe(canvas);
	expect(resized?.parentElement?.style.width).toBe("160px");
	await act(async () => select(true, 160));
	fireEvent.doubleClick(surface.querySelector(".outline-emerald-400") as HTMLElement);
	expect(snip).toHaveBeenCalledWith(expect.objectContaining({ action: "copy", generation: 7 }));
});

it.each([
	["复制翻译截图", "copy"],
	["保存翻译截图", "save"],
	["贴图翻译结果", "pin"],
])("exports %s with the current generation and no ink", async (label, action) => {
	const { publish, snip } = capture();
	const image = "data:image/png;base64,AA==";
	vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(image);
	await act(async () =>
		publish({
			type: "selection",
			toolbar: true,
			settled: true,
			rect: { x: 1080, y: 760, width: 90, height: 28 },
		}),
	);
	fireEvent.click(screen.getByTitle("翻译"));
	expect((screen.getByLabelText(label) as HTMLButtonElement).disabled).toBe(true);
	const result = await screen.findByText("translated");
	expect((result.closest(".snip-document") as HTMLElement).style.width).toBe("300px");
	expect(screen.queryByLabelText("复制译文")).toBeNull();
	expect(screen.queryByLabelText("关闭")).toBeNull();
	const primary = screen.getByLabelText("复制翻译截图");
	expect(primary.getAttribute("data-primary")).toBe("true");
	expect(screen.getByRole("toolbar", { name: "文字操作" }).lastElementChild).toBe(primary);
	fireEvent.click(screen.getByLabelText(label));
	expect(snip).toHaveBeenCalledWith({ action, generation: 7, image });
	await vi.waitFor(() => expect(snip).toHaveBeenCalledWith(close));
});

it("uses the detached controls for a short pin and keeps it open after export", async () => {
	const { snip } = capture();
	let control: (event: PinControl) => void = () => undefined;
	vi.stubGlobal("electronAPI", {
		snip,
		onPinControl: (fn: typeof control) => {
			control = fn;
		},
	});
	const image = "data:image/png;base64,AA==";
	vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(image);
	const rect = { x: 0, y: 0, width: 90, height: 28 };
	const cancel = vi.fn();
	render(
		<>
			<canvas width={180} height={56} data-frozen="pin" />
			<SnipSelection
				pin={{ replace: vi.fn() }}
				rect={rect}
				bounds={rect}
				cancel={cancel}
				autoPin={false}
			/>
		</>,
	);
	await act(async () => control({ action: "run", value: "translate" }));
	expect(snip).toHaveBeenCalledWith({
		action: "pin-toolbar-state",
		toolbarState: expect.objectContaining({ visible: true, translationReady: true }),
	});
	for (const action of ["copy", "save"] as const) {
		await act(async () => control({ action: "run", value: action }));
		expect(snip).toHaveBeenCalledWith({ action, image });
		expect(screen.getByRole("status").textContent).toBe(
			action === "copy" ? "已复制图片" : "已保存",
		);
	}
	expect(cancel).not.toHaveBeenCalled();
});

it("gives a boxed translation room outside the selection and compares beside the original", async () => {
	const { publish } = capture(false, false, true, true);
	await act(async () =>
		publish({
			type: "selection",
			toolbar: true,
			settled: true,
			rect: { x: 10, y: 10, width: 220, height: 64 },
		}),
	);
	fireEvent.click(screen.getByTitle("翻译"));
	const result = await screen.findByText("translated");
	expect(result.closest(".snip-translated")).toBeTruthy();
	expect((result.closest(".snip-phrase") as HTMLElement).style.getPropertyValue("--room")).toBe(
		"280px",
	);
	const phrase = result.closest<HTMLElement>(".snip-phrase");
	expect(phrase?.style.getPropertyValue("--phrase-bg")).toBe("rgb(32, 32, 32)");
	expect(phrase?.style.getPropertyValue("--phrase-ink")).toBe("#f8fafc");
	const original = phrase?.closest(".snip-translated")?.parentElement;
	fireEvent.click(screen.getByRole("switch", { name: "仅显示译文 · 切换原文对比" }));
	const panel = screen.getByText("translated").closest<HTMLElement>(".snip-compare-panel");
	expect(panel?.dataset.side).toBe("below");
	expect(panel?.style.top).toBe("82px");
	expect(panel?.querySelector(".snip-compare-canvas")).toBeTruthy();
	expect(panel?.querySelector(".snip-translated")).toBeTruthy();
	expect(original?.querySelector(".snip-phrase")).toBeNull();
	expect(screen.getByRole("toolbar").parentElement?.style.transform).toContain("156px");
});

it("fits comparisons within bounds and switches axes when necessary", () => {
	const bounds = { x: 0, y: 0, width: 800, height: 600 };
	expect(computeComparisonPanelLayout(bounds, bounds)).toBeNull();
	expect(
		computeComparisonPanelLayout({ x: 500, y: 100, width: 250, height: 400 }, bounds)?.side,
	).toBe("left");
	expect(
		computeComparisonPanelLayout({ x: 20, y: 40, width: 480, height: 520 }, bounds),
	).toMatchObject({ side: "right", x: 508, width: 284 });
	expect(
		computeComparisonPanelLayout({ x: 100, y: 420, width: 400, height: 140 }, bounds)?.side,
	).toBe("above");
});

it("floats comparison text for a tiny boxed selection", async () => {
	const { publish } = capture(false, false, true, true);
	await act(async () =>
		publish({
			type: "selection",
			toolbar: true,
			settled: true,
			rect: { x: 10, y: 10, width: 90, height: 28 },
		}),
	);
	fireEvent.click(screen.getByTitle("翻译"));
	await screen.findByText("translated");
	fireEvent.click(screen.getByRole("switch", { name: "仅显示译文 · 切换原文对比" }));
	const card = screen.getByText("source").closest<HTMLElement>(".snip-document");
	expect(card?.style.width).toBe("300px");
	expect(screen.getByText("translated").closest(".snip-document")).toBe(card);
});

it("offers compact OCR actions and translation choices", async () => {
	capture(true, false, true, true);
	fireEvent.click(screen.getByTitle("提取文字"));
	fireEvent.click(await screen.findByLabelText("编辑"));
	expect(screen.getByLabelText("识别文字")).toBeTruthy();
	expect(screen.getByLabelText("复制全部").querySelector("svg")).toBeTruthy();
	fireEvent.click(screen.getByLabelText("翻译"));
	await screen.findByText("translated");
	expect(screen.getByTitle("目标语言：中文").getAttribute("data-compact")).toBe("true");
	fireEvent.click(screen.getByLabelText("翻译引擎"));
	expect(screen.getByRole("button", { name: "Google 翻译" }).querySelector("svg")).toBeTruthy();
});

it("resets guides across release, focus changes and capture generations", () => {
	const { surface, publish } = capture();
	const guide = () => surface.querySelector(".snip-guide-x");
	expect(guide()).toBeNull();
	for (const release of [
		() => fireEvent.keyUp(window, { key: "g" }),
		() => fireEvent.blur(window),
		() => fireEvent(document, new Event("visibilitychange")),
		() =>
			act(() =>
				publish({
					type: "begin",
					generation: 8,
					bounds: { x: 0, y: 0, width: 100, height: 100 },
					autoPin: false,
					guideShortcut: "Alt+G",
				}),
			),
	]) {
		fireEvent.keyDown(window, { key: "g" });
		expect(guide()).toBeTruthy();
		release();
		expect(guide()).toBeNull();
	}
	fireEvent.keyDown(window, { key: "g" });
	expect(guide()).toBeNull();
	fireEvent.keyDown(window, { key: "g", altKey: true });
	expect(guide()).toBeTruthy();
	act(() => publish({ type: "clear" }));
	expect(guide()).toBeNull();
});
it.each([
	true,
	false,
])("samples across the surface, copies without starting a drag (selected %s)", async (selected) => {
	const { surface, snip } = capture(selected);
	const copy = vi.fn(async () => undefined);
	window.electronAPI.copyToClipboard = copy;
	fireEvent.keyDown(window, { key: "c" });
	fireEvent(surface, new MouseEvent("pointermove", { bubbles: true, clientX: 23, clientY: 45 }));
	expect(await screen.findByText("#38BDF8")).toBeTruthy();
	expect(snip).toHaveBeenCalledWith({ action: "pixel-sample", generation: 7, x: 23, y: 45 });
	await act(async () => {
		fireEvent(
			surface,
			new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 26, clientY: 48 }),
		);
	});
	expect(copy).toHaveBeenCalledWith("#38BDF8");
	expect(screen.getByText("已复制 #38BDF8")).toBeTruthy();
	expect(snip).not.toHaveBeenCalledWith(expect.objectContaining({ action: "selection-start" }));
	await act(async () => {
		fireEvent.keyDown(window, { key: "Enter", shiftKey: true });
	});
	expect(copy).toHaveBeenLastCalledWith("rgb(56, 189, 248)");
	fireEvent.keyUp(window, { key: "c" });
	expect(screen.queryByText("#38BDF8")).toBeNull();
});

it("leaves translation on Escape", async () => {
	capture(true);
	fireEvent.click(screen.getByTitle("翻译"));
	await screen.findByText("translated");
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByText("translated")).toBeNull();
});
