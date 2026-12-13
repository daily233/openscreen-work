import { useEffect, useState } from "react";
import type { HudEdge } from "../../../electron/hudWindowBounds";

export function useHudDock(blocked: boolean) {
	const [edge, setEdge] = useState<HudEdge | null>(null);
	const [hovered, setHovered] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [tucked, setTucked] = useState(false);
	useEffect(() => window.electronAPI?.onHudOverlayDock?.(setEdge), []);

	const idle = edge !== null && !hovered && !blocked && !dragging;
	useEffect(() => {
		setTucked(false);
		if (!idle) return;
		const timer = window.setTimeout(() => setTucked(true), 450);
		return () => window.clearTimeout(timer);
	}, [idle, edge]);

	return { edge, collapsed: idle && tucked, setHovered, setDragging };
}
