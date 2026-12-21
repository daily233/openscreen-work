import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { renameSyncWithFallback } from "./atomic-rename";

export type AppIconStyle = "glass" | "classic";
export const DEFAULT_APP_ICON_STYLE: AppIconStyle = "glass";
let cachedStyle: AppIconStyle | undefined;

export function normalizeAppIconStyle(value: unknown): AppIconStyle {
	return value === "classic" ? "classic" : DEFAULT_APP_ICON_STYLE;
}

export function appIconFilename(style: AppIconStyle): string {
	return style === "classic" ? "openscreen-classic.png" : "openscreen.png";
}

export function resolveAppIconPath(publicDir: string, style: AppIconStyle): string {
	return path.join(publicDir, appIconFilename(style));
}

export function readAppIconStyle(userData: string): AppIconStyle {
	try {
		const data = fs.readFileSync(path.join(userData, "app-icon.json"), "utf8");
		return normalizeAppIconStyle(JSON.parse(data)?.style);
	} catch {
		return DEFAULT_APP_ICON_STYLE;
	}
}

export function writeAppIconStyle(userData: string, style: AppIconStyle): AppIconStyle {
	const next = normalizeAppIconStyle(style);
	const destination = path.join(userData, "app-icon.json");
	const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
	try {
		fs.writeFileSync(temporary, `${JSON.stringify({ style: next })}\n`, "utf8");
		renameSyncWithFallback(temporary, destination);
		return next;
	} catch (error) {
		try {
			fs.rmSync(temporary, { force: true });
		} catch {
			/* Best-effort cleanup. */
		}
		console.warn("[app-icon] Could not save preference", error);
		return readAppIconStyle(userData);
	}
}

export function getAppIconStyle(): AppIconStyle {
	if (cachedStyle) return cachedStyle;
	try {
		const dir = app?.getPath?.("userData");
		if (dir) cachedStyle = readAppIconStyle(dir);
	} catch {
		return DEFAULT_APP_ICON_STYLE;
	}
	return cachedStyle ?? DEFAULT_APP_ICON_STYLE;
}

export function setAppIconStyle(style: AppIconStyle): AppIconStyle {
	try {
		const dir = app?.getPath?.("userData");
		if (!dir) return DEFAULT_APP_ICON_STYLE;
		cachedStyle = writeAppIconStyle(dir, style);
		return cachedStyle;
	} catch {
		return DEFAULT_APP_ICON_STYLE;
	}
}

export function getAppIconPath(style = getAppIconStyle()): string | undefined {
	const publicDir = process.env.VITE_PUBLIC || path.join(process.env.APP_ROOT || "", "dist");
	const filename = resolveAppIconPath(publicDir, style);
	return fs.existsSync(filename) ? filename : undefined;
}
