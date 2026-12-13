import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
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
$file=WaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:SNIP_FILE)) ([Windows.Storage.StorageFile])
$stream=WaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder=WaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap=WaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
# Prefer Chinese when available, since that engine also handles Latin text.
$lang=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object LanguageTag -like 'zh*' | Select-Object -First 1
if(!$lang){$lang=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object LanguageTag -like 'en*' | Select-Object -First 1}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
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
ConvertTo-Json -InputObject $lines -Depth 4 -Compress
`;
export async function recognize(png: Buffer) {
	if (process.platform !== "win32") throw Error("离线 OCR 需要 Windows");
	const dir = await mkdtemp(join(tmpdir(), "openscreen-"));
	try {
		const file = join(dir, "capture.png");
		await writeFile(file, png);
		const { stdout } = await promisify(execFile)(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-EncodedCommand",
				Buffer.from(script, "utf16le").toString("base64"),
			],
			{ windowsHide: true, timeout: 30000, env: { ...process.env, SNIP_FILE: file } },
		);
		const lines: OcrLine[] = JSON.parse(stdout);
		return { text: lines.map((line) => line.text).join("\n"), lines };
	} catch {
		throw Error("识别失败，请确认已安装 Windows 中文或英文 OCR 语言包");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
