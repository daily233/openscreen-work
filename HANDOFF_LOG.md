# HANDOFF_LOG.md

Cross-agent change & handoff log for `daily233/openscreen-work` (Windows x64 fork).
**Rule**: Every agent (Codex or Antigravity) MUST **prepend** a new entry right below the template on every PR / code change so the next agent can pick up with zero lost context.

## Entry Template

```markdown
## [YYYY-MM-DD] vX.Y.Z (or Unreleased) — Short Title
- **Agent / PR / Commit**: Codex (or Antigravity) · PR #XX · `commit-sha`
- **Summary & Why**: 1–3 bullets explaining what changed and why.
- **Files Changed**:
  - `path/to/file.ts` — brief note
- **New Invariants / Do Not Regress**:
  - Key constraints or subtle edge cases introduced/fixed.
- **Verification & Release**:
  - Local checks / CI status / native rebuild (`whisper-stt`?) / hot-update vs full NSIS / Release URL.
- **Open Follow-ups**: None (or list remaining items).
```

---

## [2026-12-27] Unreleased (CI & Docs) — Windows build caches and local launch restrictions
- **Agent / PR / Commit**: Codex · local review only · no PR or commit
- **Summary & Why**: Avoid duplicate installers on main pushes and reuse Windows build inputs across runs.
- **Files Changed**:
  - `.github/workflows/build.yml`, `.github/workflows/ci.yml` — cache Rust dependencies, FFmpeg SDK, WGC build files, OCR and GDI. Cache Electron downloads for packaging only.
  - `AGENTS.md`, `HANDOFF_LOG.md` — prohibit local GUI and capture launches and record the change.
- **New Invariants / Do Not Regress**: Keep tag and manual builds, all five release assets and six CI job names. Always stage native binaries fresh and smoke-test restored OCR.
- **Verification & Release**: Local YAML and workflow assertions plus `git diff --check` passed. No native builds, GUI tests, remote CI, version bump or release.
- **Open Follow-ups**: Confirm cache hits and timings in GitHub Actions.

---

## [2026-12-27] v2.5.28 — Windows window audio isolation
- **Agent / PR / Commit**: Codex · local review only · no PR or commit
- **Summary & Why**: Window recordings default to the selected app's process tree to exclude unrelated audio. HUD Device Settings persists the scope. Windows CI now builds WGC and runs all seven native test binaries, including the previously omitted bitrate test.
- **Files Changed**:
  - `electron/native/wgc-capture/{CMakeLists.txt,src/main.cpp,src/wasapi_loopback_capture.cpp,src/wasapi_loopback_capture.h}` — process activation, hosted app PID, diagnostics and gap bound.
  - `electron/{app-settings.ts,app-settings.test.ts,ipc/handlers.ts,ipc/recordingPrefs.test.ts,recording/nativeWindowsCaptureStop.ts,recording/nativeWindowsCaptureStop.test.ts}`, `src/lib/nativeWindowsRecording.ts` — persistence, helper config and start warning.
  - `src/hooks/useScreenRecorder{.ts,.nativeStopFailure.test.tsx,.noCamera.test.tsx,.prefsRace.test.tsx}`, `src/components/ai-edition/v4/RecStage{.tsx,.test.tsx}`, `src/components/launch/{HudDeviceSettings.tsx,HudDeviceSettings.quality.test.tsx,LaunchWindow.tsx,LaunchWindow.test.tsx}` — state, toggle, toast and tests.
  - `src/i18n/locales/{en,ja-JP,zh-CN}/{launch,editor}.json`, `.github/workflows/ci.yml`, `scripts/build-windows-wgc-helper.mjs`, `package.json`, `HANDOFF_LOG.md`.
- **New Invariants / Do Not Regress**: Scope is process-tree wide, including sibling windows sharing that process. Process clients use explicit 48 kHz float/PCM16 and LOOPBACK alone. Keep the event alive beyond the 5 s timeout. Failed isolation warns before recording starts and resets before full-system fallback.
- **Verification & Release**: Both TS checks, locale parity, changed-file Biome and Vitest passed (5,489 passed, 12 skipped on rerun after an MCP bad port). Repo lint reported 32 format errors in untouched files and 41 warnings. MSVC x64 rebuilt wgc-capture.exe, all seven test binaries passed (optional color file probe skipped without ffprobe/ffmpeg on PATH). Full NSIS update required. No remote CI or release.
- **Desktop QA (Partial, Windows x64, v2.5.28 dev)**: Electron HUD default and both persisted choices verified in a temporary profile. Direct WGC captures retained parent/child tones at about −38 dBFS and reduced an unrelated tone from −38 to −148 dBFS in window mode. Checklist file absent in this checkout.
- **Open Follow-ups**: Hosted UWP and unsupported OS fallback were not exercised live on this host. Warning covered by tests. Unrelated editor/export and release checks skipped for this capture-only pass.

---

## [2026-12-26] v2.5.27 — Frosted Prism HUD
- **Agent / PR / Commit**: Codex · local review only · no PR or commit
- **Summary & Why**: Replace Graphite Pro with Frosted Prism (雾砂琉璃). The dark shell has a masked 1px rim, sky-violet highlights and a rose recording control. Existing dark preferences carry over.
- **Files Changed**:
  - `src/lib/hudTheme.css`, `src/snip.css` — dark tokens and Snip surfaces.
  - Under `src/components/launch/`, `LaunchWindow.module.css`, `SourceSelector.module.css`, `glassSelect.css` — rims, recording flow and menus.
  - Under `src/components/launch/`, `LaunchWindow.tsx`, `HudDeviceSettings.tsx`, `HudDeviceSettings.quality.test.tsx`, `SnipSelection.tsx`, `SnipToolbar.tsx`, `SnipToolbar.test.tsx` — scroll offsets, label and regression tests.
  - `src/i18n/locales/{en,ja-JP,zh-CN}/launch.json`, `package.json`, `HANDOFF_LOG.md` — labels, version and handoff.
