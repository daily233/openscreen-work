// Audio-only export formats, shared by the export dialog (renderer) and the ffmpeg
// transcode (main). One list, so a format the UI offers can never be one main cannot
// encode — the failure mode would be a picker entry that always errors.

export const AUDIO_EXPORT_FORMATS = ["mp3", "m4a", "wav", "flac"] as const;

export type AudioExportFormat = (typeof AUDIO_EXPORT_FORMATS)[number];

/** Shown verbatim in the format picker: the codec name is the whole explanation. */
export const AUDIO_FORMAT_LABELS: Record<AudioExportFormat, string> = {
	mp3: "MP3",
	m4a: "M4A (AAC)",
	wav: "WAV",
	flac: "FLAC",
};
