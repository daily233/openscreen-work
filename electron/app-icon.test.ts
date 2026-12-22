import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import {
	appIcoFilename,
	appIconFilename,
	ensureExtractedAppIcoPath,
	getAppIconStyle,
	normalizeAppIconStyle,
	readAppIconStyle,
	refreshWindowsIconCache,
	resolveAppIconPath,
	updateWindowsShortcutsIcon,
	writeAppIconStyle,
} from "./app-icon";

vi.mock("electron", () => ({ app: {} }));
vi.mock("node:child_process", () => ({ execFile: vi.fn() }));

it("still asks Explorer to refresh when the helper cannot launch", () => {
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	const exists = vi.spyOn(fs, "existsSync").mockReturnValue(true);
	try {
		vi.mocked(execFile).mockImplementationOnce(() => {
			throw new Error("ENOENT");
		});
		refreshWindowsIconCache("snip-gdi.exe");
		const options = { windowsHide: true, timeout: 2000 };
		expect(execFile).toHaveBeenNthCalledWith(
			1,
			"snip-gdi.exe",
			["refresh-icons"],
			options,
			expect.any(Function),
		);
		expect(execFile).toHaveBeenNthCalledWith(
			2,
			expect.stringMatching(/ie4uinit\.exe$/i),
			["-show"],
			options,
			expect.any(Function),
		);
	} finally {
		exists.mockRestore();
		vi.unstubAllGlobals();
	}
});

it("accepts only the exact classic preference and defaults safely without userData", () => {
	expect(getAppIconStyle()).toBe("glass");
	expect(normalizeAppIconStyle("classic")).toBe("classic");
	for (const value of [null, undefined, "glass", "Classic", "classic ", {}, true])
		expect(normalizeAppIconStyle(value)).toBe("glass");
});

it("maps both marks to public assets", () => {
	expect(appIcoFilename("glass")).toBe("icon-glass.ico");
	expect(appIcoFilename("classic")).toBe("icon-classic.ico");
	expect(appIconFilename("glass")).toBe("openscreen.png");
	expect(resolveAppIconPath("public", "classic")).toBe(
		path.join("public", "openscreen-classic.png"),
	);
});

it("extracts each ICO outside the bundle and handles unavailable paths", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openscreen-ico-"));
	try {
		vi.stubEnv("VITE_PUBLIC", dir);
		expect(ensureExtractedAppIcoPath("glass", dir)).toBeUndefined();
		for (const style of ["glass", "classic"] as const) {
			const source = path.join(dir, appIcoFilename(style));
			fs.writeFileSync(source, style);
			expect(ensureExtractedAppIcoPath(style)).toBeUndefined();
			const dest = path.join(dir, "icons", `openscreen-${style}.ico`);
			expect(ensureExtractedAppIcoPath(style, dir)).toBe(dest);
			expect(fs.readFileSync(dest, "utf8")).toBe(style);
			fs.writeFileSync(dest, "x");
			expect(ensureExtractedAppIcoPath(style, dir)).toBe(dest);
			expect(fs.readFileSync(dest, "utf8")).toBe(style);
		}
	} finally {
		vi.unstubAllEnvs();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("skips Windows shortcut updates when Electron has no shell export", () => {
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	const exists = vi.spyOn(fs, "existsSync").mockReturnValue(false);
	try {
		updateWindowsShortcutsIcon("glass.ico");
		expect(exists).not.toHaveBeenCalled();
	} finally {
		exists.mockRestore();
		vi.unstubAllGlobals();
	}
});

it("skips missing and unrelated links and continues after a read-only public shortcut", () => {
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	try {
		const env = { USERPROFILE: "user", PUBLIC: "public", APPDATA: "local", ProgramData: "shared" };
		const existsSync = vi.fn((file: string) => !file.startsWith("shared"));
		const readShortcutLink = vi.fn((file: string) => ({
			target: file.startsWith("user") ? "OtherOpenscreen.exe" : "C:\\Apps\\OpenScreen.EXE",
		}));
		const writeShortcutLink = vi.fn((file: string) => {
			if (file.startsWith("public")) throw new Error("Access denied");
			return true;
		});
		updateWindowsShortcutsIcon("glass.ico", {
			env,
			existsSync,
			readShortcutLink,
			writeShortcutLink,
		});
		expect(existsSync).toHaveBeenCalledTimes(5);
		expect(readShortcutLink).toHaveBeenCalledTimes(4);
		expect(writeShortcutLink).toHaveBeenCalledTimes(3);
		for (const dir of [
			"public/Desktop",
			"local/Microsoft/Windows/Start Menu/Programs",
			"local/Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar",
		]) {
			expect(writeShortcutLink).toHaveBeenCalledWith(path.join(dir, "Openscreen.lnk"), "update", {
				target: "C:\\Apps\\OpenScreen.EXE",
				icon: "glass.ico",
				iconIndex: 0,
			});
		}
	} finally {
		vi.unstubAllGlobals();
	}
});

it("persists changes and tolerates missing or malformed settings", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openscreen-icon-"));
	try {
		expect(readAppIconStyle(dir)).toBe("glass");
		for (const style of ["classic", "glass", "classic"] as const) {
			expect(writeAppIconStyle(dir, style)).toBe(style);
			expect(readAppIconStyle(dir)).toBe(style);
		}
		fs.writeFileSync(path.join(dir, "app-icon.json"), "{");
		expect(readAppIconStyle(dir)).toBe("glass");
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
