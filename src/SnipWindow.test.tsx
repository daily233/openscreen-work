// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults, type PinControl } from "../electron/snipCore";
import { SnipWindow } from "./SnipWindow";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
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
	fireEvent.change(await screen.findByLabelText("API Key"), { target: { value: "sample-key" } });
	await waitFor(() => expect(document.querySelector('option[value="sample-model"]')).toBeTruthy(), {
		timeout: 3000,
	});
	expect(snip).toHaveBeenCalledWith({
		action: "models",
		provider: { base: "https://example.test/v1", key: "sample-key" },
	});
	fireEvent.change(screen.getByLabelText("可用模型"), { target: { value: "sample-model" } });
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
			return () => {};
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
	fireEvent.click(screen.getByRole("button", { name: "AI 精翻" }));
	expect(snip).toHaveBeenCalledWith(
		expect.objectContaining({ action: "submit", engine: "ai", batch: ["你好"] }),
	);
});
