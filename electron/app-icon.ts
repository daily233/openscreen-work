import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as electron from "electron";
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
		const dir = electron.app?.getPath?.("userData");
		if (dir) cachedStyle = readAppIconStyle(dir);
	} catch {
		return DEFAULT_APP_ICON_STYLE;
	}
	return cachedStyle ?? DEFAULT_APP_ICON_STYLE;
}

export function setAppIconStyle(style: AppIconStyle): AppIconStyle {
	try {
		const dir = electron.app?.getPath?.("userData");
		if (!dir) return DEFAULT_APP_ICON_STYLE;
		cachedStyle = writeAppIconStyle(dir, style);
		return cachedStyle;
	} catch {
		return DEFAULT_APP_ICON_STYLE;
	}
}

function publicDir() {
	return process.env.VITE_PUBLIC || path.join(process.env.APP_ROOT || "", "dist");
}

export function getAppIconPath(style = getAppIconStyle()): string | undefined {
	const filename = resolveAppIconPath(publicDir(), style);
	return fs.existsSync(filename) ? filename : undefined;
}

export function appIcoFilename(style: AppIconStyle): string {
	return style === "classic" ? "icon-classic.ico" : "icon-glass.ico";
}

export function ensureExtractedAppIcoPath(
	style = getAppIconStyle(),
	userData?: string,
): string | undefined {
	try {
		const root = userData ?? electron.app?.getPath?.("userData");
		if (!root) return undefined;
		const source = path.join(publicDir(), appIcoFilename(style));
		const size = fs.statSync(source).size;
		if (!size) return undefined;
		const dir = path.join(root, "icons");
		const destination = path.join(dir, `openscreen-${style}.ico`);
		if (fs.statSync(destination, { throwIfNoEntry: false })?.size === size) return destination;
		fs.mkdirSync(dir, { recursive: true });
		const temporary = `${destination}.${process.pid}.tmp`;
		try {
			fs.copyFileSync(source, temporary);
			renameSyncWithFallback(temporary, destination);
		} finally {
			fs.rmSync(temporary, { force: true });
		}
		return destination;
	} catch {
		return undefined;
	}
}

export function getAppWindowIconPath(style = getAppIconStyle()): string | undefined {
	if (process.platform === "win32")
		return ensureExtractedAppIcoPath(style) ?? getAppIconPath(style);
	return getAppIconPath(style);
}

type ShortcutDeps = {
	env: Record<string, string | undefined>;
	existsSync: (file: string) => boolean;
	readShortcutLink: (file: string) => { target: string };
	writeShortcutLink: (
		file: string,
		operation: "update",
		options: { target: string; icon: string; iconIndex: number },
	) => boolean;
};

export function updateWindowsShortcutsIcon(icoPath: string, deps?: ShortcutDeps) {
	if (process.platform !== "win32") return;
	const env = deps?.env ?? process.env;
	const exists = deps?.existsSync ?? fs.existsSync;
	const links: Pick<ShortcutDeps, "readShortcutLink" | "writeShortcutLink"> | undefined =
		deps ?? ("shell" in electron ? electron.shell : undefined);
	if (!links?.readShortcutLink || !links?.writeShortcutLink) return;
	const programs = "Microsoft/Windows/Start Menu/Programs";
	const pinned = "Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar";
	const directories = [
		env.USERPROFILE && path.join(env.USERPROFILE, "Desktop"),
		path.join(env.PUBLIC || "C:\\Users\\Public", "Desktop"),
		env.APPDATA && path.join(env.APPDATA, programs),
		env.ProgramData && path.join(env.ProgramData, programs),
		env.APPDATA && path.join(env.APPDATA, pinned),
	];
	for (const dir of directories) {
		if (!dir) continue;
		const file = path.join(dir, "Openscreen.lnk");
		try {
			if (!exists(file)) continue;
			const { target } = links.readShortcutLink(file);
			if (path.win32.basename(target).toLowerCase() !== "openscreen.exe") continue;
			links.writeShortcutLink(file, "update", { target, icon: icoPath, iconIndex: 0 });
		} catch {
			// Shared shortcuts may require administrator rights.
		}
	}
}

export function refreshWindowsIconCache(helperPath?: string) {
	if (process.platform !== "win32") return;
	function run(file: string, args: string[]) {
		try {
			execFile(file, args, { windowsHide: true, timeout: 2000 }, () => {});
		} catch {
			// Shell refresh is best effort.
		}
	}
	if (helperPath && fs.existsSync(helperPath)) run(helperPath, ["refresh-icons"]);
	run(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "ie4uinit.exe"), ["-show"]);
}
