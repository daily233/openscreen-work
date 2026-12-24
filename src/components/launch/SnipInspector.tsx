import { useEffect, useRef, useState } from "react";
import type { PixelPatch } from "../../../electron/snipComposite";
import { defaults, type SnipOverlayEvent } from "../../../electron/snipCore";
import { isEditing, isShortcutReleased, matchesHoldShortcut } from "./snipHotkeys";

type Begin = Extract<SnipOverlayEvent, { type: "begin" }>;
type Point = { x: number; y: number };

function colors({ center: { r, g, b } }: PixelPatch) {
	return {
		hex:
			"#" +
			[r, g, b]
				.map((c) => c.toString(16).padStart(2, "0"))
				.join("")
				.toUpperCase(),
		rgb: "rgb(" + r + ", " + g + ", " + b + ")",
	};
}

function Magnifier({ patch }: { patch: PixelPatch }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const ctx = canvas.current?.getContext("2d");
		if (!ctx) return;
		const data = ctx.createImageData(patch.width, patch.height);
		data.data.set(patch.pixels);
		ctx.putImageData(data, 0, 0);
	}, [patch]);
	const { hex, rgb } = colors(patch);
	return (
		<>
			<div className="snip-zoom-grid">
				<canvas ref={canvas} width={patch.width} height={patch.height} />
			</div>
			<strong>
				<i style={{ background: hex }} />
				{hex}
			</strong>
			<div>{rgb}</div>
			<small>左键 / Enter 复制 HEX · Shift 复制 RGB</small>
		</>
	);
}

function offset(position: number, size: number, limit: number) {
	return position + size + 20 <= limit ? position + 16 : Math.max(4, position - size - 16);
}

// One instance per capture generation. Keep pointer traffic out of the selection editor.
export function SnipInspector({ display }: { display: Begin }) {
	const [point, setPoint] = useState(display.pointer ?? { x: 0, y: 0 });
	const [guideActive, setGuide] = useState(false);
	const [eyedropperActive, setEye] = useState(false);
	const [patch, setPatch] = useState<PixelPatch>();
	const [toast, setToast] = useState("");
	useEffect(() => {
		const guide = display.guideShortcut ?? defaults.guideShortcut;
		const eye = display.eyedropperShortcut ?? defaults.eyedropperShortcut;
		let pointer = display.pointer ?? { x: 0, y: 0 };
		let guiding = false,
			picking = false,
			disposed = false;
		let frame = 0,
			revision = 0,
			timer = 0;
		function reset() {
			guiding = picking = false;
			setGuide(false);
			setEye(false);
			setPatch(undefined);
			revision++;
			cancelAnimationFrame(frame);
			frame = 0;
		}
		async function sample(pos: Point) {
			const { patch } = await window.electronAPI.snip({
				action: "pixel-sample",
				generation: display.generation,
				...pos,
			});
			return patch;
		}
		let sampling = false;
		function refresh() {
			if (frame || (!guiding && !picking)) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				setPoint(pointer);
				if (!picking || sampling) return;
				sampling = true;
				const sampled = pointer;
				const request = ++revision;
				void sample(sampled)
					.then((value) => {
						if (request === revision) setPatch(value);
					})
					.catch(() => {
						if (request === revision) setPatch(undefined);
					})
					.finally(() => {
						sampling = false;
						if (!disposed && picking && (sampled !== pointer || revision !== request)) refresh();
					});
			});
		}
		async function copy(rgb: boolean) {
			try {
				const value = await sample(pointer);
				if (disposed || !value) return;
				const text = rgb ? colors(value).rgb : colors(value).hex;
				await (window.electronAPI.copyToClipboard?.(text) ?? navigator.clipboard.writeText(text));
				if (disposed) return;
				setToast("已复制 " + text);
			} catch {
				if (disposed) return;
				setToast("复制失败");
			}
			window.clearTimeout(timer);
			timer = window.setTimeout(() => setToast(""), 1400);
		}
		function move(event: PointerEvent) {
			pointer = { x: event.clientX, y: event.clientY };
			refresh();
		}
		function press(event: PointerEvent) {
			if (!picking || event.button !== 0) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			move(event);
			void copy(event.shiftKey);
		}
		function blockClick(event: MouseEvent) {
			if (picking && event.button === 0) {
				event.preventDefault();
				event.stopImmediatePropagation();
			}
		}
		function down(event: KeyboardEvent) {
			if (isEditing(event)) return;
			if (picking && (event.key === "Enter" || event.key === " " || event.code === "Space")) {
				event.preventDefault();
				event.stopImmediatePropagation();
				if (!event.repeat) void copy(event.shiftKey);
				return;
			}
			const g = matchesHoldShortcut(event, guide);
			const e = matchesHoldShortcut(event, eye);
			if (!g && !e) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (event.repeat) return;
			if (g) {
				guiding = true;
				setGuide(true);
			}
			if (e) {
				picking = true;
				setEye(true);
			}
			setPoint(pointer);
			refresh();
		}
		function up(event: KeyboardEvent) {
			if (isShortcutReleased(event, guide)) {
				guiding = false;
				setGuide(false);
			}
			if (isShortcutReleased(event, eye)) {
				picking = false;
				setEye(false);
				setPatch(undefined);
				revision++;
			}
		}
		window.addEventListener("pointermove", move, true);
		window.addEventListener("pointerdown", press, true);
		window.addEventListener("click", blockClick, true);
		window.addEventListener("keydown", down, true);
		window.addEventListener("keyup", up, true);
		window.addEventListener("blur", reset);
		document.addEventListener("visibilitychange", reset);
		return () => {
			disposed = true;
			revision++;
			cancelAnimationFrame(frame);
			window.clearTimeout(timer);
			window.removeEventListener("pointermove", move, true);
			window.removeEventListener("pointerdown", press, true);
			window.removeEventListener("click", blockClick, true);
			window.removeEventListener("keydown", down, true);
			window.removeEventListener("keyup", up, true);
			window.removeEventListener("blur", reset);
			document.removeEventListener("visibilitychange", reset);
		};
	}, [display]);
	const { x, y } = point;
	const desktop = display.bounds;
	const monitor =
		display.displays?.find(
			(rect) =>
				x + desktop.x >= rect.x &&
				x + desktop.x < rect.x + rect.width &&
				y + desktop.y >= rect.y &&
				y + desktop.y < rect.y + rect.height,
		) ?? desktop;
	const left = monitor.x - desktop.x,
		top = monitor.y - desktop.y;
	const cardTop = top + offset(y - top, 274, monitor.height);
	const badgeTop =
		eyedropperActive && cardTop > y && y - top >= 44
			? y - 40
			: top + offset(y - top, 32, monitor.height);
	return (
		<div className="snip-inspector">
			{guideActive && (
				<>
					<div className="snip-guide-x" style={{ left: x }} />
					<div className="snip-guide-y" style={{ top: y }} />
					<div
						className="snip-coordinates"
						style={{
							left: left + offset(x - left, 120, monitor.width),
							top: badgeTop,
						}}
					>
						{Math.round(x)}, {Math.round(y)}
					</div>
				</>
			)}
			{eyedropperActive && patch && (
				<div
					className="snip-magnifier"
					style={{ left: left + offset(x - left, 224, monitor.width), top: cardTop }}
				>
					<Magnifier patch={patch} />
				</div>
			)}
			{toast && (
				<div
					role="status"
					className="snip-copy-toast"
					style={{ left: left + monitor.width / 2, top: top + monitor.height * 0.85 }}
				>
					{toast}
				</div>
			)}
		</div>
	);
}
