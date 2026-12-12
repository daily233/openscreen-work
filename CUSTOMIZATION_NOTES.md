# OpenScreen 2.2.2 源码重建 + 功能改造

原版安装在 `D:\Openscreen`（Electron 打包版，`resources\app.asar` 里只有压缩产物、没有源码）。
这里是上游 `getopenscreen/openscreen` **v2.2.2** tag（commit `d7adf05`）的源码，已装依赖、已构建，
并在其上做了多轮改造（下表为第一轮，文末「追加改造」为后续几轮）。

## 本次实现的改造

| 需求 | 实现方式 | 主要文件 |
| --- | --- | --- |
| 记住程序位置 | HUD 拖动结束后把「录制条矩形」写入 `userData/hud-placement.json`，下次启动按它创建窗口；换显示器/显示器拔掉会夹到最近的可用工作区 | `electron/hudWindowPlacement.ts`（新）、`electron/windows.ts` |
| 贴边吸附 | 拖动时录制条靠近工作区任一边 16px 内自动吸附（左右/上下独立判定，角落同时生效）；吸附作用于「条」而非「透明大窗口」 | `electron/hudWindowPlacement.ts`、`electron/hudWindowBounds.ts` |
| 打开录屏文件夹按钮 | HUD 控制条新增文件夹图标，点开系统文件管理器定位到当前录屏目录 | `src/components/launch/HudControls.tsx`、`LaunchWindow.tsx` |
| 更多更小的编码格式 | 导出对话框新增 **H.265** 选项（原生管线本来就有 H265，只是上层没暴露），H.264 仍为默认 | `src/components/ai-edition/ExportDialog.tsx` |
| 自定义录屏帧数 | 设备设置面板新增 **30 / 60 帧** 选择，持久化到录制偏好，Windows/macOS/Linux 与浏览器采集路径全部生效 | `src/lib/recordingFps.ts`（新）、`electron/app-settings.ts`、`electron/ipc/handlers.ts`、`src/hooks/useScreenRecorder.ts`、`HudDeviceSettings.tsx` |
| MP3 等音频格式 | 导出对话框新增 **音频** 格式（MP3 / M4A / WAV / FLAC）：先用原生合成器渲染一个临时 MP4，再用随包的 ffmpeg 抽音轨，最后删除临时文件 | `src/lib/exporter/audioFormats.ts`（新）、`electron/media/audioExport.ts`（新）、`handlers.ts`、`preload.ts`、`ExportDialog.tsx` |
| 录制时可选音频副本 | HUD 设备设置新增 **录音文件：不保存 / WAV / MP3**。选好后每次录制结束都会在视频旁边落一个同名音频（麦克风+系统音频混好的那条）：WAV 无损但大（40 分钟约 450 MB），MP3 约小三十分之一。**四条最终落盘路径都挂了钩子**（浏览器、Windows 原生 WGC、macOS SCK、Linux），失败不影响录制本身，并在编辑器里弹 toast 告知成功/失败 | `src/lib/recordingAudioFormat.ts`（新）、`electron/app-settings.ts`、`handlers.ts`（`storeRecordedSessionFiles` + 三个 `stop-native-*` 处理器）、`preload.ts`、`NewEditorShell.tsx`、`HudDeviceSettings.tsx` |
| 去掉检测更新 | 新增 `UPDATES_DISABLED` 单一开关：菜单/托盘/HUD 徽标/编辑器菜单全部不再出现"检查更新"，后台定时检查不再启动，也不会去 GitHub 拉 release（避免官方安装包覆盖改造版） | `electron/updates-disabled.ts`（新）、`install-channel.ts`、`background-update.ts`、`main.ts` |
| 录制窗口高亮边框（不入镜，选中即跟随） | 独立的透明、点击穿透、不可聚焦、`floating` 层级覆盖窗，只画一圈绿框；`setContentProtection(true)` 保证不被 WGC 捕获。矩形由**常驻低频 cursor-sampler**（180ms）持续上报——选中窗口或启动时恢复的"记住的窗口"都会立刻附着并跟随移动/缩放；开录后由录制采样流接管，选择器打开/HUD 隐藏/HUD 关闭时自动收起。诊断日志在 `%APPDATA%\openscreen\window-highlight.log` | `electron/windowHighlight.ts`（新）、`electron/windowBoundsWatcher.ts`（新）、`src/components/launch/WindowHighlight.tsx`（新）、`handlers.ts`、`windows.ts`、`LaunchWindow.tsx` |
| 倒计时跟随录制窗口 | 倒计时覆盖窗按高亮框的中心定位（窗口内居中），而不是整屏居中 | `handlers.ts`（`countdown-overlay-show`）、`windowHighlight.ts` |
| 录完不再自动开工作室 | 保存后停在录制条，弹出「录制已保存」面板：打开工作室 / 打开文件夹 / 完成；三个动作都不改录制内容 | `useScreenRecorder.ts`（`lastSavedTake`）、`HudControls.tsx`（`HudTakeReadyNotice`）、`LaunchWindow.tsx` |
| 录制按钮即时反馈 + 录制条置前 | 点击瞬间按钮变红环脉冲 + spinner（约 2 秒或直到真正开录），同时通过 `hud-bring-to-front` 把录制条 `show/moveTop/focus` | `HudControls.tsx`、`LaunchWindow.tsx`、`main.ts`（IPC）、`preload.ts` |

