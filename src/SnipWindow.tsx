import { useCallback, useEffect, useRef, useState } from "react";
import type { Preferences, SnipCommand, SnipState } from "../electron/snipCore";
import "./snip.css";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
const actions: [string, SnipCommand["action"]][] = [
	["复制", "copy"],
	["保存 PNG", "save"],
	["贴图", "pin"],
	["提取文字", "ocr"],
	["翻译", "translate"],
	["取消", "close"],
];
const fields: [keyof Preferences, string, string][] = [
	["shortcut", "全局快捷键", "F1 或 Alt+Shift+A"],
	["base", "Base URL", "https://api.openai.com/v1"],
	["key", "API Key", "可选"],
	["model", "Model", "gpt-4o-mini"],
	["mirror", "国内镜像前缀", "留空直连 GitHub"],
	["token", "GitHub Token", "私有仓库只读 Token（直连）"],
];
export function SnipWindow() {
	const [state, setState] = useState<SnipState>();
	const [config, setConfig] = useState<Preferences>();
	const [source, setSource] = useState("");
	const [result, setResult] = useState("");
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const drag = useRef<{ x: number; y: number } | null>(null);
	const fail = useCallback((error: unknown) => {
		setStatus(String(error));
		setBusy(false);
	}, []);
	const translate = useCallback(async (text: string) => {
		setBusy(true);
		setStatus("正在翻译…");
		try {
			const response = await send({ action: "submit", text });
			setResult(response.text ?? "");
			setStatus("");
			setBusy(false);
		} catch (error) {
			setStatus(String(error));
			setBusy(false);
		}
	}, []);
	useEffect(() => {
		function handleEscape(event: KeyboardEvent) {
			if (event.key === "Escape") void send({ action: "close" });
		}
		window.addEventListener("keydown", handleEscape);
		async function load() {
			const { state } = await send({ action: "init" });
			if (!state) return;
			setState(state);
			setConfig(state.config);
			if (state.mode === "ocr" || state.mode === "translate") {
				setBusy(true);
				setStatus("正在离线识别…");
				const { text } = await send({ action: "read" });
				setSource(text ?? "");
				setBusy(false);
				setStatus(text ? "" : "未识别到文字");
				if (text && state.mode === "translate") await translate(text);
			}
		}
		void load().catch(fail);
		return () => window.removeEventListener("keydown", handleEscape);
	}, [translate, fail]);
	function copy(text: string) {
		void (window.electronAPI.copyToClipboard?.(text) ?? navigator.clipboard.writeText(text))
			.then(() => setStatus("已复制"))
			.catch(fail);
	}
	if (state?.mode === "pin")
		return (
			<img
				className="pin-image"
				draggable={false}
				alt="贴图"
				src={state.image}
				onPointerDown={(e) => {
					if (e.button !== 0) return;
					drag.current = { x: e.screenX - window.screenX, y: e.screenY - window.screenY };
					e.currentTarget.setPointerCapture(e.pointerId);
				}}
				onLostPointerCapture={() => {
					drag.current = null;
				}}
				onPointerMove={(e) => {
					if (drag.current)
						void send({
							action: "move",
							x: e.screenX - drag.current.x,
							y: e.screenY - drag.current.y,
						});
				}}
				onWheel={(e) => {
					e.preventDefault();
					void send({ action: e.ctrlKey ? "opacity" : "scale", y: -Math.sign(e.deltaY) });
				}}
				onDoubleClick={() => void send({ action: "close" })}
			/>
		);
	if (state?.mode === "toolbar")
		return (
			<main className="snip toolbar">
				{actions.map(([name, action]) => (
					<button
						type="button"
						key={action}
						onClick={() => void send({ action }).catch((error) => window.alert(String(error)))}
					>
						{name}
					</button>
				))}
			</main>
		);
	return (
		<main className="snip">
			<header>
				{config ? "截屏与更新设置" : "文字识别 · 中英互译"}
				<button type="button" onClick={() => void send({ action: "close" })}>
					关闭
				</button>
			</header>
			{config ? (
				<>
					{fields.map(([key, label, placeholder]) => (
						<label key={key}>
							{label}
							<input
								type={key === "key" || key === "token" ? "password" : "text"}
								value={config[key]}
								placeholder={placeholder}
								onChange={(e) => setConfig({ ...config, [key]: e.target.value.trim() })}
							/>
						</label>
					))}
					<p>
						OCR 在 Windows 本机运行。翻译会将文字依次发送给已配置的
						API、Google、MyMemory，成功后停止。镜像留空即可直连。
					</p>
					<button
						type="button"
						onClick={() => void send({ action: "configure", config }).catch(fail)}
					>
						保存设置
					</button>
				</>
			) : (
				<>
					<div>
						原文{" "}
						<button type="button" disabled={!source} onClick={() => copy(source)}>
							复制原文
						</button>{" "}
						<button
							type="button"
							disabled={busy || !source.trim()}
							onClick={() => void translate(source)}
						>
							翻译
						</button>
					</div>
					<textarea
						aria-label="原文"
						disabled={busy}
						value={source}
						onChange={(e) => {
							setSource(e.target.value);
							setResult("");
							setStatus("");
						}}
					/>
					{result && (
						<>
							<div>
								译文{" "}
								<button type="button" onClick={() => copy(result)}>
									复制译文
								</button>
							</div>
							<textarea aria-label="译文" readOnly value={result} />
						</>
					)}
				</>
			)}
			{status && <p role="status">{status}</p>}
		</main>
	);
}
