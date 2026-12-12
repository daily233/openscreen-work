import { useState } from "react";
import type { SnipCommand } from "../../../electron/snipCore";
import styles from "./LaunchWindow.module.css";
import type { Action } from "./SnipToolbar";
import type { Point, Transform } from "./snipDrawing";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
export type PinAction = Action | Transform | "toolbar";
export function PinMenu({
	at,
	close,
	toolbar,
	choose,
	shadow,
	setShadow,
}: {
	at: Point;
	shadow: boolean;
	setShadow: (value: boolean) => void;
	close: () => void;
	toolbar: boolean;
	choose: (action: PinAction) => void;
}) {
	const [page, setPage] = useState<"main" | "zoom" | "process">("main");

	function row(label: string, action: () => void, suffix = "", submenu = false) {
		return (
			<button
				type="button"
				className={styles.languageMenuItem}
				onClick={() => {
					action();
					if (!submenu) close();
				}}
			>
				{label}
				<span>{suffix}</span>
			</button>
		);
	}
	const separator = <hr className="my-1 border-white/10" />;
	return (
		<div
			className="fixed inset-0 z-50"
			onPointerDown={(e) => {
				if (e.target === e.currentTarget) close();
			}}
		>
			<div
				className={styles.hudPopover + " fixed max-h-screen max-w-full overflow-y-auto text-white"}
				style={{
					left: Math.max(0, Math.min(at.x, innerWidth - 220)),
					top: Math.max(0, Math.min(at.y, innerHeight - 340)),
				}}
			>
				{page === "main" ? (
					<>
						{row("复制图片", () => choose("copy"))}
						{row("图片另存为…", () => choose("save"))}
						{separator}
						{row("显示工具栏", () => choose("toolbar"), toolbar ? "✓" : "")}
						{row(
							"窗口阴影",
							() => {
								void send({ action: "shadow", enabled: !shadow });
								setShadow(!shadow);
							},
							shadow ? "✓" : "",
						)}
						{separator}
						{row("缩放", () => setPage("zoom"), "›", true)}
						{row("图像处理", () => setPage("process"), "›", true)}
						{separator}
						{row("关闭", () => void send({ action: "close" }))}
						{row("关闭全部贴图", () => void send({ action: "closeAll" }))}
					</>
				) : (
					<>
						{row("‹ 返回", () => setPage("main"), "", true)}
						{separator}
						{page === "zoom" ? (
							<>
								{row("重置大小 (100%)", () => void send({ action: "reset" }))}
								{row("放大", () => void send({ action: "scale", y: 1 }))}
								{row("缩小", () => void send({ action: "scale", y: -1 }))}
								{[0.25, 0.5, 0.75, 1.5, 2, 3, 4].map((zoom) => (
									<div key={zoom}>
										{row(zoom * 100 + "%", () => void send({ action: "scale", zoom }))}
									</div>
								))}
							</>
						) : (
							<>
								{row("裁剪", () => choose("crop"))}
								{row("水平翻转", () => choose("flipX"))}
								{row("垂直翻转", () => choose("flipY"))}
								{row("顺时针旋转 90°", () => choose("rotate"))}
								{row("提取文字", () => choose("ocr"))}
								{row("翻译", () => choose("translate"))}
							</>
						)}
					</>
				)}
				{separator}
				<div className="px-3 py-1 text-xs tabular-nums text-slate-400">
					{innerWidth} × {innerHeight}
				</div>
			</div>
		</div>
	);
}
