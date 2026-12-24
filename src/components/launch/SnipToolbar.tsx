import {
	ArrowLeft,
	ArrowUpRight,
	Bold,
	Brush,
	Check,
	Circle,
	Columns2,
	Copy,
	Crop,
	Download,
	Droplets,
	Eraser,
	Globe,
	Grid3X3,
	Highlighter,
	Image as ImageIcon,
	Italic,
	Languages,
	LetterText,
	type LucideIcon,
	Minus,
	Pin,
	Redo2,
	ScanText,
	Sparkles,
	Square,
	Type,
	Undo2,
	X,
	Zap,
} from "lucide-react";
import { motion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import type {
	AnnotationFont,
	Engine,
	PinControl,
	PinToolbarState,
	TargetLang,
} from "../../../electron/snipCore";
import { ICON_SIZE } from "./HudIcons";
import styles from "./LaunchWindow.module.css";
import { Choice, Spectrum } from "./SnipPicker";
import { fontChoices, type Tool } from "./snipDrawing";
export type Action = "copy" | "save" | "pin" | "translate" | "ocr" | "done" | "close" | "crop";
const groups: Tool[][] = [
	["rectangle", "ellipse"],
	["arrow", "line"],
	["brush", "highlight"],
	["mosaic", "blur"],
];

function groupFor(tool: Tool | null) {
	return tool && groups.find((group) => group.includes(tool));
}

const tools: [Tool, string, LucideIcon][] = [
	["rectangle", "矩形", Square],
	["ellipse", "椭圆", Circle],
	["arrow", "箭头", ArrowUpRight],
	["line", "直线", Minus],
	["brush", "画笔", Brush],
	["highlight", "荧光笔", Highlighter],
	["mosaic", "马赛克", Grid3X3],
	["blur", "高斯模糊", Droplets],
	["text", "文字", Type],
	["erase", "橡皮擦", Eraser],
];
const colors = [
	["红色", "#ff4949"],
	["橙色", "#fb923c"],
	["黄色", "#facc15"],
	["青柠", "#a3e635"],
	["绿色", "#22c55e"],
	["青绿", "#14b8a6"],
	["天蓝", "#38bdf8"],
	["蓝色", "#3b82f6"],
	["靛蓝", "#6366f1"],
	["紫色", "#a855f7"],
	["洋红", "#d946ef"],
	["粉色", "#f472b6"],
	["白色", "#ffffff"],
	["浅灰", "#cbd5e1"],
	["深灰", "#64748b"],
	["黑色", "#000000"],
];

export const engineLabels: Record<Engine, string> = {
	google: "Google 翻译",
	fast: "极速翻译",
	ai: "AI 精翻",
};
export const targetLanguages: [TargetLang, string][] = [
	["zh-CN", "中文"],
	["en", "English"],
	["ja", "日本語"],
	["ko", "한국어"],
	["zh-TW", "繁體中文"],
];

const engineIcons = { google: Globe, fast: Zap, ai: Sparkles };
const engineChoices = (["google", "fast", "ai"] as const).map(
	(id) => [id, engineLabels[id], engineIcons[id]] as const,
);
export function TranslationChoices({
	language,
	engine,
	chooseLanguage,
	chooseEngine,
	disabled,
	onOpen,
}: {
	language: TargetLang;
	engine: Engine;
	chooseLanguage: (language: TargetLang) => void;
	chooseEngine: (engine: Engine) => void;
	disabled?: boolean;
	onOpen?: (open: boolean) => void;
}) {
	return (
		<>
			<Choice<TargetLang>
				compact
				icon={Languages}
				label="目标语言"
				value={language}
				items={targetLanguages}
				disabled={disabled}
				choose={chooseLanguage}
				onOpen={onOpen}
			/>
			<Choice<Engine>
				compact
				icon={engineIcons[engine]}
				label="翻译引擎"
				value={engine}
				items={engineChoices}
				disabled={disabled}
				choose={chooseEngine}
				onOpen={onOpen}
			/>
		</>
	);
}

const quickColors = [
	["红色", "#ff4949"],
	["黄色", "#facc15"],
	["绿色", "#22c55e"],
	["蓝色", "#38bdf8"],
	["紫色", "#a855f7"],
	["黑色", "#0f172a"],
] as const;

function stepAnnotationSize(tool: Tool, current: number, delta: number) {
	return Math.max(tool === "text" ? 10 : 1, current + delta);
}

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
	return stepAnnotationSize(tool, tool === "text" ? fontSize : width, step);
}

type Tint = "blue" | "cyan" | "green" | "amber" | "purple" | "rose";
const toolTints: Partial<Record<Tool, Tint>> = {
	rectangle: "blue",
	ellipse: "blue",
	arrow: "cyan",
	line: "cyan",
	brush: "amber",
	highlight: "amber",
	mosaic: "purple",
	blur: "purple",
	text: "green",
	erase: "rose",
};

