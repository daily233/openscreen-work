export const releaseRepo = "daily233/openscreen-work";
export const rollingRelease = "https://github.com/" + releaseRepo + "/releases/latest";
export type PinOpacityGesture = "ctrl+wheel" | "alt+wheel" | "shift+wheel" | "none";
export type PinMouseKeyGesture =
	| "dblclick"
	| "middle"
	| "ctrl+dblclick"
	| "shift+dblclick"
	| "ctrl+w"
	| "ctrl+0"
	| "none";
export const defaults = {
	shortcut: "F1",
	pinShortcut: "F3",
	pinOpacityGesture: "ctrl+wheel" as PinOpacityGesture,
	pinCloseGesture: "dblclick" as PinMouseKeyGesture,
	pinResetGesture: "middle" as PinMouseKeyGesture,
	pinGroupShortcut: "Ctrl+F3",
	pinToggleShortcut: "Shift+F3",
	guideShortcut: "G",
	eyedropperShortcut: "C",
	base: "",
	key: "",
	model: "",
	token: "",
};
export type Engine = "google" | "fast" | "ai";
export const languages = {
	"zh-CN": "Simplified Chinese",
	en: "English",
	ja: "Japanese",
	ko: "Korean",
	"zh-TW": "Traditional Chinese",
};
export type TargetLang = keyof typeof languages;
export function target(value?: TargetLang): TargetLang {
	return value && Object.keys(languages).includes(value) ? value : "zh-CN";
}
export type Preferences = Omit<
	typeof defaults,
	| "pinOpacityGesture"
	| "pinCloseGesture"
	| "pinResetGesture"
	| "pinGroupShortcut"
	| "pinToggleShortcut"
	| "guideShortcut"
	| "eyedropperShortcut"
> &
	Partial<typeof defaults> & { engine?: Engine; targetLang?: TargetLang };
export type Progress = { id: string; results: string[]; engine: Engine };
export const pinScale = (value: number) => Math.min(4, Math.max(0.25, value));
export const releaseMirrors = ["https://ghfast.top/", "https://gh-proxy.com/", ""];

