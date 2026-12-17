$ErrorActionPreference = 'Stop'
Invoke-WebRequest https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip -OutFile runtime.zip
if ((Get-FileHash runtime.zip).Hash -ne '009d6bf7e3b2ddca3d784fa09f90fe54336d5b60f0e0f305c37f400bf83cfd3b') { throw "Unexpected embedded Python archive" }
Expand-Archive runtime.zip snip-ocr
Add-Content snip-ocr/python311._pth "`npackages"
python -m pip install --only-binary=:all: --target snip-ocr/packages rapidocr-onnxruntime==1.4.4 onnxruntime==1.20.1 numpy==1.26.4 opencv-python==4.11.0.86
if ($LASTEXITCODE) { throw "RapidOCR dependency staging failed" }
# RapidAI/RapidOCR v3.10.0 ONNX assets and published SHA-256 digests.
$base = 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5'
$models = @{
    det = '0f8846b1d4bba223a2a2f9d9b44022fbc22cc019051a602b41a7fda9667e4cad'
    rec = 'e09385400eaaaef34ceff54aeb7c4f0f1fe014c27fa8b9905d4709b65746562a'
}
New-Item -ItemType Directory -Force -Path snip-ocr/models | Out-Null
foreach ($kind in $models.Keys) {
    $name = "ch_PP-OCRv5_${kind}_server.onnx"
    $path = Join-Path 'snip-ocr/models' $name
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            Invoke-WebRequest -Uri "$base/$kind/$name" -OutFile "$path.part" -TimeoutSec 300
            if ((Get-FileHash "$path.part" -Algorithm SHA256).Hash -ne $models[$kind]) {
                throw "Unexpected SHA-256 for $name"
            }
            Move-Item -Force "$path.part" $path
            break
        } catch {
            Remove-Item "$path.part" -Force -ErrorAction SilentlyContinue
            if ($attempt -eq 3) { throw }
            Start-Sleep -Seconds (5 * $attempt)
        }
    }
}
# Keep the classifier initialized by RapidOCR, but never ship fallback v4 models.
Remove-Item 'snip-ocr/packages/rapidocr_onnxruntime/models/ch_PP-OCRv4_*_infer.onnx'
Copy-Item scripts/snip-worker.py snip-ocr/
./snip-ocr/python.exe snip-ocr/snip-worker.py --check
if ($LASTEXITCODE) { throw "Offline OCR smoke test failed" }
