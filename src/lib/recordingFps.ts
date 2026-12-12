// Capture frame rate, shared by the recorder (renderer), the recording preferences
// (main) and the HUD's device settings.
//
// A take's frame rate is part of the recording itself, not of the export: 30 fps halves
// the bitrate and the encoder's work, which is what a long demo on a laptop wants, while
// 60 fps keeps cursor motion and zooms smooth. 30 and 60 are the two rates the native
// capture helpers and the WebM/MP4 paths all handle without resampling.

export const CAPTURE_FRAME_RATES = [30, 60] as const;

export type CaptureFps = (typeof CAPTURE_FRAME_RATES)[number];

export const DEFAULT_CAPTURE_FPS: CaptureFps = 60;

/** Reads a persisted frame rate, falling back to the default for anything else. */
export function captureFpsFrom(value: unknown): CaptureFps {
	return CAPTURE_FRAME_RATES.includes(value as CaptureFps)
		? (value as CaptureFps)
		: DEFAULT_CAPTURE_FPS;
}
