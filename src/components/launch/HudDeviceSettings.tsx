import { Check, FolderOpen, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import type { HudUpdateStatus } from "../../../electron/background-update";
import { useAudioLevelMeter } from "../../hooks/useAudioLevelMeter";
import type { CameraDevice } from "../../hooks/useCameraDevices";
import { useCameraPreviewStream } from "../../hooks/useCameraPreviewStream";
import type { MicrophoneDevice } from "../../hooks/useMicrophoneDevices";
import { WEBCAM_QUALITY_IDS, type WebcamQualityId } from "../../hooks/webcamCaptureTarget";
import type { HudTheme } from "../../lib/hudTheme";
import type { RecordingAudioFormat } from "../../lib/recordingAudioFormat";
import { CAPTURE_FRAME_RATES, type CaptureFps } from "../../lib/recordingFps";
import { formatBytes } from "../../utils/formatBytes";
import { Tooltip } from "../ui/tooltip";
import { GlassSelect } from "./GlassSelect";
import styles from "./LaunchWindow.module.css";

const LEVEL_SEGMENTS = 12;
const LEVEL_SEGMENT_KEYS = Array.from({ length: LEVEL_SEGMENTS }, (_, i) => `segment-${i}`);

export interface HudDeviceSettingsLabels {
	title: string;
	folder?: string;
	screenshot?: string;
	updateStatus?: {
		checking: string;
		downloading: string;
		current: string;
		ready: string;
		checkError: string;
		downloadError: string;
		retry: string;
	};
	update?: string;
	apply?: boolean;
	close: string;
	microphone: string;
	camera: string;
	micLevel: string;
	micHint: string;
	noMicrophones: string;
	searching: string;
	noCameras: string;
	cameraUnavailable: string;
	preview: string;
	previewUnavailable: string;
	about: string;
	cameraQuality: string;
	cameraQualityOptions: Record<WebcamQualityId, string>;
	captureFps: string;
	windowAudioOnly?: string;
	windowAudioOnlyWindow?: string;
	windowAudioOnlyAll?: string;
	windowAudioOnlyHint?: string;
	captureFpsOptions: Record<CaptureFps, string>;
	hudTheme?: string;
	hudThemeGlassLight?: string;
	hudThemeGlassDark?: string;
	appIcon?: string;
	appIconGlass?: string;
	appIconClassic?: string;
	sttVad?: string;
	sttVadFilter?: string;
	sttVadSkip?: string;
	sttVadHint?: string;
	recordingAudioFormat: string;
	recordingAudioFormatOptions: Record<RecordingAudioFormat, string>;
}

/** Segmented input-level bar, driven by the live analyser. */
const LevelMeter = memo(function LevelMeter({ level }: { level: number }) {
	const lit = Math.round((Math.min(100, Math.max(0, level)) / 100) * LEVEL_SEGMENTS);
	return (
		<div className={styles.levelMeter} role="meter" aria-valuenow={Math.round(level)}>
			{LEVEL_SEGMENT_KEYS.map((key, index) => (
				<span
					key={key}
					className={`${styles.levelSegment} ${index < lit ? styles.levelSegmentOn : ""}`}
				/>
			))}
		</div>
	);
});

function CameraPreview({
	stream,
	error,
	unavailableLabel,
}: {
	stream: MediaStream | null;
	error: string | null;
	unavailableLabel: string;
}) {
	const videoRef = useRef<HTMLVideoElement | null>(null);

	useEffect(() => {
		const video = videoRef.current;
		if (!video) return;
		video.srcObject = stream;
		return () => {
			video.srcObject = null;
		};
	}, [stream]);

	if (error || !stream) {
		return (
			<div className={styles.cameraPreview}>
				<span className={styles.cameraPreviewFallback}>{error ? unavailableLabel : ""}</span>
			</div>
		);
	}

	// No <track>: this is a live self-view with no audio and nothing to caption.
	return <video ref={videoRef} className={styles.cameraPreview} autoPlay muted playsInline />;
}

/**
 * Device selection *and* verification in one place.
 *
 * Picking a device here never turns anything on: the HUD's mic and camera
 * buttons are plain on/off toggles that use whatever is selected here, which is
 * what separates "choose my hardware" from "start capturing it". While this
 * panel is open it holds its own preview stream and analyser so the user can
 * confirm the device actually works before recording — those are torn down with
 * the panel and are entirely separate from the recorder's capture streams.
 */
export const HudDeviceSettings = memo(function HudDeviceSettings({
	cameraToggle,
	language,
	onOpenFolder,
	showMicrophone,
	micDevices,
	cameraDevices,
	activeMicId,
	activeCameraId,
	cameraLoading,
	cameraError,
	labels,
	versionLabel,
	cameraQuality,
	onSelectCameraQuality,
	captureFps,
	windowAudioOnlyEnabled,
	onSelectWindowAudioOnly,
	onSelectCaptureFps,
	recordingAudioFormat,
	onSelectRecordingAudioFormat,
	hudTheme,
	onSelectHudTheme,
	appIconStyle,
	onSelectAppIconStyle,
	skipSttVad,
	onSelectSkipSttVad,
	onSelectMic,
	onSelectCamera,
	onClose,
	panelRef,
}: {
	hudTheme?: HudTheme;
	onSelectHudTheme?: (theme: HudTheme) => void;
	cameraToggle?: React.ReactNode;
	language?: React.ReactNode;
	onOpenFolder?: () => void;
	/** False where a take cannot record the microphone (see `canRecordMicrophone`). */
	showMicrophone: boolean;
	micDevices: MicrophoneDevice[];
	cameraDevices: CameraDevice[];
	activeMicId: string | undefined;
	activeCameraId: string | undefined;
	cameraLoading: boolean;
	cameraError: string | null;
	labels: HudDeviceSettingsLabels;
	/** Already interpolated ("Version 1.9.6"), or null while the main process has not
	 *  answered — the About block stays out rather than reading "Version undefined". */
	versionLabel: string | null;
	cameraQuality: WebcamQualityId;
	onSelectCameraQuality: (quality: WebcamQualityId) => void;
	captureFps: CaptureFps;
	windowAudioOnlyEnabled?: boolean;
	onSelectWindowAudioOnly?: (enabled: boolean) => void;
	onSelectCaptureFps: (fps: CaptureFps) => void;
	appIconStyle?: "glass" | "classic";
	onSelectAppIconStyle?: (style: "glass" | "classic") => void;
	skipSttVad?: boolean;
	onSelectSkipSttVad?: (skipVad: boolean) => void;
	recordingAudioFormat: RecordingAudioFormat;
	onSelectRecordingAudioFormat: (format: RecordingAudioFormat) => void;
	onSelectMic: (device: MicrophoneDevice) => void;
	onSelectCamera: (device: CameraDevice) => void;
	onClose: () => void;
	panelRef: (el: HTMLDivElement | null) => void;
}) {
	// Only reach for hardware that is actually there — otherwise opening the panel
	// on a machine with no webcam fires a getUserMedia that can only fail.
	const hasCamera = cameraDevices.length > 0 && !cameraError && !cameraLoading;
	const { level } = useAudioLevelMeter({
		enabled: showMicrophone && micDevices.length > 0,
		deviceId: activeMicId && activeMicId !== "default" ? activeMicId : undefined,
	});
	const { stream, error: previewError } = useCameraPreviewStream({
		enabled: hasCamera,
		deviceId: activeCameraId,
	});

	const [lastSidecar, setLastSidecar] = useState<"wav" | "mp3">(
		recordingAudioFormat === "mp3" ? "mp3" : "wav",
	);
	const sidecar = recordingAudioFormat === "none" ? lastSidecar : recordingAudioFormat;
	function selectSidecar() {
		const next =
			recordingAudioFormat === "none"
				? lastSidecar
				: recordingAudioFormat === "wav"
					? "mp3"
					: "wav";
		setLastSidecar(next);
		onSelectRecordingAudioFormat(next);
	}
	const [folder, setFolder] = useState("");
	const [error, setError] = useState("");
	const [choosingFolder, setChoosingFolder] = useState(false);
	const [pending, setPending] = useState(false);
	const [update, setUpdate] = useState<HudUpdateStatus | null>(null);
	useEffect(() => {
		const api = window.electronAPI;
		let pushed = false;
		const unsubscribe = api?.onHudUpdateStatus?.((status) => {
			pushed = true;
			setUpdate(status);
		});
		void api
			?.getHudUpdateStatus?.()
			.then((status) => {
				if (!pushed) setUpdate(status);
			})
			.catch(() => {
				if (!pushed) setUpdate({ phase: "check-error" });
			});
		return () => {
			pushed = true;
			unsubscribe?.();
		};
	}, []);
	useEffect(() => {
		void window.electronAPI
			?.getRecordingsDir?.()
			.then((info) => setFolder(info.path))
			.catch((e) => setError(String(e)));
	}, []);
	async function chooseFolder() {
		setChoosingFolder(true);
		setError("");
		try {
			const result = await window.electronAPI.chooseRecordingsDir();
			if (result.success) setFolder(result.path);
			else if (!result.canceled) setError(result.message ?? "无法更改录制目录");
		} catch (e) {
			setError(String(e));
		} finally {
			setChoosingFolder(false);
		}
	}

	const phase = update?.phase;
	const busy = phase === "checking" || phase === "downloading";
	const retry = phase === "check-error" || phase === "download-error";
	const progress = update?.phase === "downloading" ? update.progress : undefined;
	const percent =
		progress && Number.isFinite(progress.percent)
			? Math.min(100, Math.max(0, progress.percent))
			: undefined;
	const showBar = busy || phase === "ready";
	const status = labels.updateStatus;
	const statusLabel =
		phase === "checking"
			? status?.checking
			: phase === "downloading"
				? status?.downloading
				: phase === "ready"
					? status?.ready
					: phase === "current"
						? status?.current
						: phase === "check-error"
							? status?.checkError
							: phase === "download-error"
								? status?.downloadError
								: undefined;

	async function updateAction() {
		setPending(true);
		try {
			if (labels.apply && !retry) await window.electronAPI.applyUpdate();
			else await window.electronAPI.checkForHudUpdate();
		} catch {
			setUpdate({ phase: "check-error" });
		} finally {
			setPending(false);
		}
	}
	return (
		<div
			ref={panelRef}
			data-hud-interactive="true"
			data-testid="hud-device-settings"
			role="dialog"
			onScroll={({ currentTarget }) => {
				currentTarget.style.setProperty("--hud-scroll-y", `${currentTarget.scrollTop}px`);
			}}
			aria-label={labels.title}
			className={`${styles.hudModal} ${styles.hudScrollbar} animate-mic-panel-in ${styles.electronNoDrag}`}
		>
			<div className={styles.hudModalHeader}>
				<span className={styles.hudModalTitle}>{labels.title}</span>
				{/* Beside the X, not above it: the panel is the tallest thing the window reserves
				    room for, so there may be little left over its header. */}
				<Tooltip content={labels.close} side="left">
					<button
						type="button"
						aria-label={labels.close}
						onClick={onClose}
						className={styles.hudModalClose}
					>
						<X size={16} />
					</button>
				</Tooltip>
			</div>
			<div className="flex flex-col">
				<div className={`order-2 ${styles.hudSettingsCard}`}>
					{showMicrophone ? (
						<>
							<div className={styles.hudMenuSectionLabel}>{labels.microphone}</div>
							{micDevices.length === 0 ? (
								<div className={styles.hudModalEmpty}>{labels.noMicrophones}</div>
							) : (
								<GlassSelect
									ariaLabel={labels.microphone}
									value={activeMicId ?? micDevices[0]?.deviceId ?? ""}
									options={micDevices.map((d) => ({ value: d.deviceId, label: d.label }))}
									onChange={(id) => {
										const device = micDevices.find((d) => d.deviceId === id);
										if (device) onSelectMic(device);
									}}
								/>
							)}
							<div className={styles.hudModalMeterRow}>
								<span className={styles.hudModalMeterLabel}>{labels.micLevel}</span>
								<LevelMeter level={level} />
							</div>
							<div className={styles.hudModalHint}>{labels.micHint}</div>
						</>
					) : null}
				</div>
				<div className={`order-1 ${styles.hudSettingsCard}`}>
					{/* Recording-wide, not camera-wide: it sits above the camera section so it reads
			    as a property of the take rather than of the webcam. */}
					<div className={styles.hudMenuSectionLabel}>{labels.captureFps}</div>
					<div className={styles.segments}>
						{CAPTURE_FRAME_RATES.map((rate) => {
							const isActive = rate === captureFps;
							return (
								<button
									key={rate}
									type="button"
									role="menuitemradio"
									aria-checked={isActive}
									data-testid={`capture-fps-${rate}`}
									onClick={() => onSelectCaptureFps(rate)}
									className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
								>
									<span className="truncate">{labels.captureFpsOptions[rate]}</span>
									{isActive ? <Check size={11} /> : null}
								</button>
							);
						})}
					</div>

					{onSelectWindowAudioOnly && (
						<>
							<div className={styles.hudMenuSectionLabel}>
								{labels.windowAudioOnly ?? "Window audio capture"}
							</div>
							<div className={styles.segments}>
								{[true, false].map((enabled) => {
									const active = enabled
										? windowAudioOnlyEnabled !== false
										: windowAudioOnlyEnabled === false;
									return (
										<button
											key={String(enabled)}
											type="button"
											role="menuitemradio"
											aria-checked={active}
											data-testid={enabled ? "window-audio-only" : "window-audio-all"}
											onClick={() => onSelectWindowAudioOnly(enabled)}
											className={`${styles.languageMenuItem} ${active ? styles.languageMenuItemActive : ""}`}
										>
											<span className="truncate">
												{enabled
													? (labels.windowAudioOnlyWindow ?? "Window only")
													: (labels.windowAudioOnlyAll ?? "All system")}
											</span>
											{active ? <Check size={11} /> : null}
										</button>
									);
								})}
							</div>
							{labels.windowAudioOnlyHint && (
								<div className={styles.hudModalHint}>{labels.windowAudioOnlyHint}</div>
							)}
						</>
					)}

					{/* A property of the take, like the frame rate above it: the WAV is written when the
			    take stops, so choosing it here is what "record me a WAV" means. */}
					<div className={styles.hudMenuSectionLabel}>{labels.recordingAudioFormat}</div>
					<div className={styles.segments}>
						<button
							type="button"
							role="menuitemradio"
							aria-checked={recordingAudioFormat === "none"}
							data-testid="recording-audio-none"
							className={styles.languageMenuItem}
							onClick={() => {
								if (recordingAudioFormat !== "none") setLastSidecar(recordingAudioFormat);
								onSelectRecordingAudioFormat("none");
							}}
						>
							{labels.recordingAudioFormatOptions.none}
						</button>
						<button
							type="button"
							role="menuitemradio"
							aria-checked={recordingAudioFormat !== "none"}
							data-testid={`recording-audio-${sidecar}`}
							className={styles.languageMenuItem}
							onClick={selectSidecar}
						>
							<span className="truncate">{labels.recordingAudioFormatOptions[sidecar]}</span>
							<span aria-hidden="true">⇄</span>
						</button>
					</div>
					{onSelectAppIconStyle && (
						<>
							<div className={styles.hudMenuSectionLabel}>{labels.appIcon ?? "App icon"}</div>
							<div className={styles.segments}>
								<button
									type="button"
									role="menuitemradio"
									aria-checked={appIconStyle !== "classic"}
									data-testid="app-icon-glass"
									className={styles.languageMenuItem}
									onClick={() => onSelectAppIconStyle("glass")}
								>
									{labels.appIconGlass ?? "Liquid Glass"}
								</button>
								<button
									type="button"
									role="menuitemradio"
									aria-checked={appIconStyle === "classic"}
									data-testid="app-icon-classic"
									className={styles.languageMenuItem}
									onClick={() => onSelectAppIconStyle("classic")}
								>
									{labels.appIconClassic ?? "Classic"}
								</button>
							</div>
						</>
					)}
					{onSelectHudTheme && (
						<>
							<div className={styles.hudMenuSectionLabel}>
								{labels.hudTheme ?? "HUD appearance"}
							</div>
							<div className={styles.segments}>
								<button
									type="button"
									role="menuitemradio"
									aria-checked={hudTheme !== "glass-dark"}
									data-testid="hud-theme-glass-light"
									className={styles.languageMenuItem}
									onClick={() => onSelectHudTheme("glass-light")}
								>
									{labels.hudThemeGlassLight ?? "Crystal Glass"}
								</button>
								<button
									type="button"
									role="menuitemradio"
									aria-checked={hudTheme === "glass-dark"}
									data-testid="hud-theme-glass-dark"
									className={styles.languageMenuItem}
									onClick={() => onSelectHudTheme("glass-dark")}
								>
									{labels.hudThemeGlassDark ?? "Frosted Prism"}
								</button>
							</div>
						</>
					)}
					{onSelectSkipSttVad && (
						<>
							<div className={styles.hudMenuSectionLabel}>
								{labels.sttVad ?? "Transcription VAD"}
							</div>
							<div className={styles.segments}>
								<button
									type="button"
									role="menuitemradio"
									aria-checked={!skipSttVad}
									data-testid="stt-vad-filter"
									className={styles.languageMenuItem}
									onClick={() => onSelectSkipSttVad(false)}
								>
									{labels.sttVadFilter ?? "Filter silence"}
								</button>
								<button
									type="button"
									role="menuitemradio"
									aria-checked={Boolean(skipSttVad)}
									data-testid="stt-vad-skip"
									className={styles.languageMenuItem}
									onClick={() => onSelectSkipSttVad(true)}
								>
									{labels.sttVadSkip ?? "Skip · Singing/BGM"}
								</button>
							</div>
							<div className={styles.hudModalHint}>
								{labels.sttVadHint ?? "Skip when transcribing singing or loud BGM"}
							</div>
						</>
					)}
					{language && <div className="mt-2 flex items-center justify-between">{language}</div>}
				</div>
			</div>
			<div className={styles.hudSettingsCard}>
				<div className="flex items-center justify-between">
					<div className={styles.hudMenuSectionLabel}>{labels.camera}</div>
					{cameraToggle}
				</div>
				{cameraLoading ? (
					<div className={styles.hudModalEmpty}>{labels.searching}</div>
				) : cameraError ? (
					<div className={styles.hudModalEmpty}>{labels.cameraUnavailable}</div>
				) : cameraDevices.length === 0 ? (
					<div className={styles.hudModalEmpty}>{labels.noCameras}</div>
				) : (
					<GlassSelect
						ariaLabel={labels.camera}
						value={activeCameraId ?? cameraDevices[0]?.deviceId ?? ""}
						options={cameraDevices.map((d) => ({ value: d.deviceId, label: d.label }))}
						onChange={(id) => {
							const device = cameraDevices.find((d) => d.deviceId === id);
							if (device) onSelectCamera(device);
						}}
					/>
				)}
				{hasCamera ? (
					<>
						{/* Below the device list, because it qualifies the camera picked
					    above. Hidden with no camera present -- a resolution control
					    over "No camera found" cannot do anything. */}
						<div className={styles.hudModalMeterRow}>
							<span className={styles.hudModalMeterLabel}>{labels.cameraQuality}</span>
						</div>
						<div className={styles.segments}>
							{WEBCAM_QUALITY_IDS.map((quality) => {
								const isActive = quality === cameraQuality;
								return (
									<button
										key={quality}
										type="button"
										role="menuitemradio"
										aria-checked={isActive}
										data-testid={`camera-quality-${quality}`}
										onClick={() => onSelectCameraQuality(quality)}
										className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
									>
										<span className="truncate">{labels.cameraQualityOptions[quality]}</span>
										{isActive ? <Check size={11} /> : null}
									</button>
								);
							})}
						</div>
						<div className={styles.hudModalMeterRow}>
							<span className={styles.hudModalMeterLabel}>{labels.preview}</span>
						</div>
						<CameraPreview
							stream={stream}
							error={previewError}
							unavailableLabel={labels.previewUnavailable}
						/>
					</>
				) : null}
			</div>
			{versionLabel && !labels.update ? (
				<>
					<div className={styles.hudMenuSectionLabel}>{labels.about}</div>
					<div className={styles.hudModalAboutRow}>
						<span className={styles.hudModalVersion}>{versionLabel}</span>
					</div>
				</>
			) : null}
			<div className={styles.actionGrid}>
				<button
					type="button"
					className={styles.languageMenuItem}
					onClick={() => {
						onClose();
						void window.electronAPI.snip({ action: "settings" });
					}}
				>
					<SlidersHorizontal size={14} />
					{labels.screenshot ?? "Settings"}
				</button>
				<button
					type="button"
					className={styles.languageMenuItem}
					title={folder}
					disabled={choosingFolder}
					onClick={() => void chooseFolder()}
				>
					<FolderOpen className="shrink-0" size={14} />
					{labels.folder}
				</button>
				{labels.update && (
					<button
						type="button"
						data-testid="hud-check-for-updates"
						disabled={pending || busy}
						className={styles.languageMenuItem}
						onClick={() => void updateAction()}
					>
						<RefreshCw size={14} className={busy ? "motion-safe:animate-spin" : undefined} />
						{retry ? (status?.retry ?? labels.update) : labels.update}
						{versionLabel && <span className={styles.hudModalVersion}>{versionLabel}</span>}
					</button>
				)}
			</div>
			{folder && onOpenFolder && (
				<button
					type="button"
					className="block w-full truncate px-3 pb-2 text-left text-xs text-[color:var(--hud-accent)]"
					onClick={onOpenFolder}
				>
					{folder}
				</button>
			)}
			{labels.update && statusLabel && (
				<div className="px-[10px] pb-1 text-xs" role={retry ? "alert" : "status"}>
					<div className="flex justify-between gap-2">
						<span>{statusLabel}</span>
						{percent !== undefined && <span className="tabular-nums">{Math.floor(percent)}%</span>}
					</div>
					{showBar && (
						<progress
							aria-label={statusLabel}
							title={
								progress
									? formatBytes(progress.transferred) + " / " + formatBytes(progress.total)
									: undefined
							}
							className={styles.hudUpdateProgress}
							max={100}
							value={phase === "ready" ? 100 : percent}
						/>
					)}
				</div>
			)}
			{error && (
				<div role="alert" className={styles.hudModalHint}>
					{error}
				</div>
			)}
		</div>
	);
});
