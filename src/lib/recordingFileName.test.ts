import { describe, expect, it } from "vitest";
import { recordingFileStem } from "./recordingFileName";

const localEpoch = (y: number, m: number, d: number, h: number, min: number, s: number, ms = 0) =>
	new Date(y, m - 1, d, h, min, s, ms).getTime();

describe("recordingFileStem", () => {
	it("formats the recording id as a sortable local timestamp", () => {
		const id = localEpoch(2026, 11, 29, 15, 4, 12, 345);

		expect(recordingFileStem(id)).toBe("20261129-150412");
	});

	it("drops the milliseconds, so two takes in one second share a name prefix", () => {
		const early = recordingFileStem(localEpoch(2026, 11, 29, 15, 4, 12, 1));
		const late = recordingFileStem(localEpoch(2026, 11, 29, 15, 4, 12, 999));

		expect(early).toBe("20261129-150412");
		expect(late).toBe("20261129-150412");
	});

	it("pads every field, so names sort in date order", () => {
		const early = recordingFileStem(localEpoch(2026, 1, 2, 3, 4, 5));
		const late = recordingFileStem(localEpoch(2026, 1, 2, 13, 4, 5));

		expect(early).toBe("20260102-030405");
		expect([late, early].sort()).toEqual([early, late]);
	});

	it("accepts the id as a string, which is what the IPC payload carries", () => {
		const id = localEpoch(2026, 11, 29, 15, 4, 12);

		expect(recordingFileStem(String(id))).toBe("20261129-150412");
	});

	it("falls back to now for an id that is not a number", () => {
		expect(recordingFileStem("not-an-id")).toMatch(/^\d{8}-\d{6}$/);
	});
});