配套：新增 14 条 i18n 文案 ×15 语言（`i18n:check` 通过）；新增 19 个单元测试（位置/吸附/音频参数）。

## 验证状态

- `tsc --noEmit`（应用 + 测试配置）**零错误**
- 相关单测：`hudWindowPlacement` 15、`audioExport` 7（含 `wavSiblingPath`）、`hudWindowBounds` 25、
  `app-settings` 11、`install-channel`（改造后断言"任何渠道都不提供更新检查"）、
  `background-update`（断言不再启动定时器）、`HudDeviceSettings` / `useScreenRecorder` / `recordingPrefs` 合计 **100+ passed**
- `npm run i18n:check`：**PASSED**（15 语言键结构一致，977 个字面量键全部可解析）
- WAV 转换用真实录制（`D:\录屏\11.mp4`，40 分 37 秒）跑过随包 ffmpeg 的同一条命令：
  输出 `pcm_s16le 48 kHz stereo`，与代码里的参数一致；MP3 用同一条 `libmp3lame -q:a 2` 命令
  在合成音源上冒烟通过（30 秒 → 142.8 KB）
- 构建产物条目数正常，新特征串（`recordingAudioFormat` 等）在主进程与渲染层包中都能检索到

**没有验证的**：GUI 实际运行。这个 harness 的受限令牌 / job object 让 Chromium 在初始化阶段直接
`0x80000003`（CHECK 中止），连最小 Electron 示例都起不来，与本项目无关。所以下面每一项都需要你点一遍。

## 请这样验收

1. 先**完全退出**正在运行的 `D:\Openscreen`（托盘图标 → Quit）。
2. 双击 `build-out\runtime\Openscreen.exe`（免安装试跑；与正式版共用 `%APPDATA%\openscreen`）。
3. 逐项确认：
   - 把录制条拖到屏幕左侧/顶部，松手应吸附贴边；关掉再开，位置应记住。
   - 录制条上点文件夹图标，应打开录屏目录。
   - 点齿轮 → 面板里选 **30 帧**，录一小段，文件帧率应为 30；重启后设置仍在。
   - 编辑器 → 导出 → MP4，选 **H.265**，导出成功且体积明显小于 H.264。
   - 导出 → **音频** → 选 MP3，导出后目录里只有 `.mp3`，不应残留 `.openscreen-tmp.mp4`。
4. 满意后 `install.cmd` 装进 `D:\Openscreen`（自动备份原 asar，`.\install.ps1 -Rollback` 可回滚）。

## 目录

