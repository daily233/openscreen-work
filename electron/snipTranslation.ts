import { type Preferences, providerEndpoint } from "./snipCore";

export function engineFor(config: Preferences) {
	return config.base && config.model && config.engine !== "fast" ? "ai" : "fast";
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

const tokens = new WeakMap<typeof fetch, { value: string; expires: number }>();

async function edge(lines: string[], to: string, request: typeof fetch) {
	const target = to === "en" ? "en" : "zh-Hans";
	const url =
		"https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=" +
		target +
		"&api-version=3.0";
	const signal = AbortSignal.timeout(8000);
	for (let attempt = 0; attempt < 2; attempt++) {
		let token = tokens.get(request);
		if (!token || token.expires <= Date.now()) {
			const auth = await request("https://edge.microsoft.com/translate/auth", { signal });
			if (!auth.ok) throw Error("Edge auth HTTP " + auth.status);
			const value = (await auth.text()).trim();
			if (!value) throw Error("Edge auth returned an empty token");
			token = { value, expires: Date.now() + 480000 };
			tokens.set(request, token);
		}
		const response = await request(url, {
			method: "POST",
			signal,
			headers: { Authorization: "Bearer " + token.value, "Content-Type": "application/json" },
			body: JSON.stringify(lines.map((Text) => ({ Text }))),
		});
		if (response.status === 401) {
			if (tokens.get(request) === token) tokens.delete(request);
			continue;
		}
		if (!response.ok) throw Error("Edge HTTP " + response.status);
		const data = await response.json();
		if (!Array.isArray(data) || data.length !== lines.length) throw Error("Edge line count");
		return lines.map((_, i) => {
			const text = data[i]?.translations?.[0]?.text;
			if (typeof text !== "string" || !text.trim()) throw Error("Edge missing translation");
			return text;
		});
	}
	throw Error("Edge HTTP 401");
}

async function fast(lines: string[], input: string, to: string, request: typeof fetch) {
	const errors: string[] = [];
	try {
		return await edge(lines, to, request);
	} catch (error) {
		errors.push(String(error));
	}
	try {
		const response = await request(
			"https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=" + to,
			{
				method: "POST",
				signal: AbortSignal.timeout(6000),
				body: new URLSearchParams({ q: input }),
			},
		);
		if (!response.ok) throw Error("Google HTTP " + response.status);
		const text = (await response.json())[0].map((part: string[]) => part[0]).join("");
		const results = numbered(text, lines.length);
		if (results.every(Boolean)) return results;
		throw Error("Google missing translation");
	} catch (error) {
		errors.push(String(error));
	}
	try {
		const signal = AbortSignal.timeout(15000);
		const langpair = to === "en" ? "zh-CN|en" : "en|zh-CN";
		const results: string[] = [];
		for (const q of lines) {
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
			results.push(text);
		}
		return results;
	} catch (error) {
		throw Error([...errors, String(error)].join(" / "));
	}
}

export async function readStream(response: Response, update: (text: string) => void) {
	if (!response.ok) {
		const body = await response.text();
		throw Error("AI HTTP " + response.status + " " + body.slice(0, 500));
	}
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
	const input = lines
		.map((line, i) => "[" + (i + 1) + "] " + line.replace(/[\r\n]+/g, " "))
		.join("\n");
	const to = /\p{Script=Han}/u.test(input) ? "en" : "zh-CN";
	if (engineFor(config) === "fast") return fast(lines, input, to, request);
	const signal = AbortSignal.timeout(60000);
	const response = await request(providerEndpoint(config.base, "/chat/completions").href, {
		method: "POST",
		signal,
		headers: {
			"Content-Type": "application/json",
			...(config.key ? { Authorization: "Bearer " + config.key } : {}),
		},
		body: JSON.stringify({
			model: config.model,
			stream: true,
			messages: [
				{
					role: "system",
					content:
						"Translate every numbered line into " +
						to +
						". Output one line per input, preserving each [number] prefix exactly. No commentary.",
				},
				{ role: "user", content: input },
			],
		}),
	});
	const text = await readStream(response, (partial) => update(numbered(partial, lines.length)));
	if (!text?.trim()) throw Error("翻译失败");
	const results = numbered(text, lines.length);
	return results.every(Boolean) ? results : [text.trim()];
}