export function IconButton({
	icon: Icon,
	label,
	click,
	active,
	disabled,
	toggle,
	tool,
	tint,
	primary,
}: {
	icon: LucideIcon;
	label: string;
	click: () => void;
	active?: boolean;
	disabled?: boolean;
	toggle?: boolean;
	tool?: Tool;
	tint?: Tint;
	primary?: boolean;
}) {
	return (
		<button
			className="snip-icon shrink-0 whitespace-nowrap"
			data-tool={tool}
			data-tint={tool ? toolTints[tool] : tint}
			data-primary={primary}
			data-grouped={tool && groupFor(tool) ? "true" : undefined}
			type="button"
			disabled={disabled}
			title={label}
			aria-label={label}
			role={toggle ? "switch" : undefined}
			aria-checked={toggle ? active : undefined}
			aria-pressed={!toggle ? active : undefined}
			onClick={click}
		>
			<Icon size={ICON_SIZE} strokeWidth={1.75} />
		</button>
	);
}
export function SnipToolbar(p: {
	onHeight?: (height: number) => void;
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
	italic: boolean;
	setItalic: (italic: boolean) => void;
	comparison: boolean;
	toggle: () => void;
	back: () => void;
	copyText: () => void;
	translation: boolean;
	translationReady?: boolean;
	translationOptions?: PinToolbarState["translationOptions"];
	sendControl?: (control: PinControl) => void;
	crop: boolean;
}) {
	const [palette, setPalette] = useState(false);
	const [spectrum, setSpectrum] = useState(false);
	const [choiceOpen, setChoiceOpen] = useState(false);
	const [fontOpen, setFontOpen] = useState(false);
	const [variants, setVariants] = useState<Partial<Record<Tool, Tool>>>({});
	const group = groupFor(p.tool);
	const buttons = tools.filter(([id]) => {
		const pair = groupFor(id);
		if (!pair) return true;
		const current = p.tool && pair.includes(p.tool) ? p.tool : variants[pair[0]];
		return id === (current ?? pair[0]);
	});
	function choose(id: Tool) {
		setPalette(false);
		setSpectrum(false);
		setFontOpen(false);
		const pair = groupFor(id);
		if (pair) setVariants((previous) => ({ ...previous, [pair[0]]: id }));
		p.select(id === p.tool ? null : id);
	}
	const [anchor, setAnchor] = useState(0);
	const toolbar = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!p.tool) return;
		const bar = toolbar.current;
		const active = bar?.querySelector<HTMLElement>("[data-tool][aria-pressed=true]");
		if (bar && active) setAnchor(active.offsetLeft - bar.scrollLeft);
	}, [p.tool]);
	const canColor = p.tool !== "mosaic" && p.tool !== "blur" && p.tool !== "erase";
	const editingText = p.tool === "text";
	const hasOptions = Boolean(p.tool && !p.crop && !p.translation);
	const height =
		p.translation && choiceOpen
			? 240
			: !hasOptions
				? 60
				: editingText && fontOpen
					? 390
					: canColor && palette
						? spectrum
							? 420
							: 236
						: 124;
	const { onHeight } = p;
	useLayoutEffect(() => {
		onHeight?.(height);
	}, [height, onHeight]);
	const obscuring = p.tool === "mosaic" || p.tool === "blur";

	const min = editingText ? 10 : 1;
	const max = editingText ? 72 : 12;
	const value = editingText ? p.fontSize : p.width;
	const sliderValue = Math.min(max, Math.max(min, value));
	const activeColor = p.color.toLowerCase();
	const setSize = editingText ? p.setFontSize : p.setWidth;
	const divider = <i className="mx-1 h-[22px] w-px shrink-0 snip-divider" />;
	return (
		<div className="relative inline-block w-fit max-w-full pointer-events-auto">
			<motion.div
				layout
				transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.8 }}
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
						{p.translationOptions && p.sendControl && (
							<TranslationChoices
								{...p.translationOptions}
								onOpen={setChoiceOpen}
								chooseLanguage={(value) => p.sendControl?.({ action: "language", value })}
								chooseEngine={(value) => p.sendControl?.({ action: "engine", value })}
							/>
						)}
						<IconButton
							tint="cyan"
							icon={p.comparison ? Columns2 : LetterText}
							toggle
							active={p.comparison}
							label={p.comparison ? "原文对比 · 切换仅显示译文" : "仅显示译文 · 切换原文对比"}
							click={p.toggle}
						/>
						<IconButton tint="blue" icon={Copy} label="复制" click={p.copyText} />
						<IconButton
							tint="purple"
							icon={ImageIcon}
							label="复制翻译截图"
							disabled={!p.translationReady}
							click={() => p.run("copy")}
						/>
						<IconButton
							tint="green"
							icon={Download}
							label="保存翻译截图"
							disabled={!p.translationReady}
							click={() => p.run("save")}
						/>
						{!p.pin && (
							<IconButton
								icon={Pin}
								label="贴图翻译结果"
								disabled={!p.translationReady}
								click={() => p.run("pin")}
							/>
						)}
					</>
				) : !p.crop ? (
					<>
						{buttons.map(([id, title, icon]) => (
							<IconButton
								key={id}
								label={title}
								icon={icon}
								active={p.tool === id}
								tool={id}
								click={() => choose(id)}
							/>
						))}
						{divider}
						<IconButton label="撤销" icon={Undo2} disabled={!p.canUndo} click={p.undo} />
						<IconButton label="重做" icon={Redo2} disabled={!p.canRedo} click={p.redo} />
						{divider}
						{p.pin && (
							<IconButton label="裁剪" tint="cyan" icon={Crop} click={() => p.run("crop")} />
						)}
						<IconButton label="提取文字" tint="cyan" icon={ScanText} click={() => p.run("ocr")} />
						<IconButton
							label="翻译"
							tint="purple"
							icon={Languages}
							click={() => p.run("translate")}
						/>
						{!p.pin && (
							<IconButton label="贴图 (P)" tint="amber" icon={Pin} click={() => p.run("pin")} />
						)}
						<IconButton label="保存 PNG" tint="green" icon={Download} click={() => p.run("save")} />
						<IconButton primary label="复制" icon={Copy} click={() => p.run("copy")} />
					</>
				) : (
					<>
						<IconButton label="取消" tint="rose" icon={X} click={() => p.run("close")} />
						<IconButton label="确认裁剪" primary icon={Check} click={() => p.run("done")} />
					</>
				)}
			</motion.div>
			{p.tool && !p.crop && !p.translation && (
				<motion.div
					initial={{ opacity: 0, y: -5 }}
					animate={{ opacity: 1, y: 0 }}
					transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.8 }}
					className={styles.hudPopover + " snip-tool-options"}
					style={{ left: `clamp(0px, ${anchor}px, 100% - min(100%, 420px))` }}
				>
					{canColor && (
						<>
							{quickColors.map(([name, hex]) => (
								<button
									type="button"
									key={hex}
									className="snip-quick-color"
									aria-label={`快选${name}`}
									aria-pressed={activeColor === hex}
									style={{ backgroundColor: hex }}
									onClick={() => {
										p.setColor(hex);
										setPalette(false);
										setSpectrum(false);
									}}
								/>
							))}
							<button
								type="button"
								className="snip-color"
								aria-label="标注颜色"
								aria-expanded={palette}
								data-active={palette || !quickColors.some(([, hex]) => hex === activeColor)}
								onClick={() => {
									setSpectrum(false);
									setPalette(!palette);
								}}
							/>{" "}
						</>
					)}
					{obscuring && (
						<>
							<button
								type="button"
								className="snip-variant"
								aria-pressed={p.tool === "mosaic"}
								onClick={() => p.select("mosaic")}
							>
								马赛克
							</button>
							<button
								type="button"
								className="snip-variant"
								aria-pressed={p.tool === "blur"}
								onClick={() => p.select("blur")}
							>
								高斯模糊
							</button>
						</>
					)}
					{group &&
						!obscuring &&
						tools.map(([id, title, icon]) =>
							group.includes(id) ? (
								<IconButton
									key={id}
									label={title}
									icon={icon}
									active={p.tool === id}
									click={() => choose(id)}
								/>
							) : null,
						)}
					{editingText && (
						<>
							<Choice
								label="字体"
								value={p.font}
								items={fontChoices}
								choose={p.setFont}
								onOpen={(open) => {
									setFontOpen(open);
									if (open) setPalette(false);
								}}
							/>
							<IconButton
								icon={Bold}
								label="加粗"
								active={p.bold}
								click={() => p.setBold(!p.bold)}
							/>
							<IconButton
								icon={Italic}
								label="倾斜"
								active={p.italic}
								click={() => p.setItalic(!p.italic)}
							/>
						</>
					)}
					<input
						type="range"
						min={min}
						max={max}
						aria-label={editingText ? "字号" : "粗细"}
						value={sliderValue}
						aria-valuetext={String(value)}
						title={String(value)}
						style={
							{
								"--dot-size": `${6 + ((sliderValue - min) / (max - min)) * 12}px`,
							} as React.CSSProperties
						}
						onChange={(event) => setSize(+event.target.value)}
					/>
					<span className="snip-size-value" aria-live="off">
						{value}
					</span>
					{canColor && palette && (
						<motion.div
							className={styles.hudPopover + " snip-palette"}
							initial={{ opacity: 0, y: -5 }}
							animate={{ opacity: 1, y: 0 }}
							transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.8 }}
						>
							{colors.map(([name, color]) => (
								<button
									type="button"
									key={color}
									aria-label={name}
									title={name}
									aria-pressed={p.color === color}
									className="snip-swatch"
									style={{ backgroundColor: color }}
									onClick={() => {
										p.setColor(color);
										setPalette(false);
									}}
								/>
							))}
							<button
								type="button"
								className="snip-wheel"
								aria-label="自定义颜色"
								aria-expanded={spectrum}
								onClick={() => setSpectrum(!spectrum)}
							>
								<span aria-hidden="true" />
								{p.color}
							</button>
							{spectrum && <Spectrum color={p.color} setColor={p.setColor} />}
						</motion.div>
					)}
				</motion.div>
			)}
		</div>
	);
}
