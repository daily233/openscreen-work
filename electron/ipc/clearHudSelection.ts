export type HudSelectionKind = "window" | "region";

interface SelectionState {
	recording: boolean;
	mode: HudSelectionKind | "none";
	stopWatcher: () => void;
	clearRegion: () => void;
	clearHighlight: () => void;
	clearSource: () => void;
}

export function clearHudSelection(kind: HudSelectionKind, state: SelectionState): boolean {
	if (state.recording || (kind !== "window" && kind !== "region")) return false;
	if (state.mode !== kind) return false;

	state.stopWatcher();
	if (kind === "region") state.clearRegion();
	state.clearHighlight();

	// A remembered window would otherwise reattach on the next HUD focus,
	// including after dismissing a region that superseded that window.
	state.clearSource();

	return true;
}
