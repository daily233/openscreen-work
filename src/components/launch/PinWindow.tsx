import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SnipCommand } from "../../../electron/snipCore";
import { type Rect, SnipSelection } from "./SnipSelection";
import type { Point } from "./snipDrawing";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
const viewport = () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight });
export function PinWindow({ image }: { image: string }) {
	const [src, setSrc] = useState(image);
	const [rect, setRect] = useState(viewport);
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
	return (
		<div
			className="snip-surface fixed inset-0 overflow-hidden"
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
