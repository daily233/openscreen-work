// Audio-only export: the compositor renders an MP4 (the only container it writes) and this
// module lifts its audio track out with the bundled ffmpeg.
//
// Why a second pass rather than a new native export path: the compositor's encoder ladder is
// video-first (H.264/H.265 through D3D11) and adding an audio-only muxer would mean rebuilding
// the Rust addon. ffmpeg is already shipped beside the compositor for waveform peaks, and it
// carries libmp3lame/aac/flac, so the whole feature stays in JS and cannot desync from the
// picture — the MP4 the user could have exported is the source of truth.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import path from "node:path";
import { AUDIO_EXPORT_FORMATS, type AudioExportFormat } from "../../src/lib/exporter/audioFormats";

export { AUDIO_EXPORT_FORMATS, type AudioExportFormat };

/** Generous: decoding + re-encoding an hour of audio takes a fraction of this. */
const TRANSCODE_TIMEOUT_MS = 10 * 60 * 1000;

export function audioExportExtension(format: AudioExportFormat): string {
	return format;
}

/**
 * Where the take's audio copy goes: beside the video, same stem. `.wav`/`.mp3` rather than
 * `take.mp4.wav`, so a folder listing keeps each take and its audio together under one name.
 */
export function audioSiblingPath(videoPath: string, extension: "wav" | "mp3"): string {
	const stem = videoPath.replace(/\.[^./\\]+$/, "");
	return `${stem}.${extension}`;
}

/** The WAV case of `audioSiblingPath`, kept because it reads better at the WAV call site. */
export function wavSiblingPath(videoPath: string): string {
	return audioSiblingPath(videoPath, "wav");
}

/**
 * The ffmpeg arguments after `-i <input>`, as a pure function so the command can be asserted
 * without running ffmpeg.
 *
 * `-vn` on every format: the input is a video file and ffmpeg would otherwise copy its
 * picture stream into formats that can hold one, doubling the size of an "audio" export.
 */
export function audioExportArgs(format: AudioExportFormat, output: string): string[] {
	const codec: string[] = (() => {
		switch (format) {
			case "mp3":
				// VBR ~190 kbit/s: the size/quality point people expect from "MP3" without
				// offering a bitrate menu for a first version.
				return ["-c:a", "libmp3lame", "-q:a", "2"];
			case "m4a":
				return ["-c:a", "aac", "-b:a", "192k"];
			case "wav":
				return ["-c:a", "pcm_s16le"];
			case "flac":
				return ["-c:a", "flac"];
		}
	})();
	return ["-hide_banner", "-nostdin", "-y", "-vn", ...codec, output];
}

export async function exportAudioTrack(input: {
	input: string;
	output: string;
	format: AudioExportFormat;
	/**
	 * The ffmpeg to run. Resolved by the caller (`audioPeaks.resolveFfmpeg` in the app) rather
	 * than here, so this module stays free of Electron imports and its command can be tested
	 * without an Electron runtime.
	 */
	ffmpeg: string | null;
	signal?: AbortSignal;
}): Promise<void> {
	const ffmpeg = input.ffmpeg;
	if (!ffmpeg) {
		throw new Error("No bundled ffmpeg found: audio export is unavailable in this build.");
	}
	if (input.signal?.aborted) {
		throw new Error("Audio export cancelled.");
	}

	const parsed = path.parse(input.output);
	const tmpOutput = path.join(
		parsed.dir,
		`.${parsed.name}.openscreen-tmp-${randomUUID()}${parsed.ext || `.${input.format}`}`,
	);

	try {
		await new Promise<void>((resolve, reject) => {
			const child = spawn(
				ffmpeg,
				["-i", input.input, ...audioExportArgs(input.format, tmpOutput)],
				{
					stdio: ["ignore", "ignore", "pipe"],
				},
			);
			let stderr = "";
			const onAbort = () => {
				stderr += "\n(cancelled)";
				child.kill("SIGKILL");
			};
			input.signal?.addEventListener("abort", onAbort, { once: true });

			const timer = setTimeout(() => {
				stderr += "\n(timed out)";
				child.kill("SIGKILL");
			}, TRANSCODE_TIMEOUT_MS);

			child.stderr?.on("data", (chunk: Buffer) => {
				// ffmpeg is chatty; the tail is what carries the actual error.
				stderr = (stderr + chunk.toString("utf8")).slice(-8000);
			});
			child.on("error", (error) => {
				clearTimeout(timer);
				input.signal?.removeEventListener("abort", onAbort);
				reject(error);
			});
			child.on("close", (code) => {
				clearTimeout(timer);
				input.signal?.removeEventListener("abort", onAbort);
				if (input.signal?.aborted) {
					reject(new Error("Audio export cancelled."));
				} else if (code === 0) {
					resolve();
				} else {
					reject(new Error(`ffmpeg exited ${code}${stderr.trim() ? `: ${stderr.trim()}` : ""}`));
				}
			});
		});

		renameSync(tmpOutput, input.output);
	} catch (error) {
		try {
			rmSync(tmpOutput, { force: true });
		} catch {
			// Best-effort cleanup of partial output.
		}
		throw error;
	}
}

/**
 * Transcodes and removes the intermediate MP4. The removal is best-effort on purpose: a
 * leftover temp file costs disk, while a failed unlink that failed the export would throw away
 * a finished file the user is waiting for.
 */
export async function transcodeAndDiscardIntermediate(input: {
	input: string;
	output: string;
	format: AudioExportFormat;
	ffmpeg: string | null;
	signal?: AbortSignal;
}): Promise<void> {
	try {
		await exportAudioTrack(input);
	} finally {
		try {
			rmSync(input.input, { force: true });
		} catch {
			// Best-effort, see above.
		}
	}
}
