import "./UpdateProgressWindow.css";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UpdateProgressState } from "../../../electron/background-update";
import openscreenMark from "../../assets/openscreen-mark.png";
import openscreenMarkClassic from "../../assets/openscreen-mark-classic.png";
import { useI18n } from "../../contexts/I18nContext";

function bytes(value: number) {
	if (value < 1024) return `${value} B`;
	if (value < 1048576) return `${(value / 1024).toFixed(1)} KB`;
	return `${(value / 1048576).toFixed(1)} MB`;
}

export function UpdateProgressWindow() {
	const { locale } = useI18n();
	const [iconStyle, setIconStyle] = useState<"glass" | "classic">("glass");
	const mark = iconStyle === "classic" ? openscreenMarkClassic : openscreenMark;
	useEffect(() => {
		const api = window.electronAPI;
		let pending = true;
		const unsubscribe = api?.onAppIconStyleChanged?.((style) => {
			pending = false;
			setIconStyle(style);
		});
		void api
			?.getAppIconStyle?.()
			.then((style) => {
				if (pending) setIconStyle(style);
			})
			.catch((error) => console.warn("[app-icon] Could not load preference", error));
		return () => {
			pending = false;
			unsubscribe?.();
		};
	}, []);
	const [state, setState] = useState<UpdateProgressState | null>(null);
	useEffect(() => {
		const api = window.electronAPI;
		let pending = true;
		const unsubscribe = api.onUpdateProgressState((value) => {
			pending = false;
			setState(value);
		});
		void api.getUpdateProgressState().then((value) => {
			if (pending) setState(value);
		});
		return () => {
			pending = false;
			unsubscribe();
		};
	}, []);
	const logsRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const box = logsRef.current;
		if (state?.logs?.length && box) box.scrollTop = box.scrollHeight;
	}, [state?.logs]);
	if (!state) return null;

	const t = (cn: string, ja: string, en: string) =>
		locale === "zh-CN" ? cn : locale === "ja-JP" ? ja : en;
	const { phase, percent, bytesPerSecond, transferred, total } = state;
	const hot = state.mode === "hot";
	const failed = phase === "error";
	const title = t("正在更新 OpenScreen", "OpenScreen を更新中", "Updating OpenScreen");
	const close = t("关闭", "閉じる", "Close");
	const dismiss = () => void window.electronAPI.closeUpdateProgressWindow();
	const status = {
		checking: t("正在检查更新包…", "更新パッケージを確認中…", "Checking update package…"),
		downloading: hot
			? t("正在下载热更新包…", "差分更新をダウンロード中…", "Downloading hot update…")
			: t("正在下载完整安装包…", "インストーラーをダウンロード中…", "Downloading installer…"),
		verifying: t(
			"正在校验文件完整性…",
			"パッケージの整合性を確認中…",
			"Verifying package integrity…",
		),
		installing: hot
			? t("正在替换核心包并重启…", "更新して再起動中…", "Updating and restarting…")
			: t("正在启动安装程序…", "インストーラーを起動中…", "Starting installer…"),
		error: state.error || t("更新失败", "更新に失敗しました", "Update failed"),
	};
	const hint = hot
		? t("仅更新应用代码，预计 2 秒", "アプリのコードのみ・約2秒", "App code only · ~2s")
		: t("包含底层组件变更", "ランタイムの変更を含みます", "Includes runtime components");
	const label = state.message || status[phase];

	return (
		<main className="update-progress" data-indeterminate={percent < 0}>
			<section>
				<img className="up-watermark" src={mark} alt="" />
				<header>
					<img src={mark} alt="" width={30} height={30} />
					<div>
						<strong>{title}</strong>
						<small>
							v{state.currentVersion} → v{state.targetVersion}
						</small>
					</div>
					<span className={hot ? "up-hot" : ""}>
						{hot ? t("极速热更", "差分更新", "Hot") : t("完整更新", "完全更新", "Full")}
					</span>
					{phase !== "installing" && (
						<button type="button" aria-label={close} onClick={dismiss}>
							<X size={14} />
						</button>
					)}
				</header>
				<div role="status">
					<span title={label}>{label}</span>
					{!failed && <b>{percent < 0 ? "…" : `${Math.round(percent)}%`}</b>}
				</div>
				{failed ? (
					<footer>
						<button type="button" onClick={dismiss}>
							{close}
						</button>
						<button
							type="button"
							className="up-hot"
							onClick={() => void window.electronAPI.retryUpdateFromProgress()}
						>
							{t("重试", "再試行", "Retry")}
						</button>
					</footer>
				) : (
					<>
						<div className="up-track">
							<div
								className="up-bar"
								style={
									percent < 0 ? undefined : { width: `${Math.max(2, Math.min(100, percent))}%` }
								}
							/>
						</div>
						<footer>
							<span>{total ? `${bytes(transferred)} / ${bytes(total)}` : "—"}</span>
							{phase === "downloading" && bytesPerSecond ? `${bytes(bytesPerSecond)}/s` : hint}
						</footer>
					</>
				)}
				<div className="up-logs" ref={logsRef} role="log">
					{state.logs?.length
						? state.logs.map((line, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: retries can repeat a timestamped line
								<div key={index}>{line}</div>
							))
						: label}
				</div>
			</section>
		</main>
	);
}
