// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
	HUD_THEME_STORAGE_KEY,
	normalizeHudTheme,
	readHudTheme,
	useHudTheme,
	writeHudTheme,
} from "./hudTheme";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	localStorage.removeItem(HUD_THEME_STORAGE_KEY);
	delete document.documentElement.dataset.hudTheme;
});

it("defaults to crystal for missing or unknown settings", () => {
	for (const value of [null, undefined, {}, "dark", "glass-light"])
		expect(normalizeHudTheme(value)).toBe("glass-light");
	expect(readHudTheme()).toBe("glass-light");
	expect(writeHudTheme("glass-dark")).toBe("glass-dark");
	expect(readHudTheme()).toBe("glass-dark");
});

it("synchronizes mounted controls even when persistence fails", () => {
	vi.stubGlobal("localStorage", undefined);
	const a = renderHook(useHudTheme);
	const b = renderHook(useHudTheme);
	expect(a.result.current[0]).toBe("glass-light");
	act(() => a.result.current[1]("glass-dark"));
	expect(b.result.current[0]).toBe("glass-dark");
	expect(document.documentElement.dataset.hudTheme).toBe("glass-dark");
});

it("restores the saved appearance and handles cross-window changes and removal", () => {
	localStorage.setItem(HUD_THEME_STORAGE_KEY, "glass-dark");
	const { result } = renderHook(useHudTheme);
	expect(document.documentElement.dataset.hudTheme).toBe("glass-dark");
	function sync(key: string | null, newValue: string | null) {
		act(() => {
			window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
		});
	}
	sync("other", null);
	expect(result.current[0]).toBe("glass-dark");
	sync(HUD_THEME_STORAGE_KEY, null);
	expect(result.current[0]).toBe("glass-light");
	sync(HUD_THEME_STORAGE_KEY, "glass-dark");
	expect(result.current[0]).toBe("glass-dark");
	sync(null, null);
	expect(document.documentElement.dataset.hudTheme).toBe("glass-light");
});
