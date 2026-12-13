import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { cleanApiKey, type Preferences } from "../electron/snipCore";

export function ModelField({
	config,
	change,
}: {
	config: Preferences;
	change: (value: string) => void;
}) {
	const { base, key, model } = config;
	const [models, setModels] = useState<string[]>([]);
	const [message, setMessage] = useState("");
	const [refresh, setRefresh] = useState(0);
	useEffect(() => {
		setModels([]);
		setMessage("");
		if (!base.trim() || !cleanApiKey(key)) return;
		let active = true;
		const timer = setTimeout(
			async () => {
				setMessage("获取模型中…");
				try {
					const response = await window.electronAPI.snip({
						action: "models",
						provider: { base, key: cleanApiKey(key) },
					});
					if (!active) return;
					const list = response.models ?? [];
					setModels(list);
					setMessage(list.length ? "" : "未找到模型，可手动输入");
				} catch (error) {
					if (active) {
						const reason = String(error);
						const http = reason.match(/HTTP \d{3}.*|已阻止跨域重定向.*|重定向次数过多.*/)?.[0];
						setMessage(`无法获取模型（${http ?? "请检查 Base URL、API Key 和网络"}），可手动输入`);
					}
				}
			},
			refresh ? 450 : 650,
		);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [base, key, refresh]);
	return (
		<div>
			<div className="flex items-center gap-2">
				<label htmlFor="model" className="mr-auto">
					Model
				</label>
				<input
					id="model"
					placeholder="gpt-4o-mini"
					value={model}
					onChange={(e) => change(e.target.value)}
				/>
				{models.length > 0 && (
					<select
						aria-label="可用模型"
						title="选择模型"
						className="w-8 rounded-md border border-slate-600 bg-slate-800 py-2"
						value={models.includes(model) ? model : ""}
						onChange={(e) => change(e.target.value)}
					>
						<option disabled value="">
							选择模型
						</option>
						{models.map((id) => (
							<option key={id} value={id}>
								{id}
							</option>
						))}
					</select>
				)}
				<button
					type="button"
					title="刷新模型"
					aria-label="刷新模型"
					disabled={!base || !key}
					onClick={() => setRefresh((n) => n + 1)}
				>
					<RefreshCw size={16} />
				</button>
			</div>
			{message && <p role="status">{message}</p>}
		</div>
	);
}
