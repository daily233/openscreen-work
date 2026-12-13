import { Eye, EyeOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Preferences, SnipCommand, SnipState } from "../electron/snipCore";
import "./snip.css";
import { PinWindow } from "./components/launch/PinWindow";
import { ModelField } from "./ModelField";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
const fields: [keyof Preferences, string, string][] = [
	["shortcut", "截屏快捷键", "F1 或 Alt+Shift+A"],
	["pinShortcut", "贴图快捷键", "F3"],
	["base", "Base URL", "https://api.openai.com/v1"],
	["key", "API Key", "可选"],
	["model", "Model", "gpt-4o-mini"],
	["token", "GitHub Token", "私有仓库只读 Token（直连）"],
];
export function SnipWindow() {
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
	if (state?.mode === "pin" && state.image) return <PinWindow image={state.image} />;
	if (!config) return status ? <p role="alert">{status}</p> : null;
	return (
		<main className="snip">
			<header>
				截屏设置
				<button type="button" onClick={() => void send({ action: "close" })}>
					关闭
				</button>
			</header>

			{fields.map(([key, label, placeholder]) =>
				key === "model" ? (
					<ModelField
						key={key}
						config={config}
						change={(model) => setConfig({ ...config, model })}
					/>
				) : (
					<div key={key} className="snip-field">
						<label htmlFor={key}>{label}</label>
						<div className="snip-value">
							<input
								id={key}
								type={(key === "key" || key === "token") && !visible[key] ? "password" : "text"}
								value={config[key]}
								placeholder={placeholder}
								onChange={(e) =>
									setConfig({
										...config,
										[key]: key === "key" ? e.target.value : e.target.value.trim(),
									})
								}
							/>
							{(key === "key" || key === "token") && (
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
				),
			)}
			<p>
				OCR 在 Windows 本机运行。极速翻译优先使用微软，失败时依次尝试 Google 和 MyMemory。AI
				精翻使用自定义接口。
				<select
					aria-label="翻译引擎"
					value={config.engine ?? (config.base && config.model ? "ai" : "fast")}
					onChange={(e) =>
						setConfig({ ...config, engine: e.target.value === "ai" ? "ai" : "fast" })
					}
				>
					<option value="fast">极速翻译</option>
					<option value="ai">AI 精翻</option>
				</select>
			</p>
			<button type="button" onClick={() => void send({ action: "configure", config }).catch(fail)}>
				保存设置
			</button>
			{status && <p role="status">{status}</p>}
		</main>
	);
}
