import { type Preferences, providerEndpoint } from "./snipCore";

export function engineFor(config: Preferences) {
	return config.base && config.model && config.engine !== "fast" ? "ai" : "fast";
}

export function numbered(text: string, count: number) {
	const results = Array<string>(count).fill("");
	const markers = [...text.matchAll(/[\[【［]\s*(\d+)\s*[\]】］]/g)];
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

export async function readStream(response: Response, update: (text: string) => void) {
	const reader = response.body?.getReader();
	if (!reader) throw Error("无响应");
	const decoder = new TextDecoder();
	let buffer = "",
		text = "";
	try {
		while (true) {
			const { done, value } = await reader.read();
			buffer += decoder.decode(value, { stream: !done });
			const rows = buffer.split("\n");
			buffer = done ? "" : (rows.pop() ?? "");
			for (const row of rows) {
				if (!row.startsWith("data:")) continue;
				const payload = row.slice(5).trim();
				if (payload === "[DONE]") return text;
				if (!payload) continue;
				const data = JSON.parse(payload);
				if (data.error) throw Error("翻译失败");
				const delta = data.choices?.[0]?.delta?.content;
				if (delta) {
					text += delta;
					update(text);
				}
			}
			if (done) return text;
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
	const signal = AbortSignal.timeout(60000);
	let text: string;
	if (engineFor(config) === "ai") {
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
		if (!response.ok) throw Error("AI HTTP " + response.status);
		text = response.headers.get("content-type")?.includes("application/json")
			? (await response.json()).choices[0].message.content
			: await readStream(response, (partial) => update(numbered(partial, lines.length)));
	} else {
		const response = await request(
			"https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=" + to,
			{ method: "POST", signal, body: new URLSearchParams({ q: input }) },
		);
		if (!response.ok) throw Error("Google HTTP " + response.status);
		text = (await response.json())[0].map((part: string[]) => part[0]).join("");
	}
	if (!text?.trim()) throw Error("翻译失败");
	const results = numbered(text, lines.length);
	return results.every(Boolean) ? results : [text.trim()];
}
