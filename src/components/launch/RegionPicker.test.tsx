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
