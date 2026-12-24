import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Preferences, SnipCommand } from "../../../electron/snipCore";
import { type Rect, SnipSelection } from "./SnipSelection";
import type { Point } from "./snipDrawing";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
const viewport = () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight });

type Segmenter = {
	segment(value: string): Iterable<{ segment: string }>;
};

function createSegmenter(granularity: "word" | "grapheme"): Segmenter {
	const { Segmenter } = Intl as typeof Intl & {
		Segmenter?: new (locale: undefined, options: { granularity: "word" | "grapheme" }) => Segmenter;
	};
	if (Segmenter) return new Segmenter(undefined, { granularity });
	return {
		segment: (value) => Array.from(value, (segment) => ({ segment })),
	};
}

function textCard(text: string) {
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("无法创建贴图");
	const dpr = Math.max(2, window.devicePixelRatio || 2);
	const font = `14px "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif`;
	const lineHeight = 14 * 1.55;
	const limit = Math.floor((680 - 40) / lineHeight);
	const measure = (value: string) => ctx.measureText(value).width;
	ctx.font = font;
	const lines: string[] = [];
	const words = createSegmenter("word");
	const chars = createSegmenter("grapheme");
	let line = "";
	function flush() {
		lines.push(line.trimEnd());
		line = "";
		return lines.length > limit;
	}
	for (const { segment } of words.segment(text.replace(/\r\n?/g, "\n"))) {
		if (segment === "\n") {
			if (flush()) break;
			continue;
		}
		if (line && measure(line + segment) > 520 && flush()) break;
		if (segment.length <= 80 && measure(segment) <= 520) {
			line += segment;
			continue;
		}
		for (const { segment: char } of chars.segment(segment)) {
			if (line && measure(line + char) > 520 && flush()) break;
			line += char;
		}
		if (lines.length > limit) break;
	}
	flush();
	if (lines.length > limit) {
		lines.length = limit;
		const last = Array.from(chars.segment(lines[limit - 1]), (part) => part.segment);
		while (last.length && measure(last.join("") + "…") > 520) last.pop();
		lines[limit - 1] = last.join("") + "…";
	}
	const width = Math.max(140, Math.min(560, Math.ceil(Math.max(...lines.map(measure))) + 40));
	const height = Math.max(64, Math.min(680, Math.ceil(lines.length * lineHeight + 40)));
	canvas.width = Math.ceil(width * dpr);
	canvas.height = Math.ceil(height * dpr);
	ctx.scale(dpr, dpr);
	const gradient = ctx.createLinearGradient(0, 0, 0, height);
	gradient.addColorStop(0, "#181d2c");
	gradient.addColorStop(0.5, "#121622");
	gradient.addColorStop(1, "#10131d");
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, width, height);
	ctx.font = font;
	ctx.fillStyle = "#f5f7fa";
	ctx.textBaseline = "middle";
	lines.forEach((value, i) => ctx.fillText(value, 20, 20 + (i + 0.5) * lineHeight));
	return { dataUrl: canvas.toDataURL("image/png"), rect: { x: 0, y: 0, width, height } };
}

export function PinWindow({
	image,
	text,
	config,
}: {
	image: string;
	text?: string;
	config?: Preferences;
}) {
	const [src, setSrc] = useState(image);
	const [rect, setRect] = useState(viewport);
	useEffect(() => {
		if (image || !text) return;
		async function initialize(value: string) {
			const { dataUrl, rect } = textCard(value);
			await send({ action: "replace", image: dataUrl, rect });
			setRect(viewport());
			setSrc(dataUrl);
		}
		void initialize(text).catch(() => send({ action: "close" }));
	}, [image, text]);
	const imageRef = useRef<HTMLImageElement>(null);
	const readySent = useRef(false);
	const notifyReady = useCallback(async () => {
		const img = imageRef.current;
		if (!img || readySent.current) return;
		await img.decode().catch(() => undefined);
		requestAnimationFrame(() => {
			if (readySent.current || imageRef.current !== img || !img.isConnected) return;
			readySent.current = true;
			void send({ action: "pin-ready" });
		});
	}, []);
	useEffect(() => {
		const img = imageRef.current;
		if (img?.complete && img.naturalWidth > 0) void notifyReady();
	}, [notifyReady]);
	const pin = useMemo(() => ({ replace: setSrc }), []);
	const drag = useRef<{ start: Rect; edge: string; point: Point } | null>(null);
	useEffect(() => {
		const resize = () => setRect(viewport());
		window.addEventListener("resize", resize);
		return () => window.removeEventListener("resize", resize);
	}, []);
	if (!src) return null;
	return (
		<div
			className="snip-surface snip-pin fixed inset-0 overflow-hidden"
			onPointerDown={(e) => {
				if (e.button !== 0) return;
				const target = e.target as HTMLElement;
				const edge = target.dataset.pinEdge;
				if (!edge && !target.dataset.movePin) return;
				e.currentTarget.setPointerCapture(e.pointerId);
				drag.current = {
					edge: edge ?? "",
					start: { ...rect, x: window.screenX, y: window.screenY },
					point: { x: e.screenX, y: e.screenY },
				};
			}}
			onLostPointerCapture={() => {
				drag.current = null;
			}}
			onPointerMove={(e) => {
				const d = drag.current;
				if (!d) return;
				const dx = e.screenX - d.point.x,
					dy = e.screenY - d.point.y;
				const { start, edge } = d;
				if (!edge) {
					void send({ action: "move", x: start.x + dx, y: start.y + dy });
					return;
				}
				void send({ action: "resize", rect: resizePin(start, edge, dx, dy) });
			}}
		>
			<img
				ref={imageRef}
				src={src}
				alt="贴图"
				data-frozen="pin"
				onLoad={notifyReady}
				draggable={false}
				decoding="sync"
				className="absolute inset-0 h-full w-full object-contain"
			/>
			<SnipSelection
				pin={pin}
				pinGestures={{
					opacity: config?.pinOpacityGesture,
					close: config?.pinCloseGesture,
					reset: config?.pinResetGesture,
				}}
				rect={rect}
				bounds={rect}
				autoPin={false}
				cancel={() => void send({ action: "close" })}
			/>
		</div>
	);
}
export function resizePin(r: Rect, edge: string, dx: number, dy: number) {
	const west = edge.includes("w"),
		north = edge.includes("n");
	const width = Math.max(32, r.width + (west ? -dx : edge.includes("e") ? dx : 0));
	const height = Math.max(32, r.height + (north ? -dy : edge.includes("s") ? dy : 0));
	return {
		x: west ? r.x + r.width - width : r.x,
		y: north ? r.y + r.height - height : r.y,
		width,
		height,
	};
}
