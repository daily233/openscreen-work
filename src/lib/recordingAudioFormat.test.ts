import { describe, expect, it } from "vitest";
import {
	DEFAULT_RECORDING_AUDIO_FORMAT,
	RECORDING_AUDIO_FORMATS,
	recordingAudioExtension,
	recordingAudioFormatFrom,
} from "./recordingAudioFormat";

describe("recording audio format", () => {
	it("defaults to writing nothing", () => {
		expect(DEFAULT_RECORDING_AUDIO_FORMAT).toBe("none");
		expect(recordingAudioExtension("none")).toBeNull();
	});

	it("maps each real format to the extension it writes", () => {
		expect(recordingAudioExtension("wav")).toBe("wav");
		expect(recordingAudioExtension("mp3")).toBe("mp3");
	});

	it("reads a persisted choice, and rejects anything else", () => {
		for (const format of RECORDING_AUDIO_FORMATS) {
			expect(recordingAudioFormatFrom(format)).toBe(format);
		}
		// A settings file written by an older build, or hand-edited, must not throw.
		expect(recordingAudioFormatFrom("flac")).toBe(DEFAULT_RECORDING_AUDIO_FORMAT);
		expect(recordingAudioFormatFrom(undefined)).toBe(DEFAULT_RECORDING_AUDIO_FORMAT);
		expect(recordingAudioFormatFrom(null)).toBe(DEFAULT_RECORDING_AUDIO_FORMAT);
	});
});
