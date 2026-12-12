// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SnipWindow } from "./SnipWindow";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});
it("translates edited OCR text and copies through the Electron bridge", async () => {
	const snip = vi
		.fn()
		.mockResolvedValueOnce({ state: { mode: "ocr" } })
		.mockResolvedValueOnce({ text: "文字" })
		.mockResolvedValueOnce({ text: "hello" });
	const copyToClipboard = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal("electronAPI", { snip, copyToClipboard });
	render(<SnipWindow />);
	fireEvent.change(await screen.findByDisplayValue("文字"), { target: { value: "你好" } });
	fireEvent.click(screen.getByText("翻译"));
	fireEvent.click(await screen.findByText("复制译文"));
	expect(snip).toHaveBeenCalledWith({ action: "submit", text: "你好" });
	expect(copyToClipboard).toHaveBeenCalledWith("hello");
	await screen.findByText("已复制");
});
