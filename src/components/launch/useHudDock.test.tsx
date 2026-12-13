// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HudEdge } from "../../../electron/hudWindowBounds";
import { useHudDock } from "./useHudDock";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("waits for idle, wakes on hover and cancels pending collapse while busy or undocked", () => {
	vi.useFakeTimers();
	let dock: (edge: HudEdge | null) => void = () => undefined;
	vi.stubGlobal("electronAPI", {
		onHudOverlayDock: (callback: typeof dock) => {
			dock = callback;
			return () => undefined;
		},
	});
	const { result, rerender } = renderHook((busy: boolean) => useHudDock(busy), {
		initialProps: false,
	});
	const advance = (ms: number) =>
		act(() => {
			vi.advanceTimersByTime(ms);
		});
	act(() => dock("bottom"));
	advance(449);
	expect(result.current.collapsed).toBe(false);
	advance(1);
	expect(result.current.collapsed).toBe(true);
	act(() => result.current.setHovered(true));
	expect(result.current.collapsed).toBe(false);
	advance(1000);
	expect(result.current.collapsed).toBe(false);
	act(() => result.current.setHovered(false));
	advance(300);
	rerender(true);
	advance(1000);
	expect(result.current.collapsed).toBe(false);
	rerender(false);
	act(() => result.current.setDragging(true));
	advance(1000);
	expect(result.current.collapsed).toBe(false);
	act(() => result.current.setDragging(false));
	advance(450);
	expect(result.current.collapsed).toBe(true);
	act(() => dock(null));
	advance(1000);
	expect(result.current.collapsed).toBe(false);
});
