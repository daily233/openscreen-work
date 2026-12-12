import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	captureRegionPath,
	loadCaptureRegion,
	parseCaptureRegion,
	saveCaptureRegion,
} from "./captureRegionStore";

const directories: string[] = [];

function scratchDirectory(): string {
	const directory = mkdtempSync(path.join(tmpdir(), "openscreen-region-"));
	directories.push(directory);
	return directory;
}

afterEach(() => {
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true });
});

describe("captureRegionStore", () => {
	it("round-trips a rectangle through disk", () => {
		const directory = scratchDirectory();
		saveCaptureRegion(directory, { x: 100, y: 200, width: 640, height: 480 });
		expect(loadCaptureRegion(directory)).toEqual({ x: 100, y: 200, width: 640, height: 480 });
	});

	it("rounds fractional pixels so the frame and the encoder agree", () => {
		const directory = scratchDirectory();
		saveCaptureRegion(directory, { x: 10.4, y: 20.6, width: 640.5, height: 480.2 });
		expect(loadCaptureRegion(directory)).toEqual({ x: 10, y: 21, width: 641, height: 480 });
	});

	it("forgets the rectangle when it is cleared", () => {
		const directory = scratchDirectory();
		saveCaptureRegion(directory, { x: 1, y: 2, width: 3, height: 4 });
		saveCaptureRegion(directory, null);
		expect(loadCaptureRegion(directory)).toBeNull();
	});

	it("treats a missing file as no remembered region", () => {
		expect(loadCaptureRegion(scratchDirectory())).toBeNull();
		expect(loadCaptureRegion(null)).toBeNull();
	});

	it("rejects malformed, incomplete and empty rectangles", () => {
		expect(parseCaptureRegion(null)).toBeNull();
		expect(parseCaptureRegion("")).toBeNull();
		expect(parseCaptureRegion("not json")).toBeNull();
		expect(parseCaptureRegion("[]")).toBeNull();
		expect(parseCaptureRegion('{"x":1,"y":2,"width":3}')).toBeNull();
		expect(parseCaptureRegion('{"x":1,"y":2,"width":0,"height":4}')).toBeNull();
		expect(parseCaptureRegion('{"x":1,"y":2,"width":3,"height":-4}')).toBeNull();
		expect(parseCaptureRegion('{"x":1,"y":2,"width":"3","height":4}')).toBeNull();
	});

	it("ignores an unreadable file rather than throwing", () => {
		const directory = scratchDirectory();
		writeFileSync(captureRegionPath(directory), "{oops", "utf8");
		expect(loadCaptureRegion(directory)).toBeNull();
	});

	it("writes through to the documented file name", () => {
		const directory = scratchDirectory();
		saveCaptureRegion(directory, { x: 0, y: 0, width: 10, height: 10 });
		expect(JSON.parse(readFileSync(captureRegionPath(directory), "utf8"))).toEqual({
			x: 0,
			y: 0,
			width: 10,
			height: 10,
		});
	});
});
