// The font families text can be drawn in: captions and annotations alike.
//
// The compositor registers these files privately from public/fonts. Single-weight
// families reuse their regular file for measurement and allow synthetic bold.

import { getAssetPath } from "./assetPath";

const LATIN_FAMILIES = ["Inter", "Poppins", "Lora", "Oswald", "Caveat", "IBM Plex Mono"] as const;

const CJK_FAMILIES = [
	"LXGW Marker Gothic",
	"Smiley Sans",
	"ZCOOL KuaiLe",
	"ZCOOL QingKe HuangYou",
	"ZCOOL XiaoWei",
	"Zhi Mang Xing",
	"Long Cang",
	"Ma Shan Zheng",
	"Liu Jian Mao Cao",
] as const;

export const TEXT_FONT_FAMILIES = [...LATIN_FAMILIES, ...CJK_FAMILIES] as const;
export type TextFontFamily = (typeof TEXT_FONT_FAMILIES)[number];
export const LATIN_TEXT_FONT_FAMILIES: readonly TextFontFamily[] = LATIN_FAMILIES;
export const CJK_TEXT_FONT_FAMILIES: readonly TextFontFamily[] = CJK_FAMILIES;
export const SINGLE_WEIGHT_FONT_FAMILIES: ReadonlySet<TextFontFamily> = new Set(
	CJK_TEXT_FONT_FAMILIES,
);
export const TEXT_FONT_LABELS: Record<TextFontFamily, string> = {
	Inter: "Inter",
	Poppins: "Poppins",
	Lora: "Lora",
	Oswald: "Oswald",
	Caveat: "Caveat",
	"IBM Plex Mono": "IBM Plex Mono",
	"LXGW Marker Gothic": "霞鹜漫黑 · 综艺粗体",
	"Smiley Sans": "得意黑 · 动感斜黑",
	"ZCOOL KuaiLe": "站酷快乐体 · 综艺圆体",
	"ZCOOL QingKe HuangYou": "站酷庆科黄油体 · 现代黑",
	"ZCOOL XiaoWei": "站酷小薇体 · 精致衬线",
	"Zhi Mang Xing": "志莽行书 · 综艺花字",
	"Long Cang": "龙藏体 · 活力手写",
	"Ma Shan Zheng": "马善政楷书 · 毛笔书法",
	"Liu Jian Mao Cao": "流江毛草 · 夸张狂草",
};
export function hasBoldTextFontFile(family: TextFontFamily): boolean {
	return !SINGLE_WEIGHT_FONT_FAMILIES.has(family);
}

export const DEFAULT_TEXT_FONT_FAMILY: TextFontFamily = "Inter";

/**
 * A stored family, read back: itself when it ships, the default otherwise. Projects saved while
 * the picker offered families that never shipped keep rendering, in the face every one of those
 * choices actually fell back to on a machine without the font.
 */
export function resolveTextFontFamily(value: unknown): TextFontFamily {
	return (TEXT_FONT_FAMILIES as readonly unknown[]).includes(value)
		? (value as TextFontFamily)
		: DEFAULT_TEXT_FONT_FAMILY;
}

/** Where a family's weight ships, relative to the asset base (`public/` in dev). */
export function textFontFile(family: TextFontFamily, weight: "normal" | "bold"): string {
	return `fonts/${family.replace(/ /g, "")}-${weight === "bold" && hasBoldTextFontFile(family) ? "Bold" : "Regular"}.ttf`;
}

/**
 * Makes the shipped files the renderer's faces too, so the picker shows each family exactly as
 * the compositor will draw it, offline included. Faces load right away, not on first use: a text
 * annotation's box is measured in them (`annotations/placement.ts`), and a measure taken before
 * its face arrived would size the box for a fallback font. Never throws: a picker without
 * specimens still picks.
 */
export function registerTextFontFaces(): void {
	if (typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts) {
		return;
	}
	try {
		for (const family of TEXT_FONT_FAMILIES) {
			for (const weight of ["normal", "bold"] as const) {
				if (weight === "bold" && !hasBoldTextFontFile(family)) continue;
				const url = getAssetPath(textFontFile(family, weight));
				const face = new FontFace(family, `url("${url}")`, { weight });
				document.fonts.add(face);
				face.load().catch((error) => console.warn(`[fonts] ${family} ${weight}:`, error));
			}
		}
	} catch (error) {
		console.warn("[fonts] text font specimens unavailable:", error);
	}
}
