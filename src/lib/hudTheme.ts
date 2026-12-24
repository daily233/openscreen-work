import { useEffect, useLayoutEffect, useState } from "react";
import "./hudTheme.css";

export type HudTheme = "glass-light" | "glass-dark";
export const DEFAULT_HUD_THEME: HudTheme = "glass-light";
export const HUD_THEME_STORAGE_KEY = "openscreen-hud-theme";
export const HUD_THEME_EVENT = "openscreen-hud-theme-change";

export function normalizeHudTheme(value: unknown): HudTheme {
	return value === "glass-dark" ? value : DEFAULT_HUD_THEME;
}

export function readHudTheme(): HudTheme {
	try {
		return normalizeHudTheme(localStorage.getItem(HUD_THEME_STORAGE_KEY));
	} catch {
		return DEFAULT_HUD_THEME;
	}
}

export function applyHudThemeAttribute(theme: HudTheme): void {
	if (typeof document !== "undefined") document.documentElement.dataset.hudTheme = theme;
}

export function writeHudTheme(theme: HudTheme): HudTheme {
	const next = normalizeHudTheme(theme);
	try {
		localStorage.setItem(HUD_THEME_STORAGE_KEY, next);
	} catch {
		/* Keep in-memory switching available when storage is blocked. */
	}
	applyHudThemeAttribute(next);
	if (typeof window !== "undefined")
		window.dispatchEvent(new CustomEvent(HUD_THEME_EVENT, { detail: next }));
	return next;
}

export function useHudTheme(): [HudTheme, (next: HudTheme) => void] {
	const [theme, setTheme] = useState(readHudTheme);
	useLayoutEffect(() => applyHudThemeAttribute(theme), [theme]);
	useEffect(() => {
		function onStorage(event: StorageEvent) {
			if (event.key === HUD_THEME_STORAGE_KEY || event.key === null)
				setTheme(normalizeHudTheme(event.newValue));
		}
		function onChange(event: Event) {
			setTheme(normalizeHudTheme((event as CustomEvent<unknown>).detail));
		}
		window.addEventListener("storage", onStorage);
		window.addEventListener(HUD_THEME_EVENT, onChange);
		return () => {
			window.removeEventListener("storage", onStorage);
			window.removeEventListener(HUD_THEME_EVENT, onChange);
		};
	}, []);
	return [theme, writeHudTheme];
}