- **New Invariants / Do Not Regress**: Preserve `glass-dark`, Crystal Glass and translation export colors. Keep the crop pill absolutely positioned. Compensate scrolling on masked surfaces and use inset shadows on scrolling menus. Recording hands the rim over to `::after` outside orientation changes.
- **Verification & Release**: Both TypeScript checks passed. Vitest 5,480 passed, 12 skipped. All 141 launch keys match. Changed TSX/JSON passed Biome. Repository lint reported 35 existing CRLF errors and 41 warnings. All 35 files passed with LF. Headless Chrome 159 fixtures passed light pixel comparison, rim isolation, scroll, clicks, icon states, recording and orientation checks. Hot-update eligible. No native rebuild, CI or release.
- **Open Follow-ups**: Full Electron desktop smoke skipped for this renderer theme change.

---

## [2026-12-26] v2.5.26 — Graphite Pro HUD
- **Agent / PR / Commit**: Codex · local working tree · no PR or commit
- **Summary & Why**: Replace Obsidian Glass with neutral graphite surfaces, monochrome controls, pastel hover feedback and dark text on porcelain actions. Preserve existing appearance preferences.
- **Files Changed**:
  - `src/lib/hudTheme.css`, `src/snip.css` — shared tokens, Snip controls and translation accents.
  - Under `src/components/launch/`, `LaunchWindow.module.css`, `HudControls.tsx`, `SourceSelector.module.css`, `glassSelect.css` — bar, notices, picker and select states.
  - Under `src/components/launch/`, `HudDeviceSettings.tsx`, `HudDeviceSettings.quality.test.tsx`, `snipTranslateExport.ts`, `snipTranslateExport.test.ts` — label, theme selection and translation fallback colors.
  - `src/i18n/locales/{en,ja-JP,zh-CN}/launch.json`, `package.json`, `HANDOFF_LOG.md` — localized names, version and handoff.
- **New Invariants / Do Not Regress**: Keep `glass-dark` as the storage ID and the primary background as a gradient. Preserve Crystal Glass styling, sampled screenshot colors and HUD transforms.
- **Verification & Release**: Both TypeScript checks passed. Vitest passed 5,479 with 12 skipped. All 141 launch keys match. Changed TS/TSX/JSON passed Biome. Repository lint reported 35 formatting errors on Windows and passed with 41 warnings in an LF copy. Headless Chrome checked representative controls in both themes. No native rebuild needed. Hot-update eligible. CI and release pending.
- **Open Follow-ups**: Full Electron smoke test skipped for this renderer styling change.

---

## [2026-12-26] v2.5.25 — In-place Snip ruby comparison
- **Agent / PR / Commit**: Codex · local working tree · no PR or commit
- **Summary & Why**:
  - Place originals above translations at OCR coordinates so multi-column screenshots retain their background and need no scrolling. Expand on hover or selection while preserving bidirectional word lookup.
- **Files Changed**:
  - `src/components/launch/snipTranslateExport.ts` — shared slot geometry and single-draw native PNG comparison.
  - `src/components/launch/SnipSelection.tsx` — position pairs and track active selections before lookup.
  - `src/snip.css` — transparent comparison layer and anchored expansion.
  - `src/components/launch/snipTranslateExport.test.ts` — column, spacing, duplicate and canvas regressions.
  - `src/components/launch/SnipOverlay.test.tsx` — compact placement, upward anchoring and selection state.
  - `package.json` — bump version to 2.5.25.
  - `HANDOFF_LOG.md` — record this change.
- **New Invariants / Do Not Regress**:
  - Preserve OCR indices after sorting. Limit resting widths even for staggered columns. Only pushed rows may extend the PNG. Preserve the bottom anchor of low rows, including negative offsets for pushed duplicates.
  - Keep lookups ephemeral and retain the selection through expansion. Avoid translating the hover hit area.
- **Verification & Release**:
  - Both TypeScript checks passed. Vitest passed with 5,478 tests and 12 skipped. Changed TS/TSX/JSON passed Biome. Repository lint reported 38 CRLF formatting errors locally and passed in an LF checkout with the same changes. Headless Chrome CSS fixture verified both anchors on hover, exit and active selection.
  - No native rebuild required. Hot-update eligible. CI and release pending.
- **Open Follow-ups**: Full Electron desktop smoke test skipped for this renderer-only change.

---

## [2026-12-26] v2.5.24 — Obsidian glass polish, squircle HUD corners, stop-animation fix, atomic take rename & fixed-frame Plan B word-level translation
- **Agent / PR / Commit**: Codex (`gpt-6.3-astra`, `medium`) · orchestrated by Antigravity · PR #41
- **Summary & Why**:
  - Enriched Obsidian Glass (`glass-dark`) opacity/specular edge/shadow and added dedicated high-opacity frosted `--hud-menu` token across all dropdowns, popovers, modals, and notices so menus are never overly transparent on transparent Windows Electron windows.
  - Replaced overly round `9999px` capsule pills on both recording HUD and snip HUD with crisp chamfered squircle corners (`16px` / `14px` / `10px`).
  - Fixed the 1-frame snap bug on Stop recording: synced `takeUiStartedRef` during render and guarded `captureBarDims()` so mounting `HudTakeReadyNotice` on Stop no longer overwrites `lastBarDimsRef` before `useLayoutEffect` starts `animateCapsuleSpring`.
  - Added inline take rename on `HudTakeReadyNotice` backed by `electron/media/renameTake.ts` + `rename-recorded-take` IPC: awaits in-flight audio sidecar export, atomically renames video + `.mp3`/`.wav` + webcam + cursor/session sidecars together, updates Studio session paths, and auto-commits pending edits before opening Studio/Folder/Done.
  - Replaced Plan A side-by-side comparison (which shrank on large selections) with fixed-frame Plan B interleaved comparison inside the exact original selection rect (scrollable when tall, full-width sliced interleaved PNG export) plus bidirectional word-level highlighting (`snipWordMatch.ts` + `ephemeral: true` word lookup + glossary chip fallback).
- **New Invariants / Do Not Regress**:
  - `pendingTakeAudioExports` tracks detached ffmpeg `.mp3`/`.wav` exports per video path so renaming right after stopping never races with ffmpeg or orphans audio copies.
  - `SnipCommand.ephemeral` skips `configure()` in `electron/snips.ts` so reverse word lookups never overwrite persisted `targetLang`.
  - All 3 `launch.json` locales (`zh-CN`, `en`, `ja-JP`) retain exact key parity (164 keys).
