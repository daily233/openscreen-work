// The native window can extend outside the display. Radix only sees its viewport.
type Rect = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

export function hudWorkArea() {
	const display = window.screen as Screen & { availLeft?: number; availTop?: number };
	const left = (display.availLeft ?? 0) - window.screenX;
	const top = (display.availTop ?? 0) - window.screenY;
	return {
		left: Math.max(0, left),
		top: Math.max(0, top),
		right: Math.min(window.innerWidth, left + (display.availWidth || window.innerWidth)),
		bottom: Math.min(window.innerHeight, top + (display.availHeight || window.innerHeight)),
	};
}

export function hudPlacement(bar: Rect, area: Rect, vertical: boolean) {
	const gap = 12;
	const left = bar.left - area.left;
	const right = area.right - bar.right;
	const top = bar.top - area.top;
	const bottom = area.bottom - bar.bottom;
	const side: "top" | "bottom" | "left" | "right" = vertical
		? right >= left
			? "right"
			: "left"
		: top >= bottom
			? "top"
			: "bottom";
	const width = (vertical ? Math.max(left, right) : area.right - area.left) - gap * 2;
	const height = (vertical ? area.bottom - area.top : Math.max(top, bottom)) - gap * 2;
	return {
		side,
		width,
		height,
		position(w: number, h: number) {
			let x = (bar.left + bar.right - w) / 2;
			let y = (bar.top + bar.bottom - h) / 2;
			if (side === "left") x = bar.left - gap - w;
			if (side === "right") x = bar.right + gap;
			if (side === "top") y = bar.top - gap - h;
			if (side === "bottom") y = bar.bottom + gap;
			return {
				left: Math.max(area.left + gap, Math.min(x, area.right - gap - w)),
				top: Math.max(area.top + gap, Math.min(y, area.bottom - gap - h)),
			};
		},
	};
}
