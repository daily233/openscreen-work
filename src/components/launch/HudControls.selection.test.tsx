// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
	clearHudSelection,
	type HudSelectionKind,
} from "../../../electron/ipc/clearHudSelection";
import { HudRegionButton, HudSourceButton } from "./HudControls";

vi.mock("../ui/tooltip", () => ({
	Tooltip: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function setup(mode: HudSelectionKind, recording = false) {
	const state = {
		mode,
		recording,
		stopWatcher: vi.fn(),
		clearRegion: vi.fn(),
		clearHighlight: vi.fn(),
		clearSource: vi.fn(),
	};
	const clear = vi.fn(async (kind: HudSelectionKind) => {
		clearHudSelection(kind, state);
	});
	vi.stubGlobal("electronAPI", { clearHudSelection: clear });
	const pick = vi.fn();
	render(
		<>
			<HudSourceButton
				vertical={false}
				label="Window"
				tooltip="Select window"
				disabled={recording}
				onClick={pick}
			/>
			<HudRegionButton
				label="Region"
				active={mode === "region"}
				recording={recording}
				onClick={pick}
			/>
		</>,
	);
	return { state, clear, pick };
}

it.each(["window", "region"] as const)("right-click clears the %s and its frame", (kind) => {
	const { state, clear, pick } = setup(kind);
	const button = screen.getByTestId(
		kind === "window" ? "launch-source-selector-button" : "launch-region-button",
	);
	expect(fireEvent.contextMenu(button)).toBe(false);
	expect(clear).toHaveBeenCalledWith(kind);
	expect(state.stopWatcher).toHaveBeenCalledOnce();
	expect(state.clearHighlight).toHaveBeenCalledOnce();
	expect(state.clearSource).toHaveBeenCalledOnce();
	expect(state.clearRegion).toHaveBeenCalledTimes(kind === "region" ? 1 : 0);
	expect(pick).not.toHaveBeenCalled();
});

it.each(["window", "region"] as const)("preserves the %s during recording", (kind) => {
	const { state, clear } = setup(kind, true);
	fireEvent.contextMenu(screen.getByTestId("launch-source-selector-button"));
	fireEvent.contextMenu(screen.getByTestId("launch-region-button"));
	expect(clear).not.toHaveBeenCalled();
	expect(clearHudSelection(kind, state)).toBe(false);
	expect(state.stopWatcher).not.toHaveBeenCalled();
	expect(state.clearRegion).not.toHaveBeenCalled();
	expect(state.clearHighlight).not.toHaveBeenCalled();
	expect(state.clearSource).not.toHaveBeenCalled();
});

it("does not dismiss a region through the window button", () => {
	const { state } = setup("region");
	fireEvent.contextMenu(screen.getByTestId("launch-source-selector-button"));
	expect(state.clearHighlight).not.toHaveBeenCalled();
	expect(state.clearSource).not.toHaveBeenCalled();
});

it("does not dismiss a window through the inactive region button", () => {
	const { state, clear } = setup("window");
	fireEvent.contextMenu(screen.getByTestId("launch-region-button"));
	expect(clear).not.toHaveBeenCalled();
	expect(state.clearHighlight).not.toHaveBeenCalled();
	expect(state.clearSource).not.toHaveBeenCalled();
});
