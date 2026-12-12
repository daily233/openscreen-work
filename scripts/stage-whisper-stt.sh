#!/usr/bin/env bash
# Downloads the Windows x64 helper and its runtime libraries for packaging.

set -euo pipefail

if [[ "${1:-}" != win32-x64 ]]; then
  echo "Usage: bash scripts/stage-whisper-stt.sh win32-x64" >&2
  exit 1
fi

TAG="whisper-stt-win32-x64"
DEST="electron/native/bin/win32-x64"
BIN="whisper-stt-server.exe"
REPO="${GITHUB_REPOSITORY:-getopenscreen/openscreen}"

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

if ! gh release download "${TAG}" --repo "${REPO}" --pattern "${TAG}.zip" --dir "${TMP}"; then
  echo "FATAL: Could not download ${TAG}.zip from release ${TAG} in ${REPO}." >&2
  echo "If the release or asset is missing, run build-whisper-stt.yml first, then retry this build." >&2
  exit 1
fi

mkdir "${TMP}/extracted"
/c/Windows/System32/tar.exe -xf "${TMP}/${TAG}.zip" -C "${TMP}/extracted"
if [[ ! -f "${TMP}/extracted/${BIN}" ]]; then
  echo "FATAL: ${BIN} is missing from ${TAG}.zip." >&2
  exit 1
fi

mkdir -p "${DEST}"
cp -av "${TMP}/extracted/." "${DEST}/"

# A nonexistent model makes the server exit quickly. The boot marker confirms
# that Windows loaded the helper and its DLLs with only the system PATH.
set +e
LOAD_OUT="$(cd "${DEST}" && timeout 60 env PATH="/c/Windows/System32" \
  "./${BIN}" --model "__staging_load_check__" 2>&1)"
LOAD_CODE=$?
set -e

case "${LOAD_OUT}" in
  *"[whisper-stt] boot:"*) ;;
  *)
    echo "FATAL: ${BIN} never reached main() (exit ${LOAD_CODE}). Check the release DLLs." >&2
    printf '%s\n' "${LOAD_OUT}" >&2
    exit 1
    ;;
esac
echo "Staged ${BIN} and its runtime libraries in ${DEST}."
