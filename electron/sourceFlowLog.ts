// A short, rolling trace of the recording-source hand-off.
//
// Picking a window is supposed to be a one-way street: the picker reports an id, the main
// process resolves it to a live source, and every later enumeration must leave it alone. Two
// rounds of "the picker came back on its own" were guessed at without this trace and both
// guesses were wrong, so every step that can drop a selection now writes one line here.
//
// Appends JSON lines to `<userData>/source-flow.log`. It is a diagnostic, not a feature: the
// file is capped, and nothing reads it back.

import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

const LOG_NAME = "source-flow.log";
const MAX_BYTES = 256 * 1024;

export function sourceFlowLogPath(): string | null {
	try {
		return path.join(app.getPath("userData"), LOG_NAME);
	} catch {
		return null;
	}
}

export function logSourceFlow(stage: string, data?: unknown): void {
	const file = sourceFlowLogPath();
	if (!file) return;
	let line: string;
	try {
		line = `${new Date().toISOString()} ${stage} ${data === undefined ? "" : JSON.stringify(data)}\n`;
	} catch {
		line = `${new Date().toISOString()} ${stage} <unserializable>\n`;
	}
	try {
		if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) {
			const kept = fs.readFileSync(file, "utf8").split("\n").slice(-400).join("\n");
			fs.writeFileSync(file, kept);
		}
		fs.appendFileSync(file, line);
	} catch {
		// A trace that throws must never change what the app does.
	}
}