- **Verification & Release**:
  - Local Biome check (all TS/TSX/JSON clean) + isolated unit tests (13 rename + 24 word-match + 20 export) + full GitHub Actions 6/6 CI + Windows x64 **4.4 MB hot-update** (`app.asar` only).

---

## [2026-12-25] v2.5.23 — Plan A color-blended translation, custom themed dropdowns, header glass tabs & 4 variety-show CJK fonts
- **Agent / PR / Commit**: Codex (`gpt-6.3-astra`, `medium`) · orchestrated by Antigravity · PR #40
- **Summary & Why**:
  - Replaced frosted white translation overlays with per-line median background sampling & contrast-aware ink (`sampleLineStyles` in `snipTranslateExport.ts`), cleanly covering original text without white boxes in both live preview and exported screenshots.
  - Upgraded translation comparison to Plan A side-by-side layout (`computeComparisonPanelLayout` + `.snip-compare-panel` + composite export): original screenshot stays 100% untouched while the color-blended translated twin sits beside it (top/bottom for wide selections, left/right for tall selections), with toolbar positioned outside the combined bounds.
  - Replaced all native OS `<select>` menus with custom themed dropdowns: reusable Liquid Glass `GlassSelect` (`HudDeviceSettings`, `SnipWindow`, `ModelField`) and Editor-themed `EditorSelect` (`CaptionsPane` Style, grouped Font with live font preview, Target Language).
  - Integrated `SnipWindow` tab switcher cleanly into the centered Liquid Glass header bar with icons (`Keyboard` / `Languages`).
  - Added 4 full-Simplified-Chinese SIL OFL 1.1 variety-show fonts (`LXGW Marker Gothic`, `Zhi Mang Xing`, `Long Cang`, `Liu Jian Mao Cao`), bringing total shipped fonts to 15 (9 CJK + 6 Latin) and grouping CJK fonts first in `CaptionsPane`.
- **New Invariants / Do Not Regress**:
  - `TEXT_FONT_FAMILIES` (15) and `crates/compositor/src/text_fonts.rs` `SHIPPED_FAMILIES` (15, 21 TTF + 15 OFL files) must stay strictly in sync.
  - `GlassSelect` Escape handling stops propagation so closing an open dropdown never dismisses the parent settings window.
- **Verification & Release**:
  - Local Biome + 161/161 Vitest + Rust standalone check + full GitHub Actions 6/6 CI + Windows x64 full NSIS installer (new fonts in `extraResources/fonts`).

---

## [2026-12-25] v2.5.22 — Caption timing sync, overwrite drag, commercial-free CJK fonts & HUD/Snip UI polish
- **Agent / PR / Commit**: Codex (`gpt-6.3-astra`, `medium`) · orchestrated by Antigravity · PR #39
- **Summary & Why**:
  - Clamped Whisper per-segment first-word start timestamps against `seg.start` and DTW `w.anchor` in `electron/stt/whisperServer.ts` so CJK subtitles no longer bleed backward across pauses/interludes when VAD is skipped or BGM plays.
  - Replaced greedy line packing with balanced punctuation-aware splitting and speaking-only duration weighting in `src/lib/ai-edition/captions/cues.ts`, and upgraded `moveOrResizeCaptionItem` / `CaptionLane.tsx` to overwrite-trim overlapped neighbors when dragging.
  - Bundled 6 new SIL OFL 1.1 commercial-free fonts (`ZCOOL QingKe HuangYou`, `Smiley Sans`, `ZCOOL KuaiLe`, `ZCOOL XiaoWei`, `Ma Shan Zheng`, `Poppins`), switched CaptionsPane style & font to dropdowns, unfolded customize/text sections, moved translation to bottom, removed small-print hints and inspector Help buttons.
  - Switched HUD device settings microphone/camera to dropdowns, renamed `截屏设置` -> `设置` without scissors or `F1/F3`, reorganized `SnipWindow` with top tabs (`快捷键` / `翻译设置`) and free-combo pin gesture capture, replaced mosaic/blur text buttons with icons, highlighted switchable tool pairs, replaced translation toolbar `X` / left `复制` with right-aligned primary `复制翻译截图`, and upgraded translation comparison to in-place top/bottom bilingual pills (live + exported screenshot).
- **New Invariants / Do Not Regress**:
  - `SINGLE_WEIGHT_FONT_FAMILIES` fallback in `textFontFile()` & `registerTextFontFaces()`; DirectWrite/test family checks use `nameId 16 ?? nameId 1`; `crates/compositor/src/text_fonts.rs` `SHIPPED_FAMILIES` stays synced with all 11 families (17 TTF + 11 OFL files).
  - Plain wheel on Pin remains reserved for zoom; opacity wheel always requires at least one modifier (`ctrl`/`alt`/`shift` in any combo).
- **Verification & Release**:
  - Local Biome check (27/27 clean) + full GitHub Actions 6/6 CI + Windows x64 full NSIS installer (new fonts in `extraResources/fonts`).

---

## [2026-12-25] v2.5.21 — CJK captions, subtitle cards and timeline editing
- Codex implemented visual-width wrapping, punctuation controls, editable cards and a draggable caption lane. Preview and export use the same cues.
- Manual edits live in `legacyEditor.captionTrack` for the active lane. Adding a caption preserves visibility. Reset, transcript corrections and re-transcription restore automatic layout. No schema bump.
- Verified staged write declarations, Biome and locale parity. Focused tests ran in isolation with substitutes for missing modules. Full regression and Windows app checks remain pending in the complete checkout.

---

## [2026-12-24] v2.5.20 — Persistent AI proofreading
- **Agent** — Codex · Windows x64 staging subset.
- **Changes** — The Zustand proofread store retains mode, live progress, review selections and outcomes across pane switches. Electron reports batch and token counts and limits cancellation to the originating window. The transcript toolbar uses icons. Removed hotwords from STT, proofreading and all three locales.
- **Invariant** — Unmounting leaves a run intact. Reconcile against project, lane, transcription activity and timed source words. Ignore late replies.
- **Verification** — 74 focused checks passed in an isolated Vitest harness with substitutes for missing modules. Biome formatting and import checks passed. All three settings locales have 410 matching keys.
- **Follow-up** — Run the full build and renderer suite in the complete repository and smoke-test live provider progress and cancellation in Electron. No installer built.