| 路径 | 说明 |
| --- | --- |
| `src\openscreen-2.2.2\` | 完整源码（已 `npm ci`，含本次改动） |
| `build-out\app.asar` | 构建产物，可直接替换原版 |
| `build-out\runtime\` | 原版目录 + 新 asar 的可运行副本（567 MB） |
| `rebuild.cmd` / `rebuild.ps1` | 一键重建（清空旧产物 → tsc → vite build → 打包 asar → 替换到 runtime） |
| `install.cmd` / `install.ps1` | 安装到 `D:\Openscreen` 或 `-Rollback` 回滚 |
| `npm\` | 引导用的 npm 10.9.4（本机无全局 node/npm） |
| `asar.mjs` / `pack-asar.mjs` / `assemble.mjs` | asar 解包、打包、按 electron-builder 规则组装 |

## 改代码 → 生效

1. 改 `src\`（界面）或 `electron\`（主进程）或 `src\i18n\locales\<locale>\*.json`（文案）
2. 双击 `rebuild.cmd`
3. 试跑 `build-out\runtime\Openscreen.exe`，满意再 `install.cmd`

> 构建必须在能起子进程管道的环境里跑（DSH 里要求 `danger-full-access`，否则 esbuild `spawn EPERM`）。
> `rebuild.ps1` 已处理四个坑：`node` 不在 PATH、npm 缓存被沙箱拦、esbuild 清理 `%TEMP%` 被拦、
> `vite-plugin-electron` 不清理旧 `dist-electron`（会让 asar 里堆积多份 4 MB 的主进程包）。

## 已知限制 / 取舍

- 原生二进制：`compositor_view.node` 已从源码重编（光标可从数据流读取）；`wgc-capture.exe` 与
  `cursor-sampler.exe` 也在早前几轮按需重编过（码率自适应 / `--window-at`）。其余（ffmpeg DLL、whisper、onnx）
  沿用官方产物。各原生文件的原版都留了 `.bak-*` 备份。
- **H.265** 是上游有意不暴露的选项（注释理由：Linux 上纯软件、部分播放器打不开）。这里按你的要求
  在 Windows 构建上放开了，默认仍是 H.264。
- **音频导出**走「MP4 → ffmpeg 抽轨」两段式：不支持只导出某几段音轨的场景，时长与画面完全一致；
  依赖随包 `ffmpeg-shared.exe`（LGPL，含 libmp3lame / aac / flac）。
- 非中英语言的新文案暂用英文原文兜底（`i18n:check` 只要求键结构一致）。
- 与原版共用同一个 `%APPDATA%\openscreen`：原版开着时新实例会因单实例锁静默退出。

## 追加改造（第二轮之后）

| 需求 | 实现方式 | 主要文件 |
| --- | --- | --- |
| 码率随像素自适应 | 原来按 `w*h` 三档硬编码（4K 45 Mbps / 2K 28 / 其余 18），454×822 也会给 16 Mbps。改为 `0.07 bit/px/帧`（软编 0.11），钳在 2–60 Mbps；同样录制实测 19 Mbps | `electron/native/wgc-capture/src/capture_bitrate.h`（新）、`main.cpp` |
| 区域框选录制 | 全桌面框选层 + 8 个手柄，按交集夹取到单屏后把 `cropX/cropY/cropWidth/cropHeight` 传给 `wgc-capture.exe`，D3D 拷贝阶段按偏移裁切，编码器直接吃裁剪尺寸（不是录完再裁） | `electron/regionPicker.ts`（新）、`src/components/launch/RegionPicker.tsx`（新）、`crates` 无关，`wgc-capture/src/mf_encoder.cpp` |
| 框选时自动识别窗口 | `cursor-sampler.exe --window-at <overlayHwnd>` 从 stdin 读坐标，按 Z 序找到光标下的其他进程窗口并返回其矩形，帧选层自动吸附 | `electron/regionWindowProbe.ts`（新）、`native-bridge/cursor/.../windowsNativeRecordingSession.ts` |
| 高亮框单一状态机 | `none / window / region` 三态：框选后跟随鼠标的窗口感应必须让位（否则框会被窗口矩形顶掉），开录时窗口跟随交给录制采样流 | `electron/windowHighlight.ts`、`windowBoundsWatcher.ts` |
| 光标/会话数据不再落文件（ADS） | 光标遥测写进 `<video>:openscreen.cursor`，会话清单写进 `<video>:openscreen.session`，录屏目录只剩 mp4/mp3。复制/移动视频时数据跟着走，删视频数据一起没 | `electron/media/cursorSidecarStore.ts`（新）、`sessionManifestStore.ts`（新）、`handlers.ts`、`main.ts` |
| 合成器从流里读光标 | Rust 合成器原来自己拼 `<video>.cursor.json` 路径，文件搬进流后光标和自动缩放全部失效。`cursor.rs` 新增 `read_sidecar()`：先按原路径找，`NotFound` 且以 `.cursor.json` 结尾时改读 `:openscreen.cursor` 流。实时预览、导出、napi 入口共用 `CursorTrack::load`，一处覆盖三处 | `crates/compositor/src/cursor.rs`、`crates/compositor/src/live.rs`（未改，路径生成仍在） |
| 录完不撤绿框 | 停止录制时不再 `setArmedRegion(null)`，同一块区域可以连续录；换窗口或重新框选才清 | `electron/ipc/handlers.ts` |
| 录制按钮动画 | 去掉整键 `animate-pulse`，改为常亮红底 + 外发光 + `cursor-progress`，spinner 保留；`starting` 覆盖整个倒计时（新增 `countdownActive`），不再两秒后掉回待机外观 | `HudControls.tsx`、`useScreenRecorder.ts`、`LaunchWindow.tsx` |
| 工作室关窗回 HUD | 编辑器 `closed` 时 `showMainWindow()`，不依赖 `window-all-closed`（隐藏的高亮窗/倒计时窗让它永不触发） | `electron/main.ts` |

原生重编环境（本机已具备，用于以后改 addon）：

```
rustup 1.100.1 / cargo 1.100.1      %USERPROFILE%\.cargo\bin
VS Build Tools 2022 + Win SDK 26100  C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools
CMake 3.31.6（VS 自带，构建 wgc-capture 时要设 CMAKE_EXE）
ffmpeg 开发包（LGPL shared）          src\openscreen-2.2.2\crates\thirdparty\ffmpeg-n8.1.2-win64-lgpl-shared
libclang（bindgen）                  需重新下载解压，见下
```

重编 addon：`cargo build -p compositor-view-napi --release`（产物自动复制到 `electron/native/bin/win32-x64/compositor_view.node`）；
跑 Rust 测试必须把 `crates\thirdparty\ffmpeg-n8.1.2-win64-lgpl-shared\bin` 加进 `PATH`，否则测试二进制报 `STATUS_DLL_NOT_FOUND`。
