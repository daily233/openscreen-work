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
export function IconButton({
	icon: Icon,
	label,
	click,
	active,
	disabled,
	toggle,
}: {
	icon: LucideIcon;
	label: string;
	click: () => void;
	active?: boolean;
	disabled?: boolean;
	toggle?: boolean;
}) {
	return (
		<button
			className="snip-icon"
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
	comparison: boolean;
	toggle: () => void;
	back: () => void;
	copyText: () => void;
	translation: boolean;
	crop: boolean;
}) {
	const divider = <i className="mx-1 h-[22px] w-px shrink-0 bg-white/15" />;
	return (
		<div
			className={styles.hudBar + " " + styles.hudBarHorizontal + " snip-tools"}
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
									click={() => p.select(p.tool === id ? null : id)}
								/>
							))}
							{p.tool && (
								<>
									<input
										type="color"
										className="size-6 shrink-0 cursor-pointer bg-transparent"
										title="颜色"
										aria-label="颜色"
										value={p.color}
										onChange={(e) => p.setColor(e.target.value)}
									/>
									<input
										type="range"
										min="1"
										max="12"
										className="w-16 shrink-0 accent-emerald-400"
										aria-label="粗细"
										title="粗细"
										value={p.width}
										onChange={(e) => p.setWidth(+e.target.value)}
									/>
								</>
							)}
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
	);
}