## [2026-12-24] v2.5.19 — AI proofreading and transcript editing
- **Agent / PR / Commit** — Codex · local staging snapshot, no PR or commit.
- **Summary & Why**
  - Sentence editing and cross-word Find & Replace with Revert All preserve timing and support one-step undo.
  - AI 纠错 sends active-lane text and saved hotwords to the configured chat endpoint for everyday Chinese/English speech and Chinese song lyrics. Review timestamped diffs and accept all or selected changes together. No additional local model loads.
  - Local STT defaults to a Simplified Chinese prompt with optional hotwords. The screenshot endpoint is a fallback only when AI Edition has no provider.
- **Files Changed** — Cumulative v2.5.19 scope
  - `package.json` (already 2.5.19 in this snapshot), `HANDOFF_LOG.md`.
  - `electron/ai-edition/{transcript-proofread.ts,transcript-proofread.test.ts}` — tool-free batches, reply validation and provider tests.
  - `electron/native-bridge/services/aiEditionService.ts`, `electron/ipc/nativeBridge.ts`, `src/native/{contracts.ts,client.ts,browserShim.ts}` — credential resolution and bridge.
  - `src/components/ai-edition/{NewEditorShell.tsx,RightPanes.tsx,NewEditorShell.module.css,TranscriptPane.proofread.test.tsx}` — editing, review and queued writes.
  - `src/lib/ai-edition/document/{transcript.ts,transcriptProofread.ts,transcriptProofread.test.ts}`, `src/lib/ai-edition/store/{projectStore.ts,documentWriteAudit.test.ts}` — alignment, search, undo and audit.
  - `electron/stt/{transcriptionContract.ts,index.ts,index.test.ts}`, `src/i18n/locales/{en,zh-CN,ja-JP}/settings.json` — STT options and localized controls.
- **New Invariants / Do Not Regress** — Decrypt keys only in main. Deduplicate repeated asset words, filter replies by batch ID, discard stale reviews and seek in placement time. Commit accepted changes once with original asset word IDs. Hotwords must not restart Whisper.
- **Verification & Release** — Windows temporary v2.5.18 checkout with staging files, Node 22.22.1. Standalone Biome and CSS format passed, both typechecks and i18n passed, lint passed with 47 warnings. Vitest rerun passed (5,389 passed, 12 skipped) after two transient MCP bad-port failures. No native rebuild needed. Hot-update eligible. No CI or release.
- **Open Follow-ups** — Verify live speech and lyric accuracy with a configured endpoint and review layout in Windows Studio. Automated provider tests used mocks.

## [2026-12-24] v2.5.19 — Sentence proofreading, cross-word replacement and local STT hotwords
- **Agent / PR / Commit** — Codex · local staging snapshot, no PR
- **Summary & Why** — Edit timed sentences, navigate cross-word hits, replace or restore a lane in one undo step, and supply local terminology without restarting Whisper.
- **Files Changed**
  - `package.json`, `HANDOFF_LOG.md` — version and handoff.
  - `src/lib/ai-edition/document/{transcript.ts,transcriptProofread.ts,transcriptProofread.test.ts}` — shared joining, batch corrections, alignment, search and tests.
  - `src/lib/ai-edition/store/{projectStore.ts,documentWriteAudit.test.ts}` — save actions and gesture declarations.
  - `src/components/ai-edition/{NewEditorShell.tsx,RightPanes.tsx,NewEditorShell.module.css,TranscriptPane.proofread.test.tsx}` — queued writes, controls and UI tests.
  - `electron/stt/{transcriptionContract.ts,index.ts,index.test.ts}` — optional settings, prompt and server lifecycle.
  - `src/i18n/locales/{en,zh-CN,ja-JP}/settings.json` — matching labels.
- **New Invariants / Do Not Regress** — Keep word mode default. Seek in placement time, edit bare asset word IDs and retain original timing and ASR provenance. Preserve both transcript copies. Only skipVad changes restart the server. Auto detection receives the default prompt on the first chunk.
- **Verification & Release** — Applied this partial workspace to the v2.5.18 tag in a temporary Windows checkout with Node 22.22.1 / npm 10.9.4. Lint passed with 47 warnings, both typechecks and i18n passed, Vitest 5,375 passed / 12 skipped. Standalone Biome zero errors on included files (CSS and Markdown excluded by config). No native changes, CI, release or desktop smoke run.
- **Open Follow-ups** — Verify live recognition and Studio layout on Windows before shipping.

---

## [2026-12-24] v2.5.18 — Snip & Pin shortcuts, configurable pin gestures, guides, eyedropper and groups, Google 429 recovery, Snip controls and recording feedback
- **Agent / PR / Commit** — Codex · local snapshot, no PR
- **Summary & Why**
  - Add 贴图快捷操作（键鼠） for 调整透明度, 关闭贴图 and 重置贴图. Persist choices in snip.json and apply them when pins initialize. Reset restores original size and 100% opacity.
  - Persist four customizable shortcuts and roll back new global registrations on conflict or save failure. Empty group shortcuts disable the corresponding binding.
  - Hold G for crosshair guides or C for an 11×11 physical-pixel magnifier over the frozen capture. Click, Enter or Space copies HEX, with Shift for RGB.
  - Ctrl+F3 cycles session-only pin groups and starts a second group on first use with pins. Shift+F3 toggles the current group. The pin menu supports switching, moving, creating and closing groups of pins.
  - Recover from Google 429s via clients5, alternate single and MyMemory. Share compact icon-based translation controls across selection and detached pin, clean IPC errors and center reader controls.
  - Let 1/2 adjust every annotation size without an upper limit and remove the text drag ceiling. Add six quick colors beside a rainbow trigger for the existing palette. Make Copy the final primary action and reserve Cancel and Confirm for crop.
  - Prevent record ring flicker by interpolating three matching shadow layers. Fade the recording edge over 260 ms and stop the animation when idle.
