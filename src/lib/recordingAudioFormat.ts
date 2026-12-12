// What to do with a take's audio, decided before the take starts.
//
// The recorder always mixes microphone and system audio into the take. This setting adds a copy
// of that mix beside the video, which is what "record me a WAV/MP3" means in practice: the same
// take, twice, in the shapes people actually use — video for editing, audio for anything that
// wants raw sound (a podcast, a transcription tool, an audio editor).
//
// WAV is uncompressed and lossless (a 40-minute take is ~450 MB); MP3 is ~30x smaller at VBR
// ~190 kbit/s. Both are offered because neither is "better": one is for editing, one for sending.

export const RECORDING_AUDIO_FORMATS = ["none", "wav", "mp3"] as const;

export type RecordingAudioFormat = (typeof RECORDING_AUDIO_FORMATS)[number];

export const DEFAULT_RECORDING_AUDIO_FORMAT: RecordingAudioFormat = "none";

/** The file extension each choice writes, or null for "no sidecar". */
export function recordingAudioExtension(format: RecordingAudioFormat): "wav" | "mp3" | null {
	return format === "none" ? null : format;
}

/** Reads a persisted choice, falling back to the default for anything else. */
export function recordingAudioFormatFrom(value: unknown): RecordingAudioFormat {
	return RECORDING_AUDIO_FORMATS.includes(value as RecordingAudioFormat)
		? (value as RecordingAudioFormat)
		: DEFAULT_RECORDING_AUDIO_FORMAT;
}
