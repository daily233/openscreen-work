import { Eye, EyeOff, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Engine, Preferences, SnipCommand, SnipState } from "../electron/snipCore";
import { useHudTheme } from "./lib/hudTheme";
import "./snip.css";
import { PinWindow } from "./components/launch/PinWindow";
import { ModelField } from "./ModelField";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
const fields = {
	shortcut: ["截屏快捷键", "F1 或 Alt+Shift+A"],
	pinShortcut: ["贴图快捷键", "F3"],
	base: ["Base URL", "https://api.openai.com/v1"],
	key: ["API Key", "可选"],
	token: ["GitHub Token", "私有仓库只读 Token（直连）"],
} as const;
export function SnipWindow() {
	useHudTheme();
	const [state, setState] = useState<SnipState>();
	const [config, setConfig] = useState<Preferences>();
	const [status, setStatus] = useState("");
	const [visible, setVisible] = useState({ key: false, token: false });
	const fail = useCallback((error: unknown) => setStatus(String(error)), []);
	useEffect(() => {
		void send({ action: "init" })
			.then(({ state }) => {
				setState(state);
				setConfig(state?.config);
			})
			.catch(fail);
	}, [fail]);
	useEffect(() => {
		if (state?.mode !== "settings") return;
		function handleEscape(event: KeyboardEvent) {
			if (event.key === "Escape") void send({ action: "close" });
		}
		window.addEventListener("keydown", handleEscape);
		return () => window.removeEventListener("keydown", handleEscape);
	}, [state?.mode]);
	if (state?.mode === "pin" && (state.image || state.pinText)) {
		return <PinWindow image={state.image ?? ""} text={state.pinText} />;
	}
	if (!config) return status ? <p role="alert">{status}</p> : null;
	const close = () => void send({ action: "close" });
	const field = (key: keyof typeof fields) => {
		const [label, placeholder] = fields[key];
		const secret = key === "key" || key === "token";
		return (
			<div className="snip-field">
				<label htmlFor={key}>{label}</label>
				<div className="snip-value">
					<input
						id={key}
						type={secret && !visible[key] ? "password" : "text"}
						value={config[key]}
						placeholder={placeholder}
						onChange={(e) =>
							setConfig({
								...config,
								[key]: key === "key" ? e.target.value : e.target.value.trim(),
							})
						}
					/>
					{secret && (
						<button
							type="button"
							aria-label={`${visible[key] ? "隐藏" : "显示"} ${label}`}
							onClick={() => setVisible((old) => ({ ...old, [key]: !old[key] }))}
						>
							{visible[key] ? <EyeOff size={16} /> : <Eye size={16} />}
						</button>
					)}
				</div>
			</div>
		);
	};
	return (
		<div className="snip-shell">
			<main className="snip">
				<header className="snip-header">
					截屏设置
					<button type="button" aria-label="关闭" title="关闭" onClick={close}>
						<X size={16} />
					</button>
				</header>
				<div className="snip-body">
					<section className="snip-card">
						<h2>快捷键</h2>
						{field("shortcut")}
						{field("pinShortcut")}
					</section>
					<section className="snip-card">
						<h2>翻译与 AI 接口</h2>
						<div className="snip-field">
							<label htmlFor="engine">翻译引擎</label>
							<select
								id="engine"
								aria-label="翻译引擎"
								value={config.engine ?? (config.base && config.model ? "ai" : "fast")}
								onChange={(e) => setConfig({ ...config, engine: e.target.value as Engine })}
							>
								<option value="google">Google 翻译</option>
								<option value="fast">极速翻译（自动回退）</option>
								<option value="ai">AI 精翻</option>
							</select>
						</div>
						{field("base")}
						{field("key")}
						<ModelField config={config} change={(model) => setConfig({ ...config, model })} />
						<p>
							OCR 在 Windows 本机运行。支持 Google 翻译、极速翻译（自动回退）以及自定义 AI
							精翻接口。
						</p>
					</section>
					<section className="snip-card">
						<h2>更新与同步</h2>
						{field("token")}
					</section>
				</div>
				<footer className="snip-footer">
					{status && <p role="status">{status}</p>}
					<button type="button" onClick={close}>
						取消
					</button>
					<button
						className="snip-save"
						type="button"
						onClick={() => void send({ action: "configure", config }).catch(fail)}
					>
						保存设置
					</button>
				</footer>
			</main>
		</div>
	);
}