- **Files Changed**
  - `src/components/launch/pinGestures.ts`, `src/components/launch/pinGestures.test.ts`, `src/components/launch/PinWindow.tsx`, `src/components/launch/SnipSelection.tsx`, `src/SnipWindow.tsx`, `src/SnipWindow.test.tsx`, `electron/snipCore.ts`, `electron/snips.ts`, `electron/snips.test.ts`, `HANDOFF_LOG.md` — gesture preferences, matching, event routing, reset and regression coverage.
  - `electron/snipCore.ts`, `electron/snips.ts`, `electron/snips.test.ts`, `src/SnipWindow.tsx` — settings, global registration, overlay IPC and pin windows.
  - `electron/pinGroups.ts`, `electron/pinGroups.test.ts`, `electron/snipComposite.ts`, `electron/snipComposite.test.ts` — group membership and visibility, mixed-DPI crop and BGRA to RGBA conversion.
  - `src/components/launch/SnipOverlay.tsx`, `src/components/launch/SnipInspector.tsx`, `src/components/launch/snipHotkeys.ts`, `src/components/launch/snipHotkeys.test.ts`, `src/components/launch/SnipOverlay.test.tsx`, `src/snip.css` — capture-phase key and pointer handling, guides, swatch, clipboard and feedback.
  - `electron/snipTranslation.ts`, `electron/snipTranslation.test.ts` — fallback and response handling.
  - `src/components/launch/SnipPicker.tsx`, `src/components/launch/SnipSelection.tsx`, `src/components/launch/SnipToolbar.tsx`, `src/snip.css` — reader UI, status toast, cursor cap, compact slider with live size, quick colors and actions.
  - `src/components/launch/useSnipInk.tsx` — text resizing and selected size readout.
  - `src/components/launch/HudControls.tsx`, `src/components/launch/LaunchWindow.module.css`, `src/components/launch/HudRecordButton.countdown.test.tsx` — record states and edge fade. Restored the missing test from the verification copy and replaced obsolete Tailwind assertions.
  - `src/components/launch/SnipSelection.test.ts`, `src/components/launch/SnipOverlay.test.tsx`, `src/components/launch/SnipToolbar.test.tsx`, `src/SnipWindow.test.tsx`, `src/components/launch/RegionPicker.test.tsx` — error cleanup, menu sizing, accessible controls, cursor limits, sizing, colors and crop actions. Restored the missing RegionPicker test from v2.5.17 before updating it.
  - `package.json`, `HANDOFF_LOG.md` — version and handoff.
- **New Invariants / Do Not Regress** — Default to Ctrl+wheel, double-click and middle click. Only plain wheel scales. Reset wins conflicts. Handle middle click once on pointer down. Keep group visibility gated on pin-ready, hide detached toolbars and restore without focus. Preserve closeAll across groups. Reset holds on blur, visibility change and capture replacement. Crop before reading bytes and pad monitor edges. Keep gtx first, primary 503 call counts, Google/MyMemory concurrency 6/4 and the unchanged snipUpgrade suite. Detached menus expand the window from 60 to 240 px. Clamp only slider visuals at 12/72 and cursor diameter at 120 px. Preserve press scales and suppress edge transitions during orientation changes and reduced motion.
- **Verification & Release** — Standalone Biome and CSS format clean. Overlaid snapshot changes on a temporary v2.5.17 source archive for complete Windows checks. Both TypeScript checks passed. Lint passed with VCS disabled (47 warnings elsewhere). After gesture changes, standalone Biome passed on all nine TS/TSX files. Full lint excluded three temporary benchmark artifacts. Vitest passed 5,352 with 12 skipped, including the unchanged snipUpgrade suite. Standalone Electron benchmark on a synthetic 4K NativeImage measured 0.122 ms p99 over 2,000 samples excluding IPC and rendering. Earlier Vite CSS module transformation passed. No native changes, CI, tag or release. Hot update expected.
- **Open Follow-ups** — Live service rate limits and Windows Electron visual behavior were not exercised.

## [2026-12-24] v2.5.17 — Liquid Glass UI, Recording Edge Flow-Light, small-box translation fix and translated screenshot export
- **Agent / PR / Commit**: Codex · local snapshot, no PR
- **Summary & Why**: Share Crystal (default) and Obsidian glass across HUD, device settings, picker, screenshot settings and snip/pin tools. Add local and cross-window sync, tinted controls, grouped tool indicators, a bottom action grid and a masked recording edge. Compact translations use a measured, scrollable glass card clear of the toolbar. Boxed phrases wrap into screen space. Copy, save or pin a themed PNG with committed ink, native-resolution overlays or a padded comparison/compact card. Short pins use the detached toolbar. Resized PNGs open at a fitted size.
- **Files Changed**: `src/SnipWindow.tsx`, `src/components/launch/HudControls.tsx`, `src/components/launch/HudDeviceSettings.quality.test.tsx`, `src/components/launch/HudDeviceSettings.tsx`, `src/components/launch/LaunchWindow.module.css`, `src/components/launch/LaunchWindow.tsx`, `src/components/launch/PinToolbarWindow.tsx`, `src/components/launch/SnipOverlay.tsx`, `src/components/launch/SnipToolbar.test.tsx`, `src/components/launch/SnipToolbar.tsx`, `src/components/launch/SourceSelector.module.css`, `src/components/launch/SourceSelector.tsx`, `src/i18n/locales/en/launch.json`, `src/i18n/locales/ja-JP/launch.json`, `src/i18n/locales/zh-CN/launch.json`, `src/lib/hudTheme.css`, `src/lib/hudTheme.test.ts`, `src/lib/hudTheme.ts`, `src/snip.css`, `package.json`, `electron/snipCore.ts`, `electron/snips.ts`, `src/components/launch/snipDrawing.ts`, `src/components/launch/useSnipInk.tsx`, `src/components/launch/SnipSelection.tsx`, `src/components/launch/SnipSelection.test.ts`, `src/components/launch/SnipOverlay.test.tsx`, `src/components/launch/snipTranslateExport.ts`, `src/components/launch/snipTranslateExport.test.ts`, `HANDOFF_LOG.md`.
- **New Invariants / Do Not Regress**: Keep HUD dimensions, FLIP, timing and hit targets unchanged. The edge stays inside the bar, disappears during orientation changes and stops moving under reduced motion. Theme storage is independent of the app icon. Preserve OCR clipping, 220×64 phrase and 260×96 document thresholds, the shared generation and existing IPC channels. Keep same-size pins at the selection.
- **Verification & Release**: Standalone Biome and CSS formatting passed. Snapshot npm lint passed with four warnings using the supplied config with VCS disabled. Focused Vitest passed 44 tests with temporary picker and geometry substitutes, skipping nine missing geometry checks. Strict ES2020 renderer/test check passed with temporary declarations. Headless Chromium generated six PNGs across both themes, including 840×497 for a 90×28 crop at 2×. Earlier HUD fixture matched original bounds across 24 combinations. No native rebuild, CI or release.
- **Open Follow-ups**: Both project tsconfigs are absent. Snapshot npm test passed 18 tests in two suites, seven suites blocked by missing imports including SnipPicker, snipGeometry and regionIntersection. Recheck in full checkout and smoke-test Windows Electron clipboard, save, pin sizing, HUD flips and recording collapse.

