import { expect, it } from "vitest";
import {
	formatPinGesture,
	gestureFromKeyEvent,
	gestureFromMouseEvent,
	matchesOpacityWheel,
	matchesPinClickGesture,
	matchesPinKeyGesture,
	normalizePinGesture,
} from "./pinGestures";

const plain = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
const ctrl = { ...plain, ctrlKey: true };
const shift = { ...plain, shiftKey: true };
const alt = { ...plain, altKey: true };

it("matches only the selected wheel modifier", () => {
	expect(matchesOpacityWheel(ctrl, "ctrl+wheel")).toBe(true);
	expect(matchesOpacityWheel(shift, "shift+wheel")).toBe(true);
	expect(matchesOpacityWheel(alt, "alt+wheel")).toBe(true);
	expect(matchesOpacityWheel({ ...ctrl, shiftKey: true }, "ctrl+wheel")).toBe(false);
	expect(matchesOpacityWheel(plain, "ctrl+wheel")).toBe(false);
	expect(matchesOpacityWheel(ctrl, "none")).toBe(false);
});
it("distinguishes plain and modified clicks", () => {
	expect(matchesPinClickGesture("middle", plain, "middle")).toBe(true);
	expect(matchesPinClickGesture("dblclick", plain, "dblclick")).toBe(true);
	expect(matchesPinClickGesture("dblclick", ctrl, "ctrl+dblclick")).toBe(true);
	expect(matchesPinClickGesture("dblclick", shift, "shift+dblclick")).toBe(true);
	expect(matchesPinClickGesture("middle", ctrl, "middle")).toBe(false);
	expect(matchesPinClickGesture("dblclick", ctrl, "dblclick")).toBe(false);
	expect(matchesPinClickGesture("dblclick", alt, "dblclick")).toBe(false);
	expect(matchesPinClickGesture("middle", plain, "none")).toBe(false);
});
it("requires Ctrl alone with W or 0", () => {
	expect(matchesPinKeyGesture({ ...ctrl, key: "W" }, "ctrl+w")).toBe(true);
	expect(matchesPinKeyGesture({ ...ctrl, key: "0" }, "ctrl+0")).toBe(true);
	for (const event of [
		plain,
		{ ...plain, metaKey: true },
		{ ...ctrl, altKey: true },
		{ ...ctrl, shiftKey: true },
	]) {
		expect(matchesPinKeyGesture({ ...event, key: "w" }, "ctrl+w")).toBe(false);
	}
	expect(matchesPinKeyGesture({ ...ctrl, key: "0" }, "none")).toBe(false);
	expect(matchesPinKeyGesture({ ...ctrl, key: "w" }, "ctrl+0")).toBe(false);
});

it("normalizes and displays custom gestures", () => {
	expect(normalizePinGesture(" Shift + Option + Control + Esc ")).toBe("ctrl+alt+shift+escape");
	expect(normalizePinGesture(" ")).toBe("space");
	expect(normalizePinGesture("")).toBe("none");
	expect(formatPinGesture("ctrl+shift+wheel")).toBe("Ctrl + Shift + 滚轮");
	expect(formatPinGesture("alt+middle")).toBe("Alt + 中键单击");
	expect(formatPinGesture("ctrl+alt+dblclick")).toBe("Ctrl + Alt + 双击左键");
	expect(formatPinGesture("ctrl+w")).toBe("Ctrl + W");
	expect(formatPinGesture("none")).toBe("禁用");
});

it("matches the complete modifier set and reserves plain wheel for zoom", () => {
	const ctrlShift = { ...ctrl, shiftKey: true };
	expect(gestureFromMouseEvent("wheel", plain)).toBe("");
	expect(matchesOpacityWheel(plain, "wheel")).toBe(false);
	expect(matchesOpacityWheel(ctrlShift, "ctrl+shift+wheel")).toBe(true);
	expect(matchesPinClickGesture("middle", alt, "alt+middle")).toBe(true);
	expect(matchesPinClickGesture("dblclick", { ...ctrl, altKey: true }, "ctrl+alt+dblclick")).toBe(
		true,
	);
	expect(matchesPinClickGesture("middle", { ...alt, metaKey: true }, "alt+middle")).toBe(false);
	expect(matchesPinKeyGesture({ ...alt, key: "Q" }, "alt+q")).toBe(true);
	expect(matchesPinKeyGesture({ ...ctrlShift, key: "0" }, "ctrl+shift+0")).toBe(true);
	expect(matchesPinKeyGesture({ ...plain, key: "r" }, "r")).toBe(true);
	expect(matchesPinKeyGesture({ ...plain, key: " " }, "space")).toBe(true);
	for (const key of ["Control", "Alt", "Shift", "Meta", "wheel", "middle", "dblclick", "none"])
		expect(gestureFromKeyEvent({ ...plain, key })).toBe("");
});
