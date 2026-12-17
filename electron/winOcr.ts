import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { OcrLine } from "./snipCore";

const script = String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$method=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
 $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1
} | Select-Object -First 1
function WaitOp($op,$type){
 $task=$method.MakeGenericMethod($type).Invoke($null,@($op))
 $task.Wait()
 $task.Result
}
# Prefer Chinese when available, since that engine also handles Latin text.
$lang=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object LanguageTag -like 'zh*' | Select-Object -First 1
if(!$lang){$lang=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object LanguageTag -like 'en*' | Select-Object -First 1}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
Add-Type -AssemblyName System.Drawing
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
while($path=[Console]::ReadLine()){
 try {
 $source=[Drawing.Image]::FromFile(($path | ConvertFrom-Json))
 $scale=[Math]::Min(2.0,[Windows.Media.Ocr.OcrEngine]::MaxImageDimension/[Math]::Max($source.Width,$source.Height))
 $scaled=[Drawing.Bitmap]::new([int]($source.Width*$scale),[int]($source.Height*$scale))
 $g=[Drawing.Graphics]::FromImage($scaled)
 $g.InterpolationMode='HighQualityBicubic'
 $attrs=[Drawing.Imaging.ImageAttributes]::new()
 $matrix=[Drawing.Imaging.ColorMatrix]::new()
 $matrix.Matrix00=$matrix.Matrix11=$matrix.Matrix22=1.4
 $matrix.Matrix40=$matrix.Matrix41=$matrix.Matrix42=-0.2
 $attrs.SetColorMatrix($matrix)
 $g.DrawImage($source,[Drawing.Rectangle]::new(0,0,$scaled.Width,$scaled.Height),0,0,$source.Width,$source.Height,[Drawing.GraphicsUnit]::Pixel,$attrs)
 $scaled.Save($path+'.png',[Drawing.Imaging.ImageFormat]::Png)
$file=WaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync(($path+'.png'))) ([Windows.Storage.StorageFile])
$stream=WaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder=WaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap=WaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$result=WaitOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines=@(foreach($line in $result.Lines){
 $entry=@{text=$line.Text}
 if($line.Words.Count -gt 0){
  $left=$bitmap.PixelWidth; $top=$bitmap.PixelHeight; $right=0; $bottom=0
  foreach($word in $line.Words){
   $r=$word.BoundingRect
   $left=[Math]::Min($left,$r.X); $top=[Math]::Min($top,$r.Y)
   $right=[Math]::Max($right,$r.X+$r.Width); $bottom=[Math]::Max($bottom,$r.Y+$r.Height)
  }
  if($right -gt $left -and $bottom -gt $top){
   $entry.box=@{
    x=$left/$bitmap.PixelWidth; y=$top/$bitmap.PixelHeight
    width=($right-$left)/$bitmap.PixelWidth; height=($bottom-$top)/$bitmap.PixelHeight
   }
  }
 }
 $entry
})
[Console]::WriteLine((ConvertTo-Json -InputObject $lines -Depth 4 -Compress))
 } catch { [Console]::WriteLine('null') }
 finally { foreach($obj in @($bitmap,$stream,$g,$attrs,$scaled,$source)){if($obj){$obj.Dispose()}} }
}
`;

export function cleanLines(value: unknown) {
	if (!Array.isArray(value)) throw Error("OCR failed");
	const lines: OcrLine[] = value;
	return lines.map((line) => ({
		...line,
		text: line.text.replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, "$1"),
	}));
}

// Serialize work per process. A timeout discards the entire pipe so late
// responses can never be attributed to a subsequent request.
export function worker(command: () => string[]) {
	let child: ReturnType<typeof start> | undefined;
	let pending: ((reply: string) => void) | undefined;
	let queue = Promise.resolve();
	function start() {
		const [exe, ...args] = command();
		const proc = spawn(exe, args, { windowsHide: true });
		proc.stderr.resume();
		const fail = () => {
			if (child === proc) {
				child = undefined;
				proc.kill();
				pending?.("null");
			}
		};
		proc.once("error", fail);
		proc.once("exit", fail);
		proc.stdin.on("error", fail);
		createInterface({ input: proc.stdout }).on("line", (line) => {
			if (child === proc) pending?.(line);
		});
		return proc;
	}
	return (file?: string) => {
		const result = queue.then(async () => {
			child ??= start();
			if (file === undefined) return [];
			const proc = child;
			const reply = await new Promise<string>((resolve) => {
				const timer = setTimeout(() => {
					child = undefined;
					proc.kill();
					pending = undefined;
					resolve("null");
				}, 30000);
				pending = (line) => {
					clearTimeout(timer);
					pending = undefined;
					resolve(line);
				};
				proc.stdin.write(JSON.stringify(file) + "\n");
			});
			return cleanLines(JSON.parse(reply));
		});
		queue = result.then(
			() => {},
			() => {},
		);
		return result;
	};
}
const rapid = worker(() =>
	["python.exe", "snip-worker.py"].map((name) => join(process.resourcesPath, "snip-ocr", name)),
);
const winrt = worker(() => [
	"powershell.exe",
	"-NoProfile",
	"-NonInteractive",
	"-EncodedCommand",
	Buffer.from(script, "utf16le").toString("base64"),
]);

export function prewarmOcr() {
	void rapid().catch(() => {});
}

export async function recognize(png: Buffer) {
	if (process.platform !== "win32") throw Error("离线 OCR 需要 Windows");
	const dir = await mkdtemp(join(tmpdir(), "openscreen-"));
	try {
		const file = join(dir, "capture.png");
		await writeFile(file, png);
		const lines = await rapid(file).catch(() => winrt(file));
		return { text: lines.map((line) => line.text).join("\n"), lines };
	} catch {
		throw Error("识别失败，请确认已安装 Windows 中文或英文 OCR 语言包");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
