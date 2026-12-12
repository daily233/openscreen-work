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
	["mirror", "国内镜像前缀", "留空直连 GitHub"],
	["token", "GitHub Token", "私有仓库只读 Token（直连）"],
];
export function SnipWindow() {
	const [state, setState] = useState<SnipState>();
	const [config, setConfig] = useState<Preferences>();
	const [status, setStatus] = useState("");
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
				截屏与更新设置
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
					<label key={key}>
						{label}
						<input
							type={key === "key" || key === "token" ? "password" : "text"}
							value={config[key]}
							placeholder={placeholder}
							onChange={(e) => setConfig({ ...config, [key]: e.target.value.trim() })}
						/>
					</label>
				),
			)}
			<p>
				OCR 在 Windows 本机运行。翻译会将文字依次发送给已配置的
				API、Google、MyMemory，成功后停止。镜像留空即可直连。
			</p>
			<button type="button" onClick={() => void send({ action: "configure", config }).catch(fail)}>
				保存设置
			</button>
			{status && <p role="status">{status}</p>}
		</main>
	);
}
