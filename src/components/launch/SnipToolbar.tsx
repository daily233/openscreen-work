import {
	ArrowLeft,
	ArrowUpRight,
	Brush,
	Check,
	Circle,
	Columns2,
	Copy,
	Crop,
	Download,
	Droplets,
	Eraser,
	Grid3X3,
	Highlighter,
	Languages,
	LetterText,
	type LucideIcon,
	Minus,
	Pin,
	Redo2,
	ScanText,
	Square,
	Type,
	Undo2,
	X,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { AnnotationFont } from "../../../electron/snipCore";
import { ICON_SIZE } from "./HudIcons";
import styles from "./LaunchWindow.module.css";
import type { Tool } from "./snipDrawing";
export type Action = "copy" | "save" | "pin" | "translate" | "ocr" | "done" | "close" | "crop";
const tools: [Tool, string, LucideIcon][] = [
	["rectangle", "矩形", Square],
	["ellipse", "椭圆", Circle],
	["arrow", "箭头", ArrowUpRight],
	["line", "直线", Minus],
	["brush", "画笔", Brush],
	["highlight", "荧光笔", Highlighter],
	["mosaic", "马赛克", Grid3X3],
	["blur", "模糊", Droplets],
	["text", "文字", Type],
	["erase", "橡皮擦", Eraser],
];
const colors = [
	["红色", "#ff4949"],
	["橙色", "#fb923c"],
	["黄色", "#facc15"],
	["绿色", "#22c55e"],
	["蓝色", "#3b82f6"],
	["紫色", "#a855f7"],
	["白色", "#ffffff"],
	["黑色", "#000000"],
];

export function sizeShortcut(
	event: KeyboardEvent,
	tool: Tool | null,
	width: number,
	fontSize: number,
) {
	if (!tool || event.altKey || event.ctrlKey || event.metaKey) return;
	if (
		event.target instanceof Element &&
		event.target.closest("input:not([type=range]), textarea, select, [contenteditable]")
	)
		return;
	if (event.key !== "1" && event.key !== "2") return;
	event.preventDefault();
	const step = event.key === "1" ? -1 : 1;
	return tool === "text"
		? Math.max(10, Math.min(72, fontSize + step))
		: Math.max(1, Math.min(12, width + step));
}

export function IconButton({
	icon: Icon,
	label,
	click,
	active,
	disabled,
	toggle,
	tool,
}: {
	icon: LucideIcon;
	label: string;
	click: () => void;
	active?: boolean;
	disabled?: boolean;
	toggle?: boolean;
	tool?: Tool;
}) {
	return (
		<button
			className="snip-icon"
			data-tool={tool}
			type="button"
			disabled={disabled}
			title={label}
			aria-label={label}
			role={toggle ? "switch" : undefined}
			aria-checked={toggle ? active : undefined}
			aria-pressed={!toggle ? active : undefined}
			onClick={click}
		>
			<Icon size={ICON_SIZE} />
		</button>
	);
}
export function SnipToolbar(p: {
	pin: boolean;
	tool: Tool | null;
	select: (tool: Tool | null) => void;
	run: (action: Action) => void;
	undo: () => void;
	redo: () => void;
	canUndo: boolean;
	canRedo: boolean;
	width: number;
	setWidth: (width: number) => void;
	color: string;
	setColor: (color: string) => void;
	fontSize: number;
	setFontSize: (size: number) => void;
	font: AnnotationFont;
	setFont: (font: AnnotationFont) => void;
	bold: boolean;
	setBold: (bold: boolean) => void;
	comparison: boolean;
	toggle: () => void;
	back: () => void;
	copyText: () => void;
	translation: boolean;
	crop: boolean;
}) {
	const [anchor, setAnchor] = useState(0);
	const toolbar = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const bar = toolbar.current;
		const active = bar?.querySelector<HTMLElement>("[data-tool][aria-pressed=true]");
		if (bar && active) setAnchor(active.offsetLeft - bar.scrollLeft);
	}, [p.tool]);
	const editingText = p.tool === "text";
	const min = editingText ? 10 : 1;
	const max = editingText ? 72 : 12;
	const value = editingText ? p.fontSize : p.width;
	const setSize = editingText ? p.setFontSize : p.setWidth;
	const divider = <i className="mx-1 h-[22px] w-px shrink-0 bg-white/15" />;
	return (
		<div className="relative min-w-0 max-w-full pointer-events-auto">
			<div
				ref={toolbar}
				className={styles.hudBar + " " + styles.hudBarHorizontal + " snip-tools"}
				onScroll={(event) => {
					const bar = event.currentTarget;
					const active = bar.querySelector<HTMLElement>("[data-tool][aria-pressed=true]");
					if (active) setAnchor(active.offsetLeft - bar.scrollLeft);
				}}
				onWheel={(e) => {
					if (e.currentTarget.scrollWidth > e.currentTarget.clientWidth)
						e.currentTarget.scrollLeft += e.deltaY;
				}}
				role="toolbar"
				aria-label="标注"
			>
				{p.translation ? (
					<>
						<IconButton icon={ArrowLeft} label="返回" click={p.back} />
						<IconButton
							icon={p.comparison ? Columns2 : LetterText}
							toggle
							active={p.comparison}
							label={p.comparison ? "原文对比 · 切换仅显示译文" : "仅显示译文 · 切换原文对比"}
							click={p.toggle}
						/>
						<IconButton icon={Copy} label="复制" click={p.copyText} />
					</>
				) : (
					<>
						{!p.crop && (
							<>
								{tools.map(([id, title, icon]) => (
									<IconButton
										key={id}
										label={title}
										icon={icon}
										active={p.tool === id}
										tool={id}
										click={() => p.select(p.tool === id ? null : id)}
									/>
								))}
								{divider}
								<IconButton label="撤销" icon={Undo2} disabled={!p.canUndo} click={p.undo} />
								<IconButton label="重做" icon={Redo2} disabled={!p.canRedo} click={p.redo} />
								{divider}
								{p.pin && <IconButton label="裁剪" icon={Crop} click={() => p.run("crop")} />}
								<IconButton label="提取文字" icon={ScanText} click={() => p.run("ocr")} />
								<IconButton label="翻译" icon={Languages} click={() => p.run("translate")} />
								{!p.pin && <IconButton label="贴图 (P)" icon={Pin} click={() => p.run("pin")} />}
								<IconButton label="保存 PNG" icon={Download} click={() => p.run("save")} />
								<IconButton label="复制" icon={Copy} click={() => p.run("copy")} />
							</>
						)}
						<IconButton label="取消" icon={X} click={() => p.run("close")} />
						<IconButton
							label={p.crop ? "确认裁剪" : "完成"}
							icon={Check}
							click={() => p.run("done")}
						/>
					</>
				)}
			</div>
			{p.tool && !p.crop && !p.translation && (
				<div
					className={styles.hudPopover + " snip-tool-options"}
					style={{ left: `clamp(0px, ${anchor}px, 100% - min(100%, 290px))` }}
				>
					{editingText && (
						<>
							<select
								aria-label="字体"
								value={p.font}
								onChange={(event) => p.setFont(event.target.value as AnnotationFont)}
							>
								<option value="system">系统</option>
								<option value="yahei">微软雅黑</option>
								<option value="simhei">黑体</option>
								<option value="simsun">宋体</option>
								<option value="mono">等宽</option>
							</select>
							<button
								type="button"
								aria-label="粗体"
								aria-pressed={p.bold}
								onClick={() => p.setBold(!p.bold)}
							>
								<strong>B</strong>
							</button>
						</>
					)}
					<input
						type="range"
						min={min}
						max={max}
						aria-label={editingText ? "字号" : "粗细"}
						value={value}
						title={String(value)}
						style={
							{ "--dot-size": `${6 + ((value - min) / (max - min)) * 12}px` } as React.CSSProperties
						}
						onChange={(event) => setSize(+event.target.value)}
					/>
					{p.tool !== "mosaic" &&
						p.tool !== "blur" &&
						colors.map(([name, color]) => (
							<button
								type="button"
								key={color}
								aria-label={name}
								title={name}
								aria-pressed={p.color === color}
								className="snip-swatch"
								style={{ backgroundColor: color }}
								onClick={() => p.setColor(color)}
							/>
						))}
				</div>
			)}
		</div>
	);
}
