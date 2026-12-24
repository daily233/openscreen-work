// @vitest-environment jsdom
import { expect, it } from "vitest";
import { isShortcutReleased, matchesHoldShortcut } from "./snipHotkeys";

it.each([
	["g", "KeyG", "G"],
	["ç", "KeyC", "c"],
	[" ", "Space", "Space"],
	["F2", "F2", "f2"],
	["Alt", "AltLeft", "ALT"],
	["Shift", "ShiftRight", "Shift"],
	["Control", "ControlLeft", "ctrl"],
])("matches %s or its physical code", (key, code, binding) => {
	const e = new KeyboardEvent("keydown", { key, code });
	expect(matchesHoldShortcut(e, binding)).toBe(true);
	expect(isShortcutReleased(e, binding)).toBe(true);
	expect(matchesHoldShortcut(e, "")).toBe(false);
});
it("requires exact modifiers and releases on any chord member", () => {
	const e = new KeyboardEvent("keydown", { key: "C", ctrlKey: true, shiftKey: true });
	expect(matchesHoldShortcut(e, "ctrl + Shift + C")).toBe(true);
	expect(matchesHoldShortcut(e, "C")).toBe(false);
	expect(matchesHoldShortcut(e, "Alt+C")).toBe(false);
	for (const key of ["Control", "Shift", "c", "x"])
		expect(isShortcutReleased(new KeyboardEvent("keyup", { key }), "Ctrl+Shift+C")).toBe(
			key !== "x",
		);
	expect(isShortcutReleased(new KeyboardEvent("keyup", { key: "Shift" }), "C")).toBe(false);
});
it.each(["input", "select", "textarea", "div"])("ignores editing in %s", (tag) => {
	const node = document.createElement(tag);
	if (tag === "div") node.setAttribute("contenteditable", "true");
	const e = new KeyboardEvent("keydown", { key: "g", altKey: true });
	expect(matchesHoldShortcut(e, "Alt+G")).toBe(true);
	node.dispatchEvent(e);
	expect(matchesHoldShortcut(e, "Alt+G")).toBe(false);
	expect(isShortcutReleased(e, "Alt+G")).toBe(true);
});
