import { Eye, EyeOff, Keyboard, Languages, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	defaults,
	type Engine,
	type Preferences,
	type SnipCommand,
	type SnipState,
} from "../electron/snipCore";
import { GlassSelect } from "./components/launch/GlassSelect";
import { useHudTheme } from "./lib/hudTheme";
import "./snip.css";
import { PinWindow } from "./components/launch/PinWindow";
import {
	formatPinGesture,
	gestureFromKeyEvent,
	gestureFromMouseEvent,
	normalizePinGesture,
} from "./components/launch/pinGestures";
import { ModelField } from "./ModelField";

const send = (command: SnipCommand) => window.electronAPI.snip(command);
const fields = {
	shortcut: ["截屏快捷键", "F1 或 Alt+Shift+A"],
	pinShortcut: ["贴图快捷键", "F3"],
	pinGroupShortcut: ["切换贴图组", "Ctrl+F3"],
	pinToggleShortcut: ["显示/隐藏贴图", "Shift+F3"],
	guideShortcut: ["截屏辅助线（按住）", "G"],
	eyedropperShortcut: ["截屏吸色（按住）", "C"],
	base: ["Base URL", "https://api.openai.com/v1"],
	key: ["API Key", "可选"],
	token: ["GitHub Token", "私有仓库只读 Token（直连）"],
} as const;

const gestures = [
	["pinOpacityGesture", "调整透明度"],
	["pinCloseGesture", "关闭贴图"],
	["pinResetGesture", "重置贴图"],
] as const;

function GestureField({
	id,
	label,
	value,
	change,
}: {
	id: (typeof gestures)[number][0];
	label: string;
	value: string;
	change: (gesture: string) => void;
}) {
	const opacity = id === "pinOpacityGesture";
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const element = input.current;
		if (!opacity || !element) return;
		// React's passive wheel listener cannot prevent scrolling during recording.
		function recordWheel(event: WheelEvent) {
			const gesture = gestureFromMouseEvent("wheel", event);
			if (!gesture) return;
			event.preventDefault();
			change(gesture);
		}
		element.addEventListener("wheel", recordWheel, { passive: false });
		return () => element.removeEventListener("wheel", recordWheel);
	}, [opacity, change]);
	return (
		<div className="snip-field">
			<label htmlFor={id}>{label}</label>
			<div className="snip-value">
				<input
					id={id}
					ref={input}
					type="text"
					value={formatPinGesture(value)}
					onChange={(e) => change(normalizePinGesture(e.target.value))}
					onKeyDown={(e) => {
						if (e.key === "Tab") return;
						if (e.key === "Escape") {
							e.stopPropagation();
							e.currentTarget.blur();
							return;
						}
						e.preventDefault();
						const gesture = gestureFromKeyEvent(e);
						if (gesture === "backspace" || gesture === "delete") change("none");
						else if (gesture) change(gesture);
					}}
					onMouseDown={(e) => {
						if (opacity || e.button !== 1) return;
						e.preventDefault();
						const gesture = gestureFromMouseEvent("middle", e);
						if (gesture) change(gesture);
					}}
					onDoubleClick={(e) => {
						if (opacity || e.button !== 0) return;
						const gesture = gestureFromMouseEvent("dblclick", e);
						if (gesture) change(gesture);
					}}
				/>
				<button type="button" className="snip-disable" onClick={() => change("none")}>
					禁用
				</button>
			</div>
		</div>
	);
}

export function SnipWindow() {
	const [tab, setTab] = useState<"shortcuts" | "translate">("shortcuts");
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
		return <PinWindow image={state.image ?? ""} text={state.pinText} config={state.config} />;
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
						value={config[key] ?? ""}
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
					<span className="snip-title">设置</span>
					<div className="snip-tabs" role="tablist" aria-label="设置">
						<button
							type="button"
							role="tab"
							aria-selected={tab === "shortcuts"}
							onClick={() => setTab("shortcuts")}
						>
							<Keyboard size={13} /> 快捷键
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={tab === "translate"}
							onClick={() => setTab("translate")}
						>
							<Languages size={13} /> 翻译设置
						</button>
					</div>
					<button type="button" aria-label="关闭" title="关闭" onClick={close}>
						<X size={16} />
					</button>
				</header>
				<div className="snip-body" role="tabpanel" key={tab}>
					{tab === "shortcuts" ? (
						<>
							<section className="snip-card">
								<h2>全局与截屏快捷键</h2>
								{field("shortcut")}
								{field("pinShortcut")}
								{field("pinGroupShortcut")}
								{field("pinToggleShortcut")}
								{field("guideShortcut")}
								{field("eyedropperShortcut")}
							</section>
							<section className="snip-card">
								<h2>贴图快捷操作（自由组合键鼠）</h2>
								{gestures.map(([id, label]) => (
									<GestureField
										key={id}
										id={id}
										label={label}
										value={config[id] ?? defaults[id]}
										change={(gesture) => setConfig({ ...config, [id]: gesture })}
									/>
								))}
								<p>
									按住组合键滚动滚轮设置透明度。关闭和重置可录入按键、双击左键或单击中键。操作相同时优先重置。
								</p>
							</section>
						</>
					) : (
						<>
							<section className="snip-card">
								<h2>翻译与 AI 接口</h2>
								<div className="snip-field">
									<label htmlFor="engine">翻译引擎</label>
									<GlassSelect
										id="engine"
										ariaLabel="翻译引擎"
										value={config.engine ?? (config.base && config.model ? "ai" : "fast")}
										options={[
											{ value: "google", label: "Google 翻译" },
											{ value: "fast", label: "极速翻译（自动回退）" },
											{ value: "ai", label: "AI 精翻" },
										]}
										onChange={(v) => setConfig({ ...config, engine: v as Engine })}
									/>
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
						</>
					)}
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
