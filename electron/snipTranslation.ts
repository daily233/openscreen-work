import {
	type Engine,
	languages,
	type Preferences,
	providerEndpoint,
	providerError,
	providerRequest,
	target,
} from "./snipCore";

export function engineFor(config: Preferences): Engine {
	if (config.engine === "google" || config.engine === "fast") return config.engine;
	return config.base && config.model ? "ai" : "fast";
}

export function numbered(text: string, count: number) {
	const results = Array<string>(count).fill("");
	const markers = [...text.matchAll(/[[【［]\s*(\d+)\s*[\]】］]/g)];
	if (!markers.length && count === 1) return [text.trim()];
	markers.forEach((marker, i) => {
		const index = Number(marker[1]) - 1;
		if (index >= 0 && index < count)
			results[index] = text
				.slice((marker.index ?? 0) + marker[0].length, markers[i + 1]?.index)
				.trim();
	});
	return results;
}

async function parallel(
	lines: string[],
	limit: number,
	translate: (line: string) => Promise<string>,
) {
	const results = lines.slice();
	let next = 0;
	async function run() {
		while (next < lines.length) {
			const i = next++;
			if (lines[i].trim()) results[i] = await translate(lines[i]);
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, lines.length) }, run));
	return results;
}

async function fast(lines: string[], to: string, request: typeof fetch, engine: "google" | "fast") {
	if (to !== "zh-CN" && to !== "zh-TW") return fastGroup(lines, to, "auto", request, engine);
	const english: string[] = [];
	const whole: string[] = [];
	const runs = /[A-Za-z]+(?:['’-][A-Za-z]+)*(?: [A-Za-z]+(?:['’-][A-Za-z]+)*)*/g;
	const plans = lines.map((line) => {
		if (!/\p{Script=Han}/u.test(line) || !/[A-Za-z]{2,}/.test(line)) {
			const index = whole.push(line) - 1;
			return (_parts: string[], full: string[]) => full[index];
		}
		const chunks: (string | number)[] = [];
		let offset = 0;
		for (const match of line.matchAll(runs)) {
			const word = match[0];
			if (word.length === 1 && !/^[AaI]$/.test(word)) continue;
			const start = match.index ?? 0;
			chunks.push(line.slice(offset, start), english.push(word) - 1);
			offset = start + word.length;
		}
		chunks.push(line.slice(offset));
		return (parts: string[]) =>
			chunks.map((chunk) => (typeof chunk === "number" ? parts[chunk] : chunk)).join("");
	});
	const parts = await fastGroup(english, to, "en", request, engine);
	const full = await fastGroup(whole, to, "auto", request, engine);
	return plans.map((render) => render(parts, full));
}

function googleText(data: unknown, dictionary: boolean) {
	if (dictionary && typeof data === "string") return data;
	let parts: unknown;
	if (Array.isArray(data)) parts = dictionary ? data : data[0];
	else if (data && typeof data === "object" && "sentences" in data) parts = data.sentences;
	if (!Array.isArray(parts)) return "";
	return parts
		.map((part: unknown) => {
			if (Array.isArray(part)) return typeof part[0] === "string" ? part[0] : "";
			if (part && typeof part === "object" && "trans" in part) {
				return typeof part.trans === "string" ? part.trans : "";
			}
			return dictionary && typeof part === "string" ? part : "";
		})
		.join(dictionary ? "\n" : "");
}

