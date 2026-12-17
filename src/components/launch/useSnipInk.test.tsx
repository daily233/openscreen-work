// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSnipInk } from "./useSnipInk";

it("crops a pin in source pixels and rotates the replacement image", () => {
	const img = document.createElement("img");
	img.dataset.frozen = "pin";
	const replace = (src: string, width: number, height: number) => {
		img.src = src;
		Object.defineProperties(img, {
			naturalWidth: { configurable: true, value: width },
			naturalHeight: { configurable: true, value: height },
		});
	};
	replace("original.png", 400, 200);
	document.body.append(img);
	const proto = HTMLCanvasElement.prototype;
	const drawImage = vi.fn();
	vi.spyOn(proto, "getContext").mockReturnValue({
		drawImage,
		translate: vi.fn(),
		rotate: vi.fn(),
	} as unknown as CanvasRenderingContext2D);
	vi.spyOn(proto, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
		return `${this.width}x${this.height}.png`;
	});
	const rect = { x: 0, y: 0, width: 200, height: 100 };
	const { result, unmount } = renderHook(() => useSnipInk(rect, rect, true));
	try {
		const crop = { x: 10, y: 20, width: 80, height: 50 };
		expect(result.current.exportImage("crop", crop)).toBe("160x100.png");
		act(() => result.current.clear());
		replace("160x100.png", 160, 100);
		drawImage.mockClear();
		expect(result.current.exportImage("rotate")).toBe("100x160.png");
		expect(drawImage.mock.calls[0][0]).toBe(img);
	} finally {
		unmount();
		img.remove();
		vi.restoreAllMocks();
	}
});
