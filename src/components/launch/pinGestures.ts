import type { PinMouseKeyGesture, PinOpacityGesture } from "../../../electron/snipCore";

type Modifiers = { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey?: boolean };
export type PinGestures = {
	opacity: PinOpacityGesture;
	close: PinMouseKeyGesture;
	reset: PinMouseKeyGesture;
};

export function matchesOpacityWheel(e: Modifiers, gesture: PinOpacityGesture): boolean {
	if (e.metaKey || !(e.ctrlKey || e.altKey || e.shiftKey)) return false;
	return (
		e.ctrlKey === (gesture === "ctrl+wheel") &&
		e.altKey === (gesture === "alt+wheel") &&
		e.shiftKey === (gesture === "shift+wheel")
	);
}

export function matchesPinClickGesture(
	kind: "dblclick" | "middle",
	e: Modifiers,
	gesture: PinMouseKeyGesture,
): boolean {
	if (e.metaKey || e.altKey || (e.ctrlKey && e.shiftKey)) return false;
	if (!e.ctrlKey && !e.shiftKey) return gesture === kind;
	return kind === "dblclick" && gesture === (e.ctrlKey ? "ctrl+dblclick" : "shift+dblclick");
}

export function matchesPinKeyGesture(
	e: Modifiers & { key: string; metaKey: boolean },
	gesture: PinMouseKeyGesture,
): boolean {
	if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
	return (
		(gesture === "ctrl+w" && e.key.toLowerCase() === "w") || (gesture === "ctrl+0" && e.key === "0")
	);
}
