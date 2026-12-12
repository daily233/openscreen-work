import { ArrowLeft, Copy, Download, Languages, Pin, ScanText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
export type Rect = { x: number; y: number; width: number; height: number };
const edges = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export function adjust(r: Rect, b: Rect, edge: string, dx: number, dy: number) {
	const right = r.x + r.width,
		bottom = r.y + r.height;
	if (edge === "move")
		return {
			...r,
			x: clamp(r.x + dx, b.x, b.x + b.width - r.width),
			y: clamp(r.y + dy, b.y, b.y + b.height - r.height),
		};
	const x = edge.includes("w") ? clamp(r.x + dx, b.x, right - Math.min(8, r.width)) : r.x;
	const y = edge.includes("n") ? clamp(r.y + dy, b.y, bottom - Math.min(8, r.height)) : r.y;
	return {
		x,
		y,
		width: edge.includes("e")
			? clamp(right + dx - x, Math.min(8, r.width), b.x + b.width - x)
			: right - x,
		height: edge.includes("s")
			? clamp(bottom + dy - y, Math.min(8, r.height), b.y + b.height - y)
			: bottom - y,
	};
}
const actions = [
	["copy", "复制", Copy],
	["save", "保存 PNG", Download],
	["pin", "贴图 (P)", Pin],
	["ocr", "提取文字", ScanText],
	["translate", "翻译", Languages],
	["close", "取消", X],
] as const;
type Action = (typeof actions)[number][0];
const button =
	"flex items-center justify-center gap-1 rounded-lg px-2 h-8 hover:bg-white/10 active:bg-white/20 disabled:opacity-50";
export function SnipSelection({
	rect: r,
	bounds: b,
	change,
	cancel,
	autoPin,
}: {
	rect: Rect;
	bounds: Rect;
	change: (r: Rect) => void;
	cancel: () => void;
	autoPin: boolean;
}) {
	const drag = useRef<{ edge: string; x: number; y: number; start: Rect } | null>(null);
	const [comparison, setComparison] = useState(true);
	const [translation, setTranslation] = useState<{ source: string; result: string } | null>(null);
	const [status, setStatus] = useState("");
	const request = useRef(0);
	const [busy, setBusy] = useState(false);
	function back() {
		request.current++;
		setTranslation(null);
		setStatus("");
		setBusy(false);
	}
	async function run(action: Action) {
		if (action === "close") {
			cancel();
			return;
		}
		if (busy) return;
		const id = ++request.current;
		setBusy(true);
		setStatus("");
		try {
			if (action === "translate") {
				setTranslation({ source: "", result: "" });
				setStatus("正在识别…");
				const source = (await window.electronAPI.snip({ action: "read", rect: r })).text?.trim();
				if (request.current !== id) return;
				if (!source) throw Error("未识别到文字");
				setTranslation({ source, result: "" });
				setStatus("正在翻译…");
				const result =
					(await window.electronAPI.snip({ action: "submit", rect: r, text: source })).text ?? "";
				if (request.current !== id) return;
				setTranslation({ source, result });
				setStatus("");
			} else if (
				(await window.electronAPI.snip({ action, rect: r })).done &&
				request.current === id
			)
				cancel();
		} catch (e) {
			if (request.current === id) setStatus(String(e));
		} finally {
			if (request.current === id) setBusy(false);
		}
	}
	const pin = useRef(() => void run("pin"));
	pin.current = () => void run("pin");
	useEffect(() => window.electronAPI.onPinSelection?.(() => pin.current()), []);
	const started = useRef(false);
	useEffect(() => {
		if (autoPin && !started.current) {
			started.current = true;
			void run("pin");
		}
		function key(e: KeyboardEvent) {
			if (e.key === "Escape" && translation) {
				e.stopImmediatePropagation();
				back();
			}
			if (e.key.toLowerCase() === "p" || (e.ctrlKey && e.key.toLowerCase() === "t")) {
				e.preventDefault();
				void run("pin");
			}
		}
		window.addEventListener("keydown", key, true);

		return () => {
			window.removeEventListener("keydown", key, true);
		};
	});
	// Give even a single line of OCR enough room to scroll without changing the crop.
	const view = translation
		? {
				width: Math.min(b.width, Math.max(200, r.width)),
				height: Math.min(b.height, Math.max(88, r.height)),
			}
		: { width: r.width, height: r.height };
	const left = Math.min(r.x, b.x + b.width - view.width);
	const y = Math.min(r.y, b.y + b.height - view.height);
	const width = translation ? 354 : 240;
	const below = y + view.height + 10;
	const top = below + 44 <= b.y + b.height ? below : y >= b.y + 54 ? y - 54 : b.y + b.height - 54;
	return (
		<>
			<div
				className="absolute cursor-move outline outline-1 outline-emerald-400"
				style={{ left, top: y, ...view }}
				onPointerDown={(e) => {
					if (translation || busy || e.button !== 0) return;
					e.currentTarget.setPointerCapture(e.pointerId);
					drag.current = {
						start: r,
						x: e.clientX,
						y: e.clientY,
						edge: (e.target as HTMLElement).dataset.edge ?? "move",
					};
				}}
				onLostPointerCapture={() => {
					drag.current = null;
				}}
				onPointerMove={(e) => {
					const d = drag.current;
					if (d) change(adjust(d.start, b, d.edge, e.clientX - d.x, e.clientY - d.y));
				}}
			>
				{translation ? (
					<div className="h-full cursor-text select-text overflow-auto whitespace-pre-wrap break-words bg-slate-950/95 p-3 text-sm text-white">
						{comparison && translation.source && (
							<p className="mb-2 border-b border-white/20 pb-2 text-slate-300">
								{translation.source}
							</p>
						)}
						{translation.result}
					</div>
				) : (
					edges.map((edge) => (
						<span
							key={edge}
							data-edge={edge}
							className="absolute grid place-items-center"
							style={{
								cursor: edge + "-resize",
								left: edge.includes("w") ? 0 : edge.includes("e") ? "100%" : "50%",
								top: edge.includes("n") ? 0 : edge.includes("s") ? "100%" : "50%",
								transform: "translate(-50%,-50%)",
								width: edge === "n" || edge === "s" ? "calc(100% - 12px)" : 12,
								height: edge === "e" || edge === "w" ? "calc(100% - 12px)" : 12,
							}}
						>
							<span className="pointer-events-none size-2 rounded-sm border border-emerald-600 bg-white" />
						</span>
					))
				)}
			</div>
			<div
				className="absolute left-0 top-0 flex cursor-default items-center justify-evenly rounded-xl border border-white/15 bg-slate-900 p-1 text-xs text-white shadow-xl"
				style={{
					width,
					transform:
						"translate3d(" +
						clamp(left + view.width - width, b.x, b.x + b.width - width) +
						"px," +
						top +
						"px,0)",
				}}
			>
				{status && (
					<div
						role="status"
						className="absolute w-full rounded-lg bg-slate-900 p-2"
						style={top > b.y + 80 ? { bottom: "110%" } : { top: "110%" }}
					>
						{status}
					</div>
				)}
				{translation ? (
					<>
						<button className={button} type="button" onClick={back}>
							<ArrowLeft size={15} />
							返回
						</button>
						<button
							className={button}
							type="button"
							role="switch"
							aria-checked={comparison}
							onClick={() => setComparison(!comparison)}
						>
							<span className={comparison ? "text-emerald-300" : "text-slate-400"}>原文对比</span> /{" "}
							<span className={!comparison ? "text-emerald-300" : "text-slate-400"}>
								仅显示译文
							</span>
						</button>
						<button
							className={button}
							type="button"
							disabled={!translation.result}
							onClick={() =>
								void (
									window.electronAPI.copyToClipboard?.(translation.result) ??
									navigator.clipboard.writeText(translation.result)
								)
									.then(() => setStatus("已复制"))
									.catch((e) => setStatus(String(e)))
							}
						>
							<Copy size={14} />
							复制
						</button>
					</>
				) : (
					actions.map(([action, label, Icon]) => (
						<button
							type="button"
							className={button}
							key={action}
							title={label}
							aria-label={label}
							disabled={busy && action !== "close"}
							onClick={() => void run(action)}
						>
							<Icon size={17} />
						</button>
					))
				)}
			</div>
		</>
	);
}
