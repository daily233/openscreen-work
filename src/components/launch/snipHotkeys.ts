function normalize(key: string) {
	if (key === " ") return "space";
	return key
		.trim()
		.toLowerCase()
		.replace(/^(ctrl|commandorcontrol)$/, "control")
		.replace(/^(alt|control|shift|meta)(left|right)$/, "$1")
		.replace(/^key([a-z])$/, "$1")
		.replace(/^digit([0-9])$/, "$1");
}
function matchesKey(event: KeyboardEvent, key: string) {
	return !!key && (normalize(event.key) === key || normalize(event.code || "") === key);
}
export function isEditing(event: KeyboardEvent) {
	return (
		typeof Element !== "undefined" &&
		event.target instanceof Element &&
		!!event.target.closest("input, textarea, select, [contenteditable]")
	);
}
export function matchesHoldShortcut(event: KeyboardEvent, shortcut: string) {
	if (isEditing(event) || event.isComposing) return false;
	const parts = shortcut.split("+").map(normalize);
	const key = parts.pop();
	if (!key || !matchesKey(event, key)) return false;
	const mods: Record<string, boolean> = {
		control: event.ctrlKey,
		shift: event.shiftKey,
		alt: event.altKey,
		meta: event.metaKey,
	};
	return (
		parts.every((part) => mods[part] === true) &&
		Object.keys(mods).every((mod) => !mods[mod] || key === mod || parts.includes(mod))
	);
}
export function isShortcutReleased(event: KeyboardEvent, shortcut: string) {
	return shortcut.split("+").some((part) => matchesKey(event, normalize(part)));
}
