import type { PinMouseKeyGesture, PinOpacityGesture } from "../../../electron/snipCore";

type Modifiers = { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey?: boolean };
export type PinGestures = {
	opacity: PinOpacityGesture;
	close: PinMouseKeyGesture;
	reset: PinMouseKeyGesture;
};

const modifiers = ["ctrl", "alt", "shift"];
const aliases = new Map([
	["control", "ctrl"],
	["option", "alt"],
	["esc", "escape"],
	["spacebar", "space"],
	["滚轮", "wheel"],
	["双击左键", "dblclick"],
	["中键单击", "middle"],
	["禁用", "none"],
]);
const names = new Map([
	["ctrl", "Ctrl"],
	["alt", "Alt"],
	["shift", "Shift"],
	["wheel", "滚轮"],
	["middle", "中键单击"],
	["dblclick", "双击左键"],
	["none", "禁用"],
	["space", "Space"],
	["escape", "Esc"],
	["backspace", "Backspace"],
	["delete", "Delete"],
	["plus", "+"],
]);

export function normalizePinGesture(raw: string): string {
	if (raw === " ") return "space";
	const parts = raw
		.trim()
		.toLowerCase()
		.replace(/(^|\+\s*)\+$/, "$1plus")
		.split("+")
		.map((part) => part.trim())
		.map((part) => aliases.get(part) ?? part);
	const trigger = parts.pop();
	if (
		!trigger ||
		trigger === "none" ||
		trigger === "meta" ||
		modifiers.includes(trigger) ||
		parts.some((part) => !modifiers.includes(part))
	)
		return "none";
	return [...modifiers.filter((mod) => parts.includes(mod)), trigger].join("+");
}

export function formatPinGesture(gesture: string): string {
	return normalizePinGesture(gesture)
		.split("+")
		.map((part) => names.get(part) ?? part.toUpperCase())
		.join(" + ");
}

function combo(e: Modifiers, trigger: string) {
	if (e.metaKey) return "";
	return [e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && "shift", trigger]
		.filter(Boolean)
		.join("+");
}

export function gestureFromMouseEvent(kind: "wheel" | "dblclick" | "middle", e: Modifiers): string {
	if (kind === "wheel" && !(e.ctrlKey || e.altKey || e.shiftKey)) return "";
	return combo(e, kind);
}

export function gestureFromKeyEvent(e: Modifiers & { key: string }): string {
	const trigger = normalizePinGesture(e.key);
	if (["none", "wheel", "dblclick", "middle"].includes(trigger) || trigger.includes("+")) return "";
	return combo(e, trigger);
}

export function matchesOpacityWheel(e: Modifiers, gesture: PinOpacityGesture): boolean {
	return gestureFromMouseEvent("wheel", e) === normalizePinGesture(gesture);
}

export function matchesPinClickGesture(
	kind: "dblclick" | "middle",
	e: Modifiers,
	gesture: PinMouseKeyGesture,
): boolean {
	return gestureFromMouseEvent(kind, e) === normalizePinGesture(gesture);
}

export function matchesPinKeyGesture(
	e: Modifiers & { key: string },
	gesture: PinMouseKeyGesture,
): boolean {
	return gestureFromKeyEvent(e) === normalizePinGesture(gesture);
}