async function fastGroup(
	lines: string[],
	to: string,
	source: "auto" | "en",
	request: typeof fetch,
	engine: "google" | "fast",
) {
	if (!lines.some((line) => line.trim())) return lines;
	const primary = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${source}&dt=t&tl=${to}`;
	const dictionary = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${source}&tl=${to}`;
	const alternate = `https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=${source}&dt=t&tl=${to}`;
	const rateLimit = Error("Google 翻译请求过于频繁 (429)");
	async function google(input: string): Promise<string> {
		for (const url of [primary, dictionary, alternate]) {
			try {
				const response = await request(url, {
					method: "POST",
					signal: AbortSignal.timeout(6000),
					body: new URLSearchParams({ q: input }),
				});
				if (response.status === 429) continue;
				if (!response.ok) throw Error("Google HTTP " + response.status);
				const text = googleText(await response.json(), url === dictionary);
				if (!text.trim()) throw Error("Google returned empty text");
				return text;
			} catch (error) {
				// Only a primary 429 starts retries. A broken dictionary response can still use single.
				if (url !== dictionary) throw error;
			}
		}
		throw rateLimit;
	}
	let limited = false;
	const errors: string[] = [];
	try {
		const text = await google(lines.join("\n"));
		const results = text.split(/\r?\n/).map((line) => line.trim());
		if (
			results.length === lines.length &&
			results.every((line, i) => Boolean(line) === Boolean(lines[i].trim()))
		) {
			return results;
		}
		return await parallel(lines, 6, async (line) => (await google(line)).trim());
	} catch (error) {
		limited = error === rateLimit;
		if (!limited && engine === "google") throw Error(`Google 翻译失败：${String(error)}`);
		errors.push(String(error));
	}
	try {
		const signal = AbortSignal.timeout(15000);
		const langpair = to === "en" ? "zh-CN|en" : "en|" + to;
		return await parallel(lines, 4, async (q) => {
			const url = "https://api.mymemory.translated.net/get?" + new URLSearchParams({ q, langpair });
			const response = await request(url, { signal });
			if (!response.ok) throw Error("MyMemory HTTP " + response.status);
			const data = await response.json();
			const text = data.responseData?.translatedText;
			if (
				(data.responseStatus && Number(data.responseStatus) !== 200) ||
				typeof text !== "string" ||
				!text.trim()
			) {
				throw Error("MyMemory " + (data.responseDetails || "missing translation"));
			}
			return text;
		});
	} catch (error) {
		if (limited) throw Error(rateLimit.message + "，且备用引擎不可用，请切换 AI 精翻");
		throw Error([...errors, String(error)].join(" / "));
	}
}

export async function readStream(response: Response, update: (text: string) => void) {
	if (!response.ok) throw await providerError(response);
	const reader = response.body?.getReader();
	if (!reader) throw Error("无响应");
	const decoder = new TextDecoder();
	let plain = "";
	let buffer = "",
		text = "";
	try {
		while (true) {
			const { done, value } = await reader.read();
			buffer += decoder.decode(value, { stream: !done });
			const rows = buffer.split("\n");
			buffer = done ? "" : (rows.pop() ?? "");
			for (const row of rows) {
				if (!row.startsWith("data:")) {
					if (plain || row.trimStart().startsWith("{")) plain += row + "\n";
					continue;
				}
				const payload = row.slice(5).trim();
				if (payload === "[DONE]") return text;
				if (!payload) continue;
				let data;
				try {
					data = JSON.parse(payload);
				} catch {
					continue;
				}
				if (data?.error) throw Error(data.error.message || String(data.error));
				if (!data) continue;
				const delta = data.choices?.[0]?.delta?.content;
				if (delta) {
					text += delta;
					update(text);
				}
			}
			if (done) {
				if (text || !plain) return text;
				const data = JSON.parse(plain);
				if (data.error) throw Error(data.error.message || String(data.error));
				return String(data.choices?.[0]?.message?.content ?? "");
			}
		}
	} finally {
		await reader.cancel();
	}
}

export async function translateBatch(
	lines: string[],
	config: Preferences,
	update: (lines: string[]) => void,
	request = fetch,
) {
	const to = target(config.targetLang);
	const engine = engineFor(config);
	if (engine !== "ai") return fast(lines, to, request, engine);
	const input = lines
		.map((line, i) => "[" + (i + 1) + "] " + line.replace(/[\r\n]+/g, " "))
		.join("\n");
	const signal = AbortSignal.timeout(60000);
	const response = await providerRequest(
		request,
		providerEndpoint(config.base, "/chat/completions"),
		config.key,
		{
			method: "POST",
			signal,
			body: JSON.stringify({
				model: config.model,
				stream: true,
				messages: [
					{
						role: "system",
						content:
							"Translate every numbered line into " +
							languages[to] +
							" regardless of the source language. " +
							"For mixed-language lines, translate ALL foreign words and phrases naturally " +
							"into the target language while keeping existing target-language text intact. " +
							"Output one line per input, preserving each [number] prefix exactly. No commentary.",
					},
					{ role: "user", content: input },
				],
			}),
		},
	);
	const text = await readStream(response, (partial) => update(numbered(partial, lines.length)));
	if (!text?.trim()) throw Error("翻译失败");
	const results = numbered(text, lines.length);
	return results.every(Boolean) ? results : [text.trim()];
}
