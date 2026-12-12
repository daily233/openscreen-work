export const releaseRepo = "daily233/openscreen-work";
export const rollingRelease = "https://github.com/" + releaseRepo + "/releases/tag/win-x64-latest";
export const defaults = {
	shortcut: "F1",
	pinShortcut: "F3",
	base: "",
	key: "",
	model: "",
	mirror: "https://ghfast.top/",
	token: "",
};
export type Preferences = typeof defaults;
export const pinScale = (value: number) => Math.min(4, Math.max(0.25, value));
export function mirrored(prefix: string, url: string) {
	return prefix ? prefix.replace(/\/+$/, "") + "/" + url : url;
}
export async function translate(source: string, config: Preferences, request = fetch) {
	const text = source.trim();
	if (!text) throw Error("请输入文字");
	const chinese = /\p{Script=Han}/u.test(text);
	const from = chinese ? "zh-CN" : "en";
	const to = chinese ? "en" : "zh-CN";
	async function json(url: string, init?: RequestInit) {
		const response = await request(url, {
			...init,
			redirect: "error",
			signal: AbortSignal.timeout(15000),
		});
		if (!response.ok) throw Error(String(response.status));
		return response.json();
	}
	const providers = [];
	if (config.base && config.model)
		providers.push(async () => {
			const data = await json(config.base.replace(/\/+$/, "") + "/chat/completions", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(config.key ? { Authorization: "Bearer " + config.key } : {}),
				},
				body: JSON.stringify({
					model: config.model,
					messages: [
						{
							role: "system",
							content: "Translate the input into " + to + ". Return only the translation.",
						},
						{ role: "user", content: text },
					],
				}),
			});
			return data.choices[0].message.content;
		});
	providers.push(
		async () => {
			const data = await json(
				"https://translate.googleapis.com/translate_a/single?" +
					new URLSearchParams({ client: "gtx", sl: "auto", tl: to, dt: "t", q: text }),
			);
			return data[0].map((row: string[]) => row[0]).join("");
		},
		async () => {
			const data = await json(
				"https://api.mymemory.translated.net/get?" +
					new URLSearchParams({ langpair: from + "|" + to, q: text }),
			);
			if (Number(data.responseStatus) === 200) return data.responseData.translatedText;
		},
	);
	for (const provider of providers) {
		try {
			const result: unknown = await provider();
			if (typeof result === "string" && result.trim()) return result.trim();
		} catch {
			/* service unavailable */
		}
	}
	throw Error("翻译失败，请检查网络或 API 设置");
}
export type SnipMode = "pin" | "settings";
export interface SnipState {
	mode: SnipMode;
	image?: string;
	config?: Preferences;
}
export interface SnipCommand {
	image?: string;
	zoom?: number;
	enabled?: boolean;
	provider?: { base: string; key: string };
	rect?: import("electron").Rectangle;
	action:
		| "start"
		| "models"
		| "shadow"
		| "replace"
		| "resize"
		| "closeAll"
		| "settings"
		| "init"
		| "copy"
		| "save"
		| "pin"
		| "read"
		| "submit"
		| "configure"
		| "close"
		| "move"
		| "scale"
		| "opacity"
		| "reset";
	x?: number;
	y?: number;
	text?: string;
	config?: Preferences;
}
export type SnipApi = (command: SnipCommand) => Promise<{
	autoPin?: boolean;
	models?: string[];
	frames?: Array<import("electron").Rectangle & { url: string }>;
	done?: boolean;
	state?: SnipState;
	text?: string;
}>;

export async function discoverModels(
	base: string,
	key: string,
	request = fetch,
): Promise<string[]> {
	const url = new URL(base);
	if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !key)
		throw Error("请填写 HTTPS 地址和 API Key");
	url.pathname = url.pathname.replace(/\/+$/, "") + "/models";
	const response = await request(url.href, {
		method: "GET",
		headers: { Authorization: "Bearer " + key },
		redirect: "error",
		signal: AbortSignal.timeout(10000),
	});
	if (!response.ok) throw Error(String(response.status));
	const body = await response.json();
	if (!Array.isArray(body?.data)) return [];
	const models = new Set<string>();
	for (const item of body.data)
		if (typeof item?.id === "string" && item.id.trim()) models.add(item.id.trim());
	return [...models].sort();
}
