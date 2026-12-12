/**
 * Recording files are named after the moment they started:
 *
 *   `20261129-150412.mp4`
 *
 * Eight digits for the date, one dash, six for the time — so the folder sorts
 * chronologically and the name stays the same width. The stem is derived from
 * the recording id (epoch milliseconds), which the renderer and the main
 * process already share, so neither side has to be told what the file is
 * called.
 */

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

export function recordingFileStem(recordingId: number | string): string {
	const parsed = typeof recordingId === "number" ? recordingId : Number.parseInt(recordingId, 10);
	const when = new Date(Number.isFinite(parsed) ? parsed : Date.now());
	const date = `${when.getFullYear()}${pad(when.getMonth() + 1)}${pad(when.getDate())}`;
	const time = `${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`;
	return `${date}-${time}`;
}
