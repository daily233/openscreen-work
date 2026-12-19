// electron-builder afterPack hook: give the macOS bundle the `app-update.yml` electron-updater
// reads at startup.
//
// electron-builder writes that file itself only when the mac targets include `dmg` or `zip`
// (PublishManager's afterPack handler). The release job packs with `--mac --dir`, so its target
// list is just `dir` and the file was never written: every shipped `.app` logged `ENOENT …
// app-update.yml` a minute after launch and every self-update fell back to the release page
// (#1431). afterPack runs before electron-builder signs the bundle, and before build.yml's ad-hoc
// signing, so the file is sealed into the signature like any other resource.
//
// macOS only on purpose. Windows gets the file from nsis, and the Store (appx) build must NOT get
// one — see the `publish` comment in electron-builder.json5. Linux writes it per target in fpm.

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { gzipSync } = require("node:zlib");

// Hash source inputs, since PE and Python build timestamps vary between CI runs.
function computeWindowsRuntimeHash(repoRoot) {
	const read = (rel) => fs.readFileSync(path.join(repoRoot, rel));
	const { electron } = JSON.parse(read("package.json").toString("utf8")).devDependencies;
	const files = [
		"electron-builder.json5",
		"THIRD-PARTY-NOTICES.md",
		"LICENSE",
		"icons/icons/win/icon.ico",
		"scripts/snip-worker.py",
		"scripts/stage-snip-ocr.ps1",
		"scripts/stage-whisper-stt.sh",
		"scripts/stage-vcomp-runtime.mjs",
		"scripts/build-windows-compositor-addon.mjs",
		"scripts/build-windows-wgc-helper.mjs",
		"scripts/fetch-ffmpeg.mjs",
		"scripts/fetch-onnxruntime.mjs",
	].filter((rel) => fs.statSync(path.join(repoRoot, rel), { throwIfNoEntry: false })?.isFile());

	function walk(dir, exclude = []) {
		const root = path.join(repoRoot, dir);
		if (!fs.existsSync(root)) return;
		for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
			const rel = `${dir}/${entry.name}`;
			if (entry.isFile()) files.push(rel);
			else if (entry.isDirectory() && !exclude.includes(entry.name)) walk(rel, exclude);
		}
	}
	walk("crates", ["target", ".git"]);
	walk("electron/native", ["bin", "target", "build", "node_modules"]);
	for (const dir of ["wallpapers", "cursors", "mediapipe", "fonts"]) walk(`public/${dir}`);

	const text = /\.(rs|ts|js|mjs|cjs|py|ps1|sh|json5?|toml|lock|md|cpp|h|c)$/i;
	const hash = createHash("sha256").update(`electron:${electron}\n`);
	for (const rel of files.sort()) {
		const bytes = read(rel);
		const data = text.test(rel)
			? Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"))
			: bytes;
		hash.update(`${rel}:${data.length}:`).update(data);
	}
	return hash.digest("hex");
}

exports.computeWindowsRuntimeHash = computeWindowsRuntimeHash;

function packHotUpdate(context) {
	const { packager, outDir } = context;
	const version = packager.appInfo.version;
	if (!version) throw new Error("Missing app version");
	const resources = packager.getResourcesDir(context.appOutDir);
	const { electron } = require("../package.json").devDependencies;
	const runtimeHash = computeWindowsRuntimeHash(path.resolve(__dirname, ".."));
	const sha = (data) => createHash("sha256").update(data).digest("hex");
	fs.writeFileSync(
		path.join(resources, "runtime-fingerprint.json"),
		JSON.stringify({ runtimeHash, electron }, null, 2),
	);
	const archive = path.join(resources, "app.asar");
	if (!fs.existsSync(archive)) return;
	const bytes = fs.readFileSync(archive);
	const compressed = gzipSync(bytes, { level: 9 });
	const asarFile = "app-win-x64.asar.gz";
	fs.writeFileSync(path.join(outDir, asarFile), compressed);
	const manifest = {
		version,
		runtimeHash,
		asarFile,
		asarSha256: sha(bytes),
		gzSha256: sha(compressed),
		asarSize: bytes.length,
		gzSize: compressed.length,
		releaseDate: new Date().toISOString(),
	};
	fs.writeFileSync(path.join(outDir, "hot-update-win-x64.json"), JSON.stringify(manifest, null, 2));
}

/** The YAML electron-builder would have written: the first publish config + the cache dir. */
function appUpdateYaml(publish, updaterCacheDirName) {
	const config = { ...publish, updaterCacheDirName };
	return Object.entries(config)
		.map(([key, value]) => `${key}: ${value}\n`)
		.join("");
}

exports.default = async function afterPack(context) {
	if (context.electronPlatformName === "win32" && context.arch === 1) return packHotUpdate(context);
	if (context.electronPlatformName !== "darwin") return;
	const { packager } = context;
	const file = path.join(packager.getResourcesDir(context.appOutDir), "app-update.yml");
	if (fs.existsSync(file)) return;
	const [publish] = [
		packager.platformSpecificBuildOptions?.publish ?? packager.config.publish ?? [],
	].flat();
	if (publish == null) throw new Error("afterPack: no publish config to write app-update.yml from");
	fs.writeFileSync(file, appUpdateYaml(publish, packager.appInfo.updaterCacheDirName));
	console.log(`  • wrote ${path.relative(context.appOutDir, file)}`);
};
