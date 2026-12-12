import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { Preferences } from "../electron/snipCore";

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
		if (!base || !key) return;
		let active = true;
		const timer = setTimeout(
			async () => {
				setMessage("获取模型中…");
				try {
					const response = await window.electronAPI.snip({
						action: "models",
						provider: { base, key },
					});
					if (!active) return;
					const list = response.models ?? [];
					setModels(list);
					setMessage(list.length ? "" : "未找到模型，可手动输入");
				} catch {
					if (active) setMessage("无法获取模型，可手动输入");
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