## [2026-12-22] v2.5.16 — Guard missing Electron shortcut APIs
- **Agent / PR / Commit**: Codex · local snapshot
- **Summary & Why**: Support partial Electron mocks and use the shared rename fallback for ICO extraction.
- **Files Changed**: `electron/app-icon.ts`, `electron/app-icon.test.ts` (missing shell regression), `HANDOFF_LOG.md`.
- **New Invariants / Do Not Regress**: Check for the shell export before reading it. Skip shortcut updates if either method is absent.
- **Verification & Release**: Standalone Biome passed both files. No native rebuild needed for this change. No CI or release.
- **Open Follow-ups**: Run lint, both typechecks and Vitest in the full checkout. This snapshot lacks npm, npx and dependencies.

## 2026-12-22 — v2.5.16
- **Agent / PR / Commit**: Codex · staged files only, no PR or commit.
- **Summary & Why**: Skip the separate freeze process's overlay during window snapping, paint the veil before revealing it, and refresh Windows shortcuts and cached icons after style changes and installation.
- **Files Changed**:
  - `electron/native/wgc-capture/src/cursor-sampler.cpp`, `electron/native/wgc-capture/CMakeLists.txt` — filter overlays and shell windows, use DWM frame bounds and link dwmapi.
  - `crates/snip-gdi.rs`, `electron/gdi.ts` — disable transitions, notify Explorer and share packaged/dev helper lookup.
  - `electron/snips.ts`, `electron/snips.test.ts` — show inactive at zero opacity, reveal after paint or timeout, reset before hide and test ordering.
  - `electron/app-icon.ts`, `electron/app-icon.test.ts`, `electron/main.ts`, `electron/windows.ts` — extract the supplied ICOs, update windows and verified shortcuts, refresh Explorer and test failures.
  - `build/installer.nsh`, `electron-builder.json5`, `package.json`, `HANDOFF_LOG.md` — install hook, version and handoff.
- **New Invariants / Do Not Regress**: Preserve warmed bounds and focus only on reveal. Keep shortcut icons outside ASAR and update only existing links targeting Openscreen.exe.
- **Verification & Release**: Standalone Biome passed for seven TS files and package.json, plus a JSONC copy of builder config with formatting disabled. Rust 2021 optimized build passed with warnings denied. MSVC C++20 /W4 /WX object compilation passed with temporary declarations for missing dpi_awareness.h and realtime_scheduling.h. No linked sampler, CI, tag or release. Full NSIS required. Whisper unchanged.
- **Open Follow-ups**: Staging lacks npm/npx, dependencies, TS configs and the full app. Run repo lint, both typechecks, Vitest, native rebuild and Windows snip and installer/icon smoke tests in the full checkout before release.

## [2026-12-21] v2.5.15 — Use supported locales in five UI tests
- **Agent / PR / Commit**: Codex · PR #32 · local snapshot
- **Summary & Why**: Replaced dropped Arabic, French and Russian fixtures with zh-CN catalog text for toolbar readouts, welcome copy, AI settings, audio reset and clip counts.
- **Files Changed**: `src/components/launch/NotesToolbar.test.tsx`, `src/components/ai-edition/ChatWelcome.test.tsx`, `src/components/ai-edition/ProviderSettings.test.tsx`, `src/components/ai-edition/RightPanes.audioTrack.test.tsx`, `src/components/ai-edition/RightPanes.composition.test.tsx`, `HANDOFF_LOG.md`.
- **New Invariants / Do Not Regress**: Preserve spaces before Chinese pixel units and 个片段. English still checks singular and plural.
- **Verification & Release**: Standalone Biome passed all five files. Verified zh-CN Intl formatting for 40 and 16. No native changes or release.
- **Open Follow-ups**: Run lint, both TypeScript checks and Vitest in the full checkout or CI. This snapshot lacks npm, npx, dependencies and application sources.

## 2026-12-21 — v2.5.15
- **Codex follow-up to PR #32** (staged locally) — Assert exactly one initial desktop resize in `electron/snips.test.ts` so a second resize in `begin()` still fails. Trim UI locales and add Japanese update progress text.
- **UI invariant** — Maintain only `en`, `ja-JP` and `zh-CN` for the app UI. Keep transcription, caption translation and snip translation language lists independent.
- **Follow-up files** — `src/i18n/{config,loader}.ts`, `electron/i18n.ts`, `electron-builder.json5`, `scripts/i18n-check.mjs`, `src/i18n/__tests__/{tutorialHelpTranslations,tooltipCopy}.test.ts`, `src/components/ai-edition/RightPanes.i18n.test.tsx`, `src/components/launch/UpdateProgressWindow.tsx`, `electron/snips.test.ts`, `HANDOFF_LOG.md`. The 12 other locale folders were already removed.
- **Follow-up verification** — Standalone Biome passed on nine code files and a JSONC copy of the builder config. Both packaging lists match the checker. All 583 keys per locale across common, launch and settings align, and all 25 pane labels match. Run `npm run i18n:check` and the checks below in the full checkout. This snapshot lacks Node, `scripts/macos-floor.mjs` and four namespaces per locale. No new CI run or release.
- **Agent / PR / Commit**: Codex · staged partial checkout · no PR or tag
- **Summary & Why**: Default to Liquid Glass and preserve Classic. Refresh open windows, tray and update marks on selection. Add Launch at Login after About and keep diagnostics in Help. Prevent a bright first snip frame.
- **Files Changed**:
  - `electron/{app-icon.ts,app-icon.test.ts,main.ts,windows.ts,preload.ts,electron-env.d.ts}` — atomic preference, tray, window icons and IPC.
  - `electron/{snipCore.ts,snips.ts,snips.test.ts}` — settings icon, paint acknowledgement and reveal tests.
  - `src/components/launch/{HudDeviceSettings,HudDeviceSettings.quality.test,LaunchWindow,UpdateProgressWindow,SnipOverlay,SnipOverlay.test}.tsx` — switcher, live marks and warm veil with tests.
  - `src/i18n/locales/{en,ja-JP,zh-CN}/{common,launch}.json` — four labels per retained locale.
  - `package.json`, `HANDOFF_LOG.md` — version and handoff.
  - Pre-staged assets: `icons/icons/win/icon.ico`, `icons/icons/png/{16x16,24x24,32x32,48x48,64x64,128x128,256x256,512x512,1024x1024}.png`, `public/openscreen{,-classic}.png`, `src/assets/openscreen-mark{,-classic}.png`.
