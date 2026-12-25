import type { OcrLine } from "../../../electron/snipCore";
import type { HudTheme } from "../../lib/hudTheme";
import type { Rect } from "./SnipSelection";

export type Translation = { source: string; result: string; lines: OcrLine[]; results?: string[] };

export type LinePalette = { bg: string; ink: string };

export function sampleLineStyles(
	sourceCanvas: HTMLCanvasElement | null | undefined,
	rect: Rect,
	lines: OcrLine[],
	theme: HudTheme,
): LinePalette[] {
	const fallback =
		theme === "glass-dark" ? { bg: "#0f172a", ink: "#f8fafc" } : { bg: "#f8fafc", ink: "#0f172a" };
	const defaults = () => lines.map(() => fallback);
	if (!sourceCanvas || !lines.length || rect.width <= 0 || rect.height <= 0) return defaults();
	const { width: w, height: h } = sourceCanvas;
	if (!w || !h) return defaults();
	try {
		const pixels = sourceCanvas.getContext?.("2d")?.getImageData?.(0, 0, w, h)?.data;
		if (!pixels || pixels.length < w * h * 4) return defaults();
		const median = (values: number[]) => {
			values.sort((a, b) => a - b);
			const mid = values.length / 2;
			return Math.round((values[mid - 1] + values[mid]) / 2);
		};
		return lines.map(({ box }) => {
			if (!box) return fallback;
			const x0 = Math.floor(box.x * w) - 1,
				y0 = Math.floor(box.y * h) - 1;
			const x1 = Math.ceil((box.x + box.width) * w),
				y1 = Math.ceil((box.y + box.height) * h);
			const red: number[] = [],
				green: number[] = [],
				blue: number[] = [];
			const sample = (x: number, y: number) => {
				const index =
					4 *
					(Math.min(h - 1, Math.max(0, Math.round(y))) * w +
						Math.min(w - 1, Math.max(0, Math.round(x))));
				red.push(pixels[index]);
				green.push(pixels[index + 1]);
				blue.push(pixels[index + 2]);
			};
			for (let i = 0; i < 8; i++) {
				const t = (i + 0.5) / 8;
				const x = x0 + (x1 - x0) * t,
					y = y0 + (y1 - y0) * t;
				sample(x, y0);
				sample(x, y1);
				sample(x0, y);
				sample(x1, y);
			}
			const r = median(red),
				g = median(green),
				b = median(blue);
			return {
				bg: `rgb(${r}, ${g}, ${b})`,
				ink: 0.2126 * r + 0.7152 * g + 0.0722 * b < 140 ? "#f8fafc" : "#0f172a",
			};
		});
	} catch {
		return defaults();
	}
}

export function hasBoxes(lines: OcrLine[]) {
	return lines.length > 0 && lines.every(({ box }) => box && box.width > 0 && box.height > 0);
}

export function orderedLines(lines: OcrLine[]) {
	return lines.flatMap(({ box }, i) => (box ? [{ box, i }] : [])).sort((a, b) => a.box.y - b.box.y);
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
		const palettes = sampleLineStyles(sourceCanvas, rect, lines, theme);
		if (comparison) {
			const { width: w, height: h } = sourceCanvas;
			const strips = orderedLines(lines).map(({ box, i }) => {
				const size = Math.min(20, Math.max(12, box.height * rect.height * 0.78));
				ctx.font = font(size);
				const rows = wrapCanvasText(ctx, results[i] ?? "", rect.width - 20);
				return {
					bottom: Math.min(h, Math.round((box.y + box.height) * h) + Math.round(2 * sy)),
					rows,
					size,
					palette: palettes[i],
					height: Math.ceil((rows.length * size * 1.38 + 8) * sy),
				};
			});
			prepare(
				w,
				strips.reduce((total, strip) => total + strip.height, h),
			);
			let sliceTop = 0,
				destY = 0;
			const drawBand = (bottom: number) => {
				const length = bottom - sliceTop;
				if (length <= 0) return;
				ctx.drawImage(sourceCanvas, 0, sliceTop, w, length, 0, destY, w, length);
				sliceTop = bottom;
				destY += length;
			};
			for (const { bottom, rows, size, palette, height } of strips) {
				drawBand(bottom);
				ctx.fillStyle = palette.bg;
				ctx.fillRect(0, destY, w, height);
				ctx.fillStyle = "rgba(14, 165, 233, 0.09)";
				ctx.fillRect(0, destY, w, height);
				ctx.fillStyle = "#0ea5e9";
				ctx.fillRect(0, destY, 3 * sx, height);
				ctx.fillStyle = palette.ink;
				ctx.font = font(size * sy);
				rows.forEach((row, index) =>
					ctx.fillText(row, 10 * sx, destY + (4 + (index + 0.5) * size * 1.38) * sy, w - 20 * sx),
				);
				destY += height;
			}
			drawBand(h);
		} else {
			const pills: {
				x: number;
				y: number;
				w: number;
				h: number;
				size: number;
				rows: string[];
				palette: LinePalette;
			}[] = [];
			for (const [i, { box }] of lines.entries()) {
				if (!box || !results[i]) continue;
				const x = box.x * rect.width;
				let y = box.y * rect.height;
				const size = Math.min(24, Math.max(13, box.height * rect.height * 0.8));
				ctx.font = font(size);
				const rows = wrapCanvasText(ctx, results[i], Math.max(rect.width, 280) - 6);
				let w = box.width * rect.width;
				for (const row of rows) w = Math.max(w, ctx.measureText(row).width + 6);
				const h = Math.max(box.height * rect.height, rows.length * size * 1.25);
				// A wrapped line must not be painted over by the following translation.
				for (const prior of pills) {
					if (x < prior.x + prior.w && x + w > prior.x && y < prior.y + prior.h && y + h > prior.y)
						y = prior.y + prior.h + 2;
				}
				const next = pills.findIndex((pill) => pill.y > y);
				pills.splice(next < 0 ? pills.length : next, 0, {
					x,
					y,
					w,
					h,
					size,
					rows,
					palette: palettes[i],
				});
				width = Math.max(width, x + w);
				height = Math.max(height, y + h);
			}
			prepare(
				sourceCanvas.width + (width - rect.width) * sx,
				sourceCanvas.height + (height - rect.height) * sy,
			);
			ctx.drawImage(sourceCanvas, 0, 0);
			ctx.scale(sx, sy);
			for (const pill of pills) {
				const { w, h, rows, size, palette } = pill;
				const { x, y } = pill;
				ctx.fillStyle = palette.bg;
				ctx.beginPath();
				ctx.roundRect(x, y, w, h, 3);
				ctx.fill();
				ctx.fillStyle = palette.ink;
				ctx.font = font(size);
				const lineHeight = size * 1.25;
				const center = y + h / 2;
				rows.forEach((row, i) =>
					ctx.fillText(row, x + 3, center + (i - (rows.length - 1) / 2) * lineHeight),
				);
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
