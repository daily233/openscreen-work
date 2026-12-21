import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import {
	appIconFilename,
	getAppIconStyle,
	normalizeAppIconStyle,
	readAppIconStyle,
	resolveAppIconPath,
	writeAppIconStyle,
} from "./app-icon";

vi.mock("electron", () => ({ app: {} }));

it("accepts only the exact classic preference and defaults safely without userData", () => {
	expect(getAppIconStyle()).toBe("glass");
	expect(normalizeAppIconStyle("classic")).toBe("classic");
	for (const value of [null, undefined, "glass", "Classic", "classic ", {}, true])
		expect(normalizeAppIconStyle(value)).toBe("glass");
});

it("maps both marks to public assets", () => {
	expect(appIconFilename("glass")).toBe("openscreen.png");
	expect(resolveAppIconPath("public", "classic")).toBe(
		path.join("public", "openscreen-classic.png"),
	);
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