- **New Invariants / Do Not Regress**: Keep the hidden veil dimmed. Skip unchanged bounds and reveal once per matching generation after two animation frames or 120 ms. Preserve Pin shadow and recording tray indicator.
- **Verification & Release**: Standalone Biome and direct locale key checks passed. No native source change or whisper rebuild. The changed `icons/icons/win/icon.ico` requires a one-time full NSIS update for the embedded EXE icon. Runtime switching needs no reinstall.
- **Open Follow-ups**: npm, npx, project configs and dependencies are absent here. Run lint, both type checks, Vitest, Windows smoke tests and CI in the full checkout before publishing.

## 2026-12-19 — v2.5.14 Windows HUD pivot follow-up
- **Agent / PR / Commit**: Codex · PR #31 · local partial checkout
- **Summary & Why**: Resolve instant expansion from the original top before sending content. Stop disconnected test observers from measuring a horizontal bar as vertical on round two.
- **Files Changed**:
  - `src/components/launch/LaunchWindow.tsx` — consume the pending top once at first positive vertical measurement.
  - `src/components/launch/LaunchWindow.test.tsx` — unregister disconnected callbacks and assert first vertical IPC geometry each round.
  - `HANDOFF_LOG.md` — record diagnosis and checks.
- **New Invariants / Do Not Regress**: Keep CSS and first content rect aligned without resizing the HWND. Preserve the pivot separately from the height cache.
- **Verification & Release**: Standalone Biome passed both files. No npm/npx, dependencies or TypeScript configs in this workspace. No native rebuild needed. No release.
- **Open Follow-ups**: Rerun full lint, both typechecks, Vitest and PR CI in a full checkout.

---

## 2026-12-19 — v2.5.14
- **Agent / PR / Commit**: Codex · staged files only
- **Summary & Why**: Restore downward Windows HUD expansion and preserve the pivot across round trips. Let editors re-transcribe a populated lane with current speech settings.
- **Files Changed**:
  - `src/components/launch/LaunchWindow.tsx`, `src/components/launch/LaunchWindow.test.tsx` — reserve 608 px below, track height and pivot, test both directions twice.
  - `src/lib/ai-edition/store/transcriptionStore.ts`, `src/lib/ai-edition/store/transcriptionStore.test.ts` — request each existing asset once, skipping confirmed no-audio.
  - `src/components/ai-edition/NewEditorShell.tsx`, `src/components/ai-edition/RightPanes.tsx`, `src/components/ai-edition/TranscriptPane.gating.test.tsx` — wire the lane action and test busy gating.
  - `src/i18n/locales/{ar,cs,de,en,es,fr,it,ja-JP,ko-KR,pt-BR,ru,tr,vi,zh-CN,zh-TW}/settings.json` — action and tooltip.
  - `package.json`, `HANDOFF_LOG.md` — version and handoff.
- **New Invariants / Do Not Regress**: Keep one HWND with zero bounds changes. Mirror the expansion pivot until collapse or drag. Correct the first instant flip for measured height.
- **Verification & Release**: Standalone Biome 2.4.12 and 15 locale key checks passed. npm/npx unavailable in this partial workspace. No native rebuild needed. Hot-update eligible. CI and release pending.
- **Open Follow-ups**: Run repository lint, both typechecks and Vitest in a full checkout. Verify both motion modes on Windows before release.

---

## [2026-12-19] v2.5.13 — Windows hot-update applier
- Upgraded `UpdateProgressWindow` with a moving indeterminate sweep, staged 0–85–96–100% progress and live text logs. It stays open through `before-quit` cleanup.
- Replaced PowerShell with the installed Electron executable running CommonJS via `ELECTRON_RUN_AS_NODE=1` and `process.noAsar = true`. This avoids the Windows 11 `DETACHED_PROCESS` silent exit and Defender AMSI `Trojan:PowerShell/Powdow` false positive.
- Both handoffs pass Node mode to the applier. Clear it before GUI relaunch. A 30-second parent timeout preserves staging and logs the failure without launching a second copy.
- Checked file swaps, rollback, timeout and handoffs in an isolated Node harness. Live Windows UAC and GUI relaunch remain unverified here.

---

## [2026-12-19] v2.5.12 — Windows HUD drag handle and transcription settings
- **Agent / PR / Commit**: Codex · staged changes
- **Summary & Why**:
  - Reserve 660 px plus edge clearance and clamp both Windows orientation paths to keep the grip reachable.
  - Allow full-audio transcription for singing and BGM. Prompt Chinese chunks in Simplified Chinese after language resolution unless the caller supplied a prompt.
- **Files Changed**:
  - `src/components/launch/{LaunchWindow,HudControls,HudDeviceSettings}.tsx` and both launch tests — geometry, grip, VAD selector and coverage.
  - `electron/stt/{index,index.test,transcriptionContract}.ts`, `electron/preload.ts` — settings, server lifecycle, prompt and tests.
  - `src/i18n/locales/{en,zh-CN}/launch.json`, `package.json`, `HANDOFF_LOG.md` — labels and release metadata.
