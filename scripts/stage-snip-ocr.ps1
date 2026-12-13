$ErrorActionPreference = 'Stop'
Invoke-WebRequest https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip -OutFile runtime.zip
if ((Get-FileHash runtime.zip).Hash -ne '009d6bf7e3b2ddca3d784fa09f90fe54336d5b60f0e0f305c37f400bf83cfd3b') { throw "Unexpected embedded Python archive" }
Expand-Archive runtime.zip snip-ocr
Add-Content snip-ocr/python311._pth "`npackages"
python -m pip install --only-binary=:all: --target snip-ocr/packages rapidocr-onnxruntime==1.4.4 onnxruntime==1.20.1 numpy==1.26.4 opencv-python==4.11.0.86
if ($LASTEXITCODE) { throw "RapidOCR dependency staging failed" }
Copy-Item scripts/snip-worker.py snip-ocr/
./snip-ocr/python.exe snip-ocr/snip-worker.py --check
if ($LASTEXITCODE) { throw "Offline OCR smoke test failed" }
