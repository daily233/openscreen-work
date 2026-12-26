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

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export type ComparisonSlot = {
	i: number;
	box: Rect;
	left: number;
	top: number;
	minWidth: number;
	maxWidth: number;
	height: number;
	origFontSize: number;
	transFontSize: number;
	compact: boolean;
	up: boolean;
};

export function computeComparisonSlots(lines: OcrLine[], rect: Rect): ComparisonSlot[] {
	if (rect.width <= 0 || rect.height <= 0) return [];
	const boxes = lines
		.flatMap(({ box }, i) => {
			if (
				!box ||
				!(box.width > 0 && box.height > 0 && box.x >= 0 && box.x < 1 && box.y >= 0 && box.y < 1)
			)
				return [];
			return [
				{
					i,
					box,
					x: box.x * rect.width,
					y: box.y * rect.height,
					w: box.width * rect.width,
					h: box.height * rect.height,
				},
			];
		})
		.sort((a, b) => a.y - b.y || a.x - b.x || a.i - b.i);
	const slots: ComparisonSlot[] = [];
	for (const { i, box, x, y, w, h } of boxes) {
		const overlaps = (ox: number, ow: number) =>
			Math.min(x + w, ox + ow) - Math.max(x, ox) > Math.min(8, w * 0.25, ow * 0.25);
		let top = y;
		for (const prev of slots) {
			if (overlaps(prev.left, prev.minWidth)) top = Math.max(top, prev.top + prev.height + 1);
		}
		let rightLimit = rect.width;
		let nextY: number | undefined;
		for (const other of boxes) {
			if (other.i === i) continue;
			const overlapY = Math.min(y + h, other.y + other.h) - Math.max(y, other.y);
			if (overlapY > Math.min(h, other.h) * 0.35 && other.x > x + w * 0.5)
				rightLimit = Math.min(rightLimit, Math.max(x + w, other.x - 4));
			if (
				nextY === undefined &&
				other.y > top + Math.max(2, h * 0.25) &&
				overlaps(other.x, other.w)
			)
				nextY = other.y;
		}
		const left = clamp(x, 0, rect.width - 1);
		const minWidth = Math.min(w, Math.max(0, rect.width - left));
		const maxWidth = Math.max(minWidth, Math.min(rect.width - left, rightLimit - left));
		const available = Math.max(h, nextY === undefined ? rect.height - top : nextY - top - 1);
		const height = Math.min(available, Math.max(h * 2.15, 30));
		const compact = height < 28;
		slots.push({
			i,
			box,
			left,
			top,
			minWidth,
			maxWidth,
			height,
			compact,
			origFontSize: compact
				? clamp(height * 0.39, 8.5, 10.5)
				: clamp(Math.min(h * 0.78, height * 0.42), 10.5, 16),
			transFontSize: compact
				? clamp(height * 0.46, 9.5, 11.5)
				: clamp(Math.min(h * 0.88, height * 0.48), 11.5, 18),
			up: top + height > rect.height * 0.72,
		});
	}
	// Staggered columns can share a ruby band even when the original glyphs don't.
	for (const slot of slots) {
		for (const right of slots) {
			if (
				right.left < slot.left + slot.minWidth ||
				right.top >= slot.top + slot.height ||
				slot.top >= right.top + right.height
			)
				continue;
			slot.maxWidth = Math.max(slot.minWidth, Math.min(slot.maxWidth, right.left - slot.left - 4));
		}
	}
	return slots;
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
			const slots = computeComparisonSlots(lines, rect);
			for (const slot of slots) {
				if (slot.top > slot.box.y * rect.height) height = Math.max(height, slot.top + slot.height);
			}
			prepare(sourceCanvas.width, sourceCanvas.height + (height - rect.height) * sy);
			ctx.drawImage(sourceCanvas, 0, 0);
			ctx.scale(sx, sy);
			for (const slot of slots) {
				const { i, left, top, height, origFontSize, transFontSize, minWidth, maxWidth } = slot;
				const orig = lines[i].text,
					trans = results[i] ?? "";
				if (!orig && !trans) continue;
				const palette = palettes[i];
				ctx.font = font(origFontSize);
				const origWidth = ctx.measureText(orig).width;
				ctx.font = font(transFontSize);
				const boxW = clamp(
					Math.max(origWidth, ctx.measureText(trans).width) + 8,
					minWidth,
					maxWidth,
				);
				ctx.fillStyle = palette.bg;
				ctx.beginPath();
				ctx.roundRect(left, top, boxW, height, 3);
				ctx.fill();
				ctx.save();
				ctx.clip();
				ctx.fillStyle = "#0ea5e9";
				ctx.fillRect(left + 2, top + height * 0.48, 2, Math.max(4, height * 0.46));
				ctx.save();
				ctx.globalAlpha = 0.74;
				ctx.fillStyle = palette.ink;
				ctx.font = font(origFontSize);
				ctx.fillText(orig, left + 4, top + height * 0.27, Math.max(10, boxW - 8));
				ctx.restore();
				ctx.fillStyle = palette.ink;
				ctx.font = font(transFontSize);
				ctx.fillText(trans, left + 7, top + height * 0.74, Math.max(10, boxW - 10));
				ctx.restore();
			}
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
