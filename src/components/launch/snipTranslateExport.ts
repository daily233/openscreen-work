import type { OcrLine } from "../../../electron/snipCore";
import type { HudTheme } from "../../lib/hudTheme";
import type { Rect } from "./SnipSelection";

export type Translation = { source: string; result: string; lines: OcrLine[]; results?: string[] };

export function hasBoxes(lines: OcrLine[]) {
	return lines.length > 0 && lines.every(({ box }) => box && box.width > 0 && box.height > 0);
}

export function inPlace(rect: Rect, translation: Translation, _comparison?: boolean) {
	return (
		!!translation.results && hasBoxes(translation.lines) && rect.width >= 220 && rect.height >= 64
	);
}

export function wrapCanvasText(
	ctx: Pick<CanvasRenderingContext2D, "measureText">,
	text: string,
	maxWidth: number,
): string[] {
	const rows: string[] = [];
	const fits = (value: string) => ctx.measureText(value).width <= maxWidth;
	for (const paragraph of text.split(/\r\n?|\n/)) {
		let row = "",
			gap = "";
		// Keep Latin words intact, but allow a break between adjacent CJK characters.
		for (const token of paragraph.match(
			/\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu,
		) ?? []) {
			if (!token.trim()) {
				gap = token;
				continue;
			}
			if (row && !fits(row + gap + token)) {
				rows.push(row);
				row = "";
			}
			if (row) row += gap;
			gap = "";
			if (fits(token)) {
				row += token;
				continue;
			}
			for (const char of token) {
				if (row && !fits(row + char)) {
					rows.push(row);
					row = "";
				}
				row += char;
			}
		}
		rows.push(row);
	}
	return rows;
}

type Options = {
	sourceCanvas: HTMLCanvasElement;
	rect: Rect;
	translation: Translation;
	comparison: boolean;
	theme: HudTheme;
};
export function renderTranslatedScreenshot({
	sourceCanvas,
	rect,
	translation,
	comparison,
	theme,
}: Options): string {
	const out = document.createElement("canvas");
	const ctx = out.getContext("2d");
	if (!ctx) throw Error("无法创建截图");
	const dark = theme === "glass-dark";
	const paper = dark ? "#0f172a" : "#f8fafc";
	const ink = dark ? "#f1f5f9" : "#0f172a";
	const muted = dark ? "#cbd5e1" : "#475569";
	const sx = sourceCanvas.width / rect.width,
		sy = sourceCanvas.height / rect.height;
	const { lines, results, source, result } = translation;
	const font = (size: number) => size + 'px "Segoe UI", "Microsoft YaHei", sans-serif';
	const prepare = (width: number, height: number) => {
		out.width = Math.ceil(width);
		out.height = Math.ceil(height);
		ctx.fillStyle = paper;
		ctx.fillRect(0, 0, out.width, out.height);
		ctx.textBaseline = "middle";
	};
	if (inPlace(rect, translation, comparison) && results) {
		let width = rect.width,
			height = rect.height;
		const maxW = Math.max(rect.width, 280) - 12;
		type Section = { size: number; color: string; lineHeight: number; rows: string[] };
		const pills: { x: number; y: number; w: number; h: number; sections: Section[] }[] = [];
		for (const [i, { text, box }] of lines.entries()) {
			if (!box || !results[i]) continue;
			const x = box.x * rect.width;
			let y = box.y * rect.height;
			const size = Math.min(24, Math.max(13, box.height * rect.height * 0.8));
			let w = box.width * rect.width;
			let h = 4;
			const sections: Section[] = [];
			const addSection = (value: string, size: number, color: string, lineHeight: number) => {
				ctx.font = font(size);
				const rows = wrapCanvasText(ctx, value, maxW);
				for (const row of rows) w = Math.max(w, ctx.measureText(row).width + 12);
				h += rows.length * lineHeight;
				sections.push({ size, color, lineHeight, rows });
			};
			if (comparison) {
				const origSize = Math.max(11, Math.round(size * 0.78));
				addSection(text, origSize, muted, origSize * 1.25);
				h += 2;
			}
			addSection(results[i], size, ink, size * 1.4);
			// A wrapped line must not be painted over by the following translation.
			for (const prior of pills) {
				if (x < prior.x + prior.w && x + w > prior.x && y < prior.y + prior.h && y + h > prior.y)
					y = prior.y + prior.h + 2;
			}
			const next = pills.findIndex((pill) => pill.y > y);
			pills.splice(next < 0 ? pills.length : next, 0, { x, y, w, h, sections });
			width = Math.max(width, x + w);
			height = Math.max(height, y + h);
		}
		prepare(
			sourceCanvas.width + (width - rect.width) * sx,
			sourceCanvas.height + (height - rect.height) * sy,
		);
		ctx.drawImage(sourceCanvas, 0, 0);
		ctx.scale(sx, sy);
		for (const { x, y, w, h, sections } of pills) {
			ctx.fillStyle = paper;
			ctx.beginPath();
			ctx.roundRect(x, y, w, h, 5);
			ctx.fill();
			let top = y + 2;
			for (const { size, color, lineHeight, rows } of sections) {
				ctx.fillStyle = color;
				ctx.font = font(size);
				rows.forEach((row, i) => ctx.fillText(row, x + 6, top + (i + 0.5) * lineHeight));
				top += rows.length * lineHeight + 2;
			}
		}
	} else {
		const dpr = Math.max(1, sx);
		const width = Math.max(sourceCanvas.width / dpr, 420);
		const pad = 20;
		const thumbScale = Math.min(
			1 / dpr,
			(width - 2 * pad) / sourceCanvas.width,
			180 / sourceCanvas.height,
		);
		const w = sourceCanvas.width * thumbScale,
			h = sourceCanvas.height * thumbScale;
		let y = pad + h + pad;
		const divider = y;
		y += 16;
		const rows: { text: string; y: number; size: number; color: string }[] = [];
		const add = (text: string, original = false) => {
			const size = original ? 15 : 18;
			ctx.font = font(size);
			for (const row of wrapCanvasText(ctx, text, width - pad * 2)) {
				rows.push({ text: row, y: y + size * 0.8, size, color: original ? muted : ink });
				y += size * 1.6;
			}
		};
		if (comparison && results && lines.length) {
			lines.forEach(({ text }, i) => {
				if (i) y += 12;
				add(text, true);
				add(results[i] ?? "");
			});
		} else {
			if (comparison) add(source, true);
			add(result);
		}
		prepare(width * dpr, (y + pad) * dpr);
		ctx.scale(dpr, dpr);
		ctx.drawImage(sourceCanvas, (width - w) / 2, pad, w, h);
		ctx.fillStyle = dark ? "#334155" : "#cbd5e1";
		ctx.fillRect(pad, divider, width - 2 * pad, 1);
		for (const row of rows) {
			ctx.fillStyle = row.color;
			ctx.font = font(row.size);
			ctx.fillText(row.text, pad, row.y);
		}
	}
	const png = out.toDataURL("image/png");
	if (png === "data:,") throw Error("截图尺寸过大");
	return png;
}