export function mirrored(prefix: string, url: string) {
	return prefix ? prefix.replace(/\/+$/, "") + "/" + url : url;
}
export async function translate(source: string, config: Preferences, request = fetch) {
	const text = source.trim();
	if (!text) throw Error("请输入文字");
	const to = target(config.targetLang);
	const from = to === "en" ? "zh-CN" : "en";
	async function json(url: string, init?: RequestInit, fallback?: string) {
		const options = {
			...init,
			redirect: "error",
			signal: AbortSignal.timeout(15000),
		} satisfies RequestInit;
		const send = (target: string) =>
			fallback
				? providerRequest(request, new URL(target), config.key, options)
				: request(target, options);
		let response = await send(url);
		if (response.status === 404 && fallback && fallback !== url) {
			response = await send(fallback);
		}
		if (!response.ok) throw await providerError(response);
		return response.json();
	}
	const providers = [];
	if (config.base && config.model)
		providers.push(async () => {
			const endpoint = "/chat/completions";
			const data = await json(
				providerEndpoint(config.base, endpoint).href,
				{
					method: "POST",
					body: JSON.stringify({
						model: config.model,
						messages: [
							{
								role: "system",
								content:
									"Translate the input into " + languages[to] + ". Return only the translation.",
							},
							{ role: "user", content: text },
						],
					}),
				},
				providerEndpoint(config.base, endpoint, "").href,
			);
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
export const annotationFonts = {
	system: 'system-ui, "Microsoft YaHei", sans-serif',
	yahei: '"Microsoft YaHei", sans-serif',
	simhei: "SimHei, sans-serif",
	simsun: "SimSun, serif",
	kaiti: "KaiTi, serif",
	fangsong: "FangSong, serif",
	dengxian: "DengXian, sans-serif",
	youyuan: "YouYuan, sans-serif",
	lisu: "LiSu, serif",
	georgia: "Georgia, serif",
	impact: "Impact, sans-serif",
	comic: '"Comic Sans MS", cursive',
	mono: 'Consolas, "Cascadia Mono", monospace',
	arial: "Arial, sans-serif",
	segoe: '"Segoe UI", sans-serif',
	times: '"Times New Roman", serif',
};

export type AnnotationFont = keyof typeof annotationFonts;
export type SnipTool = import("../src/components/launch/snipDrawing").Tool;
export type PinAction =
	| "copy"
	| "save"
	| "pin"
	| "translate"
	| "ocr"
	| "done"
	| "close"
	| "crop"
	| "flipX"
	| "flipY"
	| "rotate"
	| "toolbar";

export interface PinToolbarState {
	visible: boolean;
	tool: SnipTool | null;
	color: string;
	width: number;
	fontSize: number;
	font: AnnotationFont;
	bold: boolean;
	italic: boolean;
	canUndo: boolean;
	canRedo: boolean;
	crop: boolean;
	translation: boolean;
	translationReady?: boolean;
	translationOptions?: { engine: Engine; language: TargetLang };
	comparison: boolean;
}

export type PinControl =
	| { action: "engine"; value: Engine }
	| { action: "language"; value: TargetLang }
	| { action: "run"; value: PinAction }
	| { action: "select"; value: SnipTool | null }
	| { action: "color"; value: string }
	| { action: "width" | "fontSize"; value: number }
	| { action: "font"; value: AnnotationFont }
	| { action: "bold" | "italic"; value: boolean }
	| { action: "copyText" | "back" | "toggle" | "undo" | "redo" };

export type SnipMode = "pin" | "settings" | "pin-toolbar";
export interface SnipState {
	mode: SnipMode;
	image?: string;
	pinText?: string;
	config?: Preferences;
}
export type SnipInkState = {
	history: import("../src/components/launch/snipDrawing").Mark[][];
	index: number;
	tool: SnipTool | null;
	color: string;
	width: number;
	fontSize: number;
	font: AnnotationFont;
	bold: boolean;
	italic: boolean;
};
export type SnipOverlayEvent =
	| {
			type: "begin";
			generation: number;
			autoPin: boolean;
			bounds: import("electron").Rectangle;
			nativeBackdrop?: boolean;
			displays?: import("electron").Rectangle[];
			guideShortcut?: string;
			eyedropperShortcut?: string;
			pointer?: { x: number; y: number };
	  }
	| { type: "clear" }
	| {
			type: "selection";
			rect: import("electron").Rectangle | null;
			settled: boolean;
			toolbar: boolean;
	  };

export interface SnipCommand {
	engine?: Engine;
	targetLang?: TargetLang;
	batch?: string[];
	requestId?: string;
	image?: string;
	ink?: SnipInkState;
	mark?: import("../src/components/launch/snipDrawing").Mark | null;
	edge?: string;
	generation?: number;
	zoom?: number;
	enabled?: boolean;
	toolbarState?: PinToolbarState;
	control?: PinControl;
	reader?: { selected: string; source: string; translated: string };
	provider?: { base: string; key: string };
	rect?: import("electron").Rectangle;
	action:
		| "start"
		| "overlay-online"
		| "pixel-sample"
		| "overlay-painted"
		| "selection-start"
		| "selection-release"
		| "selection-gesture"
		| "selection-move"
		| "selection-end"
		| "selection-source"
		| "ink"
		| "ink-preview"
		| "window-at"
		| "pin-menu"
		| "pin-ready"
		| "pin-toolbar-state"
		| "pin-control"
		| "pin-toolbar-height"
		| "text-menu"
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
	toolbarHeight?: number;
	text?: string;
	config?: Preferences;
}
// Coordinates are fractions of the exact bitmap sent to the OCR engine.
export interface OcrLine {
	text: string;
	box?: { x: number; y: number; width: number; height: number };
}

export type SnipApi = (command: SnipCommand) => Promise<{
	results?: string[];
	engine?: Engine;
	targetLang?: TargetLang;
	selectAll?: boolean;
	models?: string[];
	patch?: import("./snipComposite").PixelPatch;
	frame?: { width: number; height: number; bitmap: Uint8Array };
	windowBounds?: import("electron").Rectangle | null;
	done?: boolean;
	state?: SnipState;
	toolbarState?: PinToolbarState;
	text?: string;
	lines?: OcrLine[];
}>;

export function providerEndpoint(base: string, endpoint: string, defaultPath = "/v1") {
	const url = new URL(base.trim());
	if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
		throw Error("请填写 HTTPS 地址");
	}
	const path = url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
	url.pathname = (path || defaultPath) + endpoint;
	return url;
}

export function cleanApiKey(key: string) {
	return key
		.trim()
		.replace(/^Bearer\s+/i, "")
		.trim();
}

const gemini = "generativelanguage.googleapis.com";

function nativeAuth(host: string, key: string): Record<string, string> | undefined {
	if (host === gemini) return { "x-goog-api-key": key };
	if (host === "api.anthropic.com") return { "x-api-key": key, "anthropic-version": "2023-06-01" };
	if (host.endsWith(".openai.azure.com")) return { "api-key": key };
}

export async function providerRequest(
	request: typeof fetch,
	url: URL,
	key: string,
	init: RequestInit,
) {
	const cleanKey = cleanApiKey(key);
	const headers: Record<string, string> =
		init.method === "POST" ? { "Content-Type": "application/json" } : {};
	async function send(target: URL, auth: Record<string, string>) {
		for (let count = 0; count <= 5; count++) {
			const response = await request(target.href, {
				...init,
				headers: { ...headers, ...auth },
				redirect: "manual",
			});
			const location = response.headers.get("location");
			if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return response;
			const next = new URL(location, target);
			if (next.origin !== url.origin || next.username || next.password)
				throw Error("已阻止跨域重定向，请检查 Base URL");
			target = next;
		}
		throw Error("重定向次数过多，请检查 Base URL");
	}
	const response = await send(url, cleanKey ? { Authorization: "Bearer " + cleanKey } : {});
	const auth = nativeAuth(url.hostname, cleanKey);
	if (cleanKey && auth && [401, 403].includes(response.status)) return send(url, auth);
	return response;
}

export async function providerError(response: Response) {
	const text = (await response.text()).trim();
	let message = text;
	try {
		const detail = JSON.parse(text)?.error?.message;
		if (typeof detail === "string") message = detail;
	} catch {
		// Relays also return plain-text errors such as "503 busy".
	}
	return Error("HTTP " + response.status + (message ? " " + message.slice(0, 500) : ""));
}

export async function discoverModels(
	base: string,
	key: string,
	request = fetch,
): Promise<string[]> {
	if (!cleanApiKey(key)) throw Error("请输入 API Key");
	const url = providerEndpoint(base, "/models");
	const options = { method: "GET", signal: AbortSignal.timeout(10000) };
	let response = await providerRequest(request, url, key, options);
	if (
		url.hostname === gemini &&
		[401, 403, 404].includes(response.status) &&
		url.pathname !== "/v1beta/models"
	) {
		response = await providerRequest(request, new URL("/v1beta/models", url), key, options);
	} else if (response.status === 404) {
		const unversioned = providerEndpoint(base, "/models", "");
		if (unversioned.href !== url.href)
			response = await providerRequest(request, unversioned, key, options);
	}
	if (!response.ok) throw await providerError(response);
	const body = await response.json();
	const entries = Array.isArray(body?.data) ? body.data : body?.models;
	if (!Array.isArray(entries)) throw Error("API 未返回有效的模型列表");
	const models = new Set<string>();
	for (const item of entries) {
		const id = typeof item === "string" ? item : (item?.id ?? item?.name);
		if (typeof id === "string" && id.trim()) models.add(id.trim());
	}
	return [...models].sort();
}