- **New Invariants / Do Not Regress**:
  - Filtering defaults on. Changing modes cancels active transcription and stops the helper for a fresh start. Keep auto detection unprompted on the first chunk.
- **Verification & Release**:
  - Node smoke checks passed for settings, mocked STT, prompts, HUD bounds and JSON. No native edits. Target Windows x64 hot-update from v2.5.11.
- **Open Follow-ups**: Run Vitest, typecheck and Biome in the full checkout. Verify Windows flips, singing transcription and matching `runtimeHash` before publishing.

---

## [2026-12-19] v2.5.11 — Local Whisper `large-v3-turbo-q5_0`, HUD Tooltip Fixes & Record Press Feedback
- **Agent / PR / Commit**: Antigravity + Codex (`gpt-6.3-astra · medium`) · PR #28 · `38e26c46f0b40a2aa8382b7a2f27a580031aea30`
- **Summary & Why**:
  - Replaced low-accuracy `ggml-small-q8_0.bin` directly with pinned `ggml-large-v3-turbo-q5_0.bin` (574 MB, SHA-256 `394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2`), kept in user's `stt-models/whisper-ggml/` directory (NOT bundled in NSIS installer), with automatic `hf-mirror.com` fallback on network/5xx/stall errors and automatic cleanup of legacy `ggml-small-q8_0.bin` after verified download.
  - Updated native `whisper-stt-server.exe` to auto-detect `dtw_aheads_preset` from model filename (`WHISPER_AHEADS_LARGE_V3_TURBO`, etc.) instead of hardcoding `WHISPER_AHEADS_SMALL`.
  - Fixed double hover tooltips (removed duplicate native `title=` on Recordings Folder / Region / Snip buttons) and fixed click-triggered extra tooltip pop / placement jump in `HudTooltip` + `TooltipContent`.
  - Added tactile `:active` scale + halo press feedback on `HudRecordButton` (and HUD secondary buttons) while preserving unscaled layout geometry in `recordFrame()`.
- **Files Changed**:
  - `electron/native/whisper-stt/src/main.cpp` — auto-detect `dtw_aheads_preset` from model filename + log `dtw_preset=...`.
  - `electron/stt/modelManager.ts`, `modelManager.test.ts`, `index.ts`, `index.test.ts` — switched to `ggml-large-v3-turbo-q5_0.bin`, added `hf-mirror.com` fallback, legacy `small-q8_0` cleanup.
  - `src/components/ui/tooltip.tsx` — forwarded `onPointerDownCapture` / `onPointerLeave`, added `pointer-events-none` on `TooltipContent`.
  - `src/components/launch/HudControls.tsx`, `HudRecordButton.countdown.test.tsx`, `LaunchWindow.tsx`, `LaunchWindow.test.tsx` — removed duplicate `title=`, fixed `HudTooltip` click suppression & close placement, added record button press feedback & unscaled `recordFrame()`.
  - `package.json` — bumped to `2.5.11`.
- **New Invariants / Do Not Regress**:
  - Never put native `title=` attributes on buttons wrapped in `<HudTooltip>` / `<Tooltip>`.
  - Never reset `placement` to `undefined` on tooltip close in `HudTooltip` (causes exit jump).
  - Keep `recordFrame()` normalizing scaled bounds via `offsetWidth` × `offsetHeight` so `active:scale-[0.88]` never breaks `glideRecord`.
- **Verification & Release**:
  - CI 6/6 green; `Build whisper-stt binaries` (`run 50486286006`) succeeded and updated `whisper-stt-win32-x64.zip` before tagging.
  - `Build Windows x64` (`run 50487256679`) succeeded; Release `v2.5.11` live (`https://github.com/daily233/openscreen-work/releases/tag/v2.5.11`), `runtimeHash = 2c67cc51165810ffe1bead0db7b281c7d16dffe0353331b93aada4cc10338fd7` (one-time full NSIS update due to `main.cpp` change; future JS/TS/CSS releases resume ~4 MB hot-updates).
- **Open Follow-ups**: None.

## [2026-12-19] v2.5.10 — Zero-`setBounds` Windows HUD Orientation Flip & Deterministic `runtimeHash`
- **Agent / PR / Commit**: Antigravity + Codex · PR #27 · `6fc33f7b41f2eb31689f3cd6c6e3713b5791ddf8`
- **Summary & Why**:
  - Eliminated Windows HUD Horz ↔ Vert toggle jumping by unifying the transparent overlay dimensions and updating `--hud-bar-bottom` + `setHudOverlayContent(rect, true)` in place with zero `win.setBounds()` calls.
  - Made `scripts/after-pack.cjs` compute `runtimeHash` from deterministic repo source inputs (instead of timestamp-polluted compiled binaries), verified identical across separate CI runners so pure JS/TS/CSS releases reliably trigger ~4 MB hot-updates.
- **New Invariants / Do Not Regress**:
  - Do not reintroduce `win.setBounds()` during Windows HUD orientation toggle.
  - Keep `computeWindowsRuntimeHash` in `scripts/after-pack.cjs` hashing deterministic source inputs.

## [2026-12-19] v2.5.8–v2.5.9 — Hot-Updater, Frameless Snip Settings, F3 Smart Pin, Google Translate, Dynamic Brush Cursor & Edge Docking
- **Agent / PR / Commit**: Antigravity + Codex · PR #25 (`f1ee52c`), PR #26 (`5c1b56c`)
- **Summary & Why**:
  - Added content-based `app.asar` hot-updater (`electron/hot-updater.ts`) + Obsidian frosted centered Update Progress window (`UpdateProgressWindow.tsx`).
  - Redesigned Screenshot Settings into frameless Obsidian glass; upgraded F3 Pin to pin active selection / clipboard image / rendered clipboard text card with native Windows DWM shadow (`transparent: false, hasShadow: true`, `show: false` + `pin-ready`).
  - Added explicit `Google 翻译` (`google`) engine alongside `fast` and `ai`; added dynamic dual-ring circle cursor for brush/highlight/eraser; locked HUD edge docking by orientation (horizontal docks top/bottom only, vertical docks left/right only) with smooth collapse/expand CSS transitions.
