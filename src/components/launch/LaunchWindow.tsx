import { motion } from "motion/react";
import {
	Children,
	Fragment,
	isValidElement,
	type ReactElement,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { getAvailableLocales, getLocaleName } from "@/i18n/loader";
import { offersEditableCursor } from "@/lib/editableCursorAvailability";
import { canTurnMicrophoneOn } from "@/lib/microphoneAvailability";
import { loadUserPreferences, saveUserPreferences } from "@/lib/userPreferences";
import { nativeBridgeClient } from "@/native";
import { canRecordMicrophone, getPlatform } from "@/utils/platformUtils";
import { type CameraDevice } from "../../hooks/useCameraDevices";
import { useCameraHudSync } from "../../hooks/useCameraHudSync";
import {
	isPlaceholderMicrophoneLabel,
	type MicrophoneDevice,
	useMicrophoneDevices,
} from "../../hooks/useMicrophoneDevices";
import { usePortalOwnsSource } from "../../hooks/usePortalOwnsSource";
import { useRememberedSourceName } from "../../hooks/useRememberedSourceName";
import { useScreenRecorder } from "../../hooks/useScreenRecorder";
import { useUpdateBadge } from "../../hooks/useUpdateBadge";
import type { WebcamQualityId } from "../../hooks/webcamCaptureTarget";
import { useHudTheme } from "../../lib/hudTheme";
import type { RecordingAudioFormat } from "../../lib/recordingAudioFormat";
import type { CaptureFps } from "../../lib/recordingFps";
import { requestCameraAccess } from "../../lib/requestCameraAccess";
import { Toaster } from "../ui/sonner";
import {
	HudCameraButton,
	HudCursorButton,
	HudDivider,
	HudDragHandle,
	HudLanguageButton,
	HudLanguageMenu,
	HudLayoutProvider,
	HudMicButton,
	HudNotesButton,
	HudNotice,
	HudRecordButton,
	HudRecordingControls,
	HudRecordingsButton,
	HudRegionButton,
	HudSettingsButton,
	HudSnipButton,
	HudSourceButton,
	HudStudioButton,
	HudSystemAudioButton,
	HudTakeReadyNotice,
	HudTrayLayoutButton,
	HudWindowControls,
} from "./HudControls";
import { HudDeviceSettings, type HudDeviceSettingsLabels } from "./HudDeviceSettings";
import {
	addHudToastsToStack,
	computeHudAvailableHeight,
	computeHudBarMaxHeight,
	computeHudModalMaxHeight,
	computeHudPopoverMaxHeight,
	computeHudToastBottom,
	computeHudToastsHeight,
	computeHudWindowSize,
	HUD_BAR_BOTTOM,
	HUD_EDGE_SLACK,
	HUD_GROWTH_RESERVE,
	HUD_MODAL_MAX_HEIGHT,
	HUD_POPOVER_GAP,
	HUD_POPOVER_MAX_HEIGHT,
	HUD_STACK_GAP,
} from "./hudGeometry";
import { hudPlacement, hudWorkArea } from "./hudPlacement";
import styles from "./LaunchWindow.module.css";
import { SourceSelector } from "./SourceSelector";
import { useHudDock } from "./useHudDock";

// Locale list is computed once at module load; keeping the reference stable lets
// the language menu sit behind a memo boundary.
const AVAILABLE_LOCALES = getAvailableLocales();

// Used only when the renderer can't see a real display (tests, headless).
const FALLBACK_SCREEN_HEIGHT = 1080;
const WINDOWS_VERTICAL_BAR_RESERVE = 660;
const WINDOWS_BELOW_RESERVE = Math.max(
	HUD_MODAL_MAX_HEIGHT + HUD_EDGE_SLACK,
	WINDOWS_VERTICAL_BAR_RESERVE - 52,
);

/**
 * Work-area height of the display, which is what the HUD's vertical budget is
 * really bounded by (less what Wayland never reports: see computeHudAvailableHeight).
 * Deliberately NOT `window.innerHeight`: the overlay window's own height is the
 * value this measurement feeds back into, and reading it here is exactly what used
 * to close the resize feedback loop.
 */
function getAvailableScreenHeight(): number {
	const screen = typeof window === "undefined" ? undefined : window.screen;
	const available = screen ? computeHudAvailableHeight(screen, getPlatform()) : 0;
	return available > 0 ? available : FALLBACK_SCREEN_HEIGHT;
}

function clampHudBottom(bottom: number, height: number): number {
	const maxBottom = Math.max(
		HUD_BAR_BOTTOM,
		Math.floor(window.innerHeight - height - HUD_EDGE_SLACK),
	);
	return Math.min(maxBottom, Math.max(HUD_BAR_BOTTOM, Math.round(bottom)));
}

function hudBarMaxHeightCss(): string {
	return `${computeHudBarMaxHeight(getAvailableScreenHeight())}px`;
}

type HudItem = { item: ReactElement; key: string };

// Preserve each control's JSX slot when optional buttons appear after platform detection.
function hudItems(children: ReactNode, prefix = ""): HudItem[] {
	const items: HudItem[] = [];
	Children.forEach(children, (child, index) => {
		if (!isValidElement<{ children?: ReactNode }>(child)) return;
		const key = `${prefix}${child.key ?? index}`;
		if (child.type === Fragment) items.push(...hudItems(child.props.children, `${key}/`));
		else items.push({ item: child, key });
	});
	return items;
}

function HudStrip({
	children,
	taking,
	canPause,
	vertical,
	orientSeq,
}: {
	children: ReactNode;
	taking: boolean;
	canPause: boolean;
	vertical: boolean;
	orientSeq: number;
}) {
	const axis = vertical ? "y" : "x";
	const items = hudItems(children);
	const center = items.findIndex(({ item }) => item.type === HudRecordButton);
	const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
	return (
		<>
			{items.map(({ item, key }, index) => {
				const orienting = !taking && orientSeq > 0;
				const orient = orienting && item.type === HudTrayLayoutButton;
				if (index === center || orient) {
					return (
						<div key={orient ? "orient" : "record"} className="flex items-center">
							{item}
						</div>
					);
				}
				const distance = orienting && vertical ? index : Math.abs(index - center);
				const transport = item.type === HudRecordingControls;
				const step = transport ? 0 : index + (canPause ? 1 : 0);
				const delay = taking ? 0.08 + step * 0.02 : (orienting ? 0 : 0.07) + distance * 0.014;
				const offset = taking || (orienting && vertical) || index > center ? -6 : 6;
				return (
					<motion.div
						key={`${orientSeq}-${taking}-${key}`}
						className="flex items-center"
						initial={transport || reduced ? false : { opacity: 0, [axis]: offset }}
						animate={{ opacity: 1, [axis]: 0 }}
						transition={{ duration: 0.22, delay, ease: [0.22, 1, 0.36, 1] }}
					>
						{item}
					</motion.div>
				);
			})}
		</>
	);
}

type HudViewportRect = { x: number; y: number; width: number; height: number };

function hudViewportRect(rect: DOMRect): HudViewportRect {
	return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

// The resize event can precede the invoke reply. Commit the CSS change in that event,
// or on acknowledgement for a move that leaves the viewport dimensions unchanged.
function resizeHud(
	width: number,
	height: number,
	content: HudViewportRect,
	anchor: HudViewportRect,
	commit: () => void,
) {
	return new Promise<void>((resolve) => {
		let committed = false;
		const done = () => {
			if (committed) return;
			committed = true;
			window.removeEventListener("resize", done);
			commit();
			resolve();
		};
		window.addEventListener("resize", done, { once: true });
		void window.electronAPI
			.setHudOverlaySizeSync(width, height, content, anchor)
			.then(({ resized }) => {
				if (!resized) done();
			}, done);
	});
}

function recordFrame(controls: HTMLElement | null) {
	const button = controls?.querySelector<HTMLElement>('[data-testid="launch-record-button"]');
	if (!button) return;
	// The press animation scales the visual bounds around the layout center.
	const bounds = button.getBoundingClientRect();
	const { offsetWidth: width, offsetHeight: height } = button;
	const rect =
		width > 0 && height > 0
			? {
					left: bounds.left + (bounds.width - width) / 2,
					top: bounds.top + (bounds.height - height) / 2,
					width,
					height,
				}
			: bounds;
	if (!rect.width || !rect.height) return;
	return {
		button,
		rect,
		saving: button.hasAttribute("disabled")
			? Array.from(button.children, (child) => child.cloneNode(true))
			: undefined,
		timer: button.querySelector("[data-hud-timer]")?.textContent ?? "",
	};
}

function animateCapsuleSpring(
	bar: HTMLElement,
	from: { w: number; h: number },
	to: { w: number; h: number },
	onDone?: () => void,
	onTick?: (p: number) => void,
	{ k = 300, c = 33, m = 0.9, tol = 0.3, vTol = 1 } = {},
): () => void {
	const { w: startW, h: startH } = from;
	const spanW = to.w - startW;
	const spanH = to.h - startH;
	let { w, h } = from;
	let vw = 0;
	let vh = 0;
	let frame = 0;
	let finished = false;
	const clear = () => {
		if (finished) return;
		finished = true;
		if (frame) cancelAnimationFrame(frame);
		bar.style.width = "";
		bar.style.height = "";
	};
	const finish = () => {
		if (finished) return;
		bar.style.width = `${to.w}px`;
		bar.style.height = `${to.h}px`;
		onTick?.(1);
		clear();
		onDone?.();
	};

	if (
		to.w <= 0 ||
		to.h <= 0 ||
		(from.w === to.w && from.h === to.h) ||
		window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
	) {
		finish();
		return clear;
	}

	const paint = () => {
		bar.style.width = `${w}px`;
		bar.style.height = `${h}px`;
		const progress =
			Math.abs(spanW) >= Math.abs(spanH) ? (w - startW) / spanW : (h - startH) / spanH;
		onTick?.(Math.min(1, Math.max(0, progress)));
	};
	paint();
	let last = performance.now();
	const tick = (now: number) => {
		if (finished) return;
		const elapsed = (Math.max(0, Math.min(now - last, 64)) / 1000) * 0.85;
		last = now;
		const steps = Math.max(1, Math.ceil(elapsed * 240));
		const dt = elapsed / steps;
		for (let i = 0; i < steps; i++) {
			vw += ((k * (to.w - w) - c * vw) / m) * dt;
			vh += ((k * (to.h - h) - c * vh) / m) * dt;
			w += vw * dt;
			h += vh * dt;
		}
		if (
			Math.abs(w - to.w) < tol &&
			Math.abs(h - to.h) < tol &&
			Math.abs(vw) < vTol &&
			Math.abs(vh) < vTol
		) {
			finish();
			return;
		}
		paint();
		frame = requestAnimationFrame(tick);
	};
	frame = requestAnimationFrame(tick);
	return clear;
}

function glideRecord(
	from: ReturnType<typeof recordFrame>,
	to: ReturnType<typeof recordFrame>,
	controls: HTMLElement,
	taking: boolean,
	verticalBottomShift: number,
) {
	const bar = controls.parentElement;
	if (!from || !to || !bar) return;
	if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

	const cap = bar.getBoundingClientRect();
	const row = controls.getBoundingClientRect();
	if (!cap.width || !cap.height || !row.width || !row.height) return;
	const vertical = getComputedStyle(controls).flexDirection === "column";
	const targetWidth = controls.offsetWidth;
	const targetHeight = controls.offsetHeight;
	const left = vertical
		? cap.left + (cap.width - to.rect.width) / 2
		: cap.left + (cap.width - targetWidth) / 2 + to.rect.left - row.left;
	const top = cap.bottom - verticalBottomShift - targetHeight + to.rect.top - row.top;
	const hero = document.createElement("div");
	hero.setAttribute("aria-hidden", "true");
	hero.className = "fixed pointer-events-none overflow-hidden text-white";
	Object.assign(hero.style, {
		zIndex: "2147483647",
		left: `calc(50% + ${left - window.innerWidth / 2}px)`,
		top: `calc(100% + ${top - window.innerHeight}px)`,
		borderRadius: "11px",
	});
	const dot = document.createElement("span");
	dot.className = "absolute rounded-full bg-[#f43f5e]";
	const timer = document.createElement("span");
	timer.className = `absolute whitespace-nowrap font-semibold tabular-nums ${
		vertical ? "text-[10px] leading-[12px]" : "text-xs"
	}`;
	timer.textContent = taking ? to.timer : from.timer;
	timer.style.left = vertical ? "50%" : "30px";
	if (vertical) {
		timer.style.translate = "-50%";
		timer.style.bottom = "6px";
	} else {
		timer.style.top = "50%";
		timer.style.translate = "0 -50%";
	}
	// Saving replaces the timer with a spinner. Fade its contents into the idle dot.
	const saving = !taking && from.saving ? document.createElement("div") : null;
	if (saving && from.saving) {
		saving.className =
			"absolute inset-y-0 left-0 flex items-center justify-center gap-2 text-[#f87171]";
		saving.style.width = `${from.rect.width}px`;
		saving.append(...from.saving);
		hero.append(saving);
	}
	hero.append(dot);
	if (timer.textContent) hero.append(timer);
	document.body.append(hero);
	to.button.style.visibility = "hidden";

	const dx = vertical ? 0 : from.rect.left - left;
	const dy = from.rect.top - top;
	const paint = (p: number) => {
		const active = taking ? p : 1 - p;
		const width = from.rect.width + (to.rect.width - from.rect.width) * p;
		const height = from.rect.height + (to.rect.height - from.rect.height) * p;
		const size = 12.5 - 2.5 * active;
		const idleOffset = (36 - 12.5) / 2;
		const ringT = Math.min(1, Math.max(0, active));
		if (saving) {
			saving.style.opacity = String(ringT);
			dot.style.opacity = String(1 - ringT);
		}
		hero.style.width = `${width}px`;
		hero.style.height = `${height}px`;
		hero.style.transform = `translate(${dx * (1 - p)}px, ${dy * (1 - p)}px)`;
		hero.style.backgroundColor = `rgba(248, 113, 113, ${(0.12 + 0.18 * active).toFixed(3)})`;
		dot.style.backgroundColor = `rgb(${Math.round(248 - 4 * active)}, ${Math.round(113 - 50 * active)}, ${Math.round(113 - 19 * active)})`;
		hero.style.boxShadow =
			`inset 0 0 0 ${1.5 + 0.3 * ringT}px rgba(244, 63, 94, ${0.58 + 0.34 * ringT}), ` +
			`inset 0 ${1.5 - 0.5 * ringT}px 2px rgba(255, 255, 255, ${0.62 - 0.32 * ringT}), ` +
			`0 ${2 * (1 - ringT)}px ${7 * (1 - ringT)}px ${3 * ringT}px rgba(244, 63, 94, 0.22)`;
		dot.style.width = `${size}px`;
		dot.style.height = `${size}px`;
		dot.style.left = vertical
			? `${(width - size) / 2}px`
			: `${idleOffset + (12 - idleOffset) * active}px`;
		dot.style.top = vertical
			? `${idleOffset + (6 - idleOffset) * active}px`
			: `${(height - size) / 2}px`;
		timer.style.opacity = String(active);
		timer.style.transform = `translate${vertical ? "Y" : "X"}(${-4 * (1 - active)}px)`;
	};
	paint(0);
	const finish = () => {
		to.button.style.visibility = "";
		hero.remove();
	};
	return { paint, finish, cancel: finish };
}

/** Launches the floating recording HUD and its recorder controls. */
export function LaunchWindow() {
	const [hudTheme, setHudTheme] = useHudTheme();
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	// The microphone check's toast is worded where the camera check's is: in `editor`.
	const tEditor = useScopedT("editor");
	const updateBadge = useUpdateBadge();
	const {
		locale,
		setLocale,
		systemLocaleSuggestion,
		acceptSystemLocaleSuggestion,
		dismissSystemLocaleSuggestion,
		resolveSystemLocaleSuggestion,
	} = useI18n();
	const suggestedLanguageName = systemLocaleSuggestion ? getLocaleName(systemLocaleSuggestion) : "";
	const activeLanguageLabel = getLocaleName(locale).split(/\s+/)[0] || locale.toUpperCase();
	// Short code shown on the button itself (matches the design's "EN"/"FR"
	// treatment) — activeLanguageLabel (the language's own name) goes into the
	// tooltip/aria-label sentence ("Language: Deutsch").
	const languageCode = locale.split("-")[0].toUpperCase();

	const {
		recording,
		paused,
		saving,
		elapsedSeconds,
		toggleRecording,
		togglePaused,
		canPauseRecording,
		starting,
		restartRecording,
		cancelRecording,
		microphoneEnabled,
		setMicrophoneEnabled,
		microphoneDeviceId,
		setMicrophoneDeviceId,
		microphoneDeviceName,
		setMicrophoneDeviceName,
		systemAudioEnabled,
		setSystemAudioEnabled,
		webcamEnabled,
		setWebcamEnabled,
		webcamDeviceId,
		setWebcamDeviceId,
		webcamQuality,
		setWebcamQuality,
		captureFps,
		setCaptureFps,
		windowAudioOnlyEnabled,
		setWindowAudioOnlyEnabled,
		recordingAudioFormat,
		setRecordingAudioFormat,
		lastSavedTake,
		renameLastSavedTake,
		setPendingRegion,
		clearLastSavedTake,
		webcamDeviceName,
		setWebcamDeviceName,
		cursorCaptureMode,
		setCursorCaptureMode,
		softwareEncoderFallbackNoticeVisible,
		dismissSoftwareEncoderFallbackNotice,
		recordingPrefsLoaded,
	} = useScreenRecorder();

	// Choosing a device and switching one on are deliberately separate concerns.
	// The mic and camera buttons are plain on/off toggles that use whatever device
	// is currently selected (the system default until the user says otherwise);
	// picking a different device — and checking it actually works — happens in the
	// settings panel. Overloading one button with both jobs is what made turning a
	// camera on take two clicks.
	const [appIconStyle, setAppIconStyle] = useState<"glass" | "classic">("glass");
	const [skipSttVad, setSkipSttVad] = useState(false);
	const [isDeviceSettingsOpen, setIsDeviceSettingsOpen] = useState(false);
	const [isLanguageMenuOpen, setIsLanguageMenuOpen] = useState(false);
	// True between the Record click and the take starting.
	const [waitingForDevices, setWaitingForDevices] = useState(false);
	const recordArmed = waitingForDevices || starting;
	const [hasSelectedSource, setHasSelectedSource] = useState(false);
	// The rectangle the next take records, once the user has dragged one. Null means whole display.
	const [region, setRegion] = useState<{
		x: number;
		y: number;
		width: number;
		height: number;
	} | null>(null);
	const [trayLayout, setTrayLayout] = useState<"horizontal" | "vertical">(
		() => loadUserPreferences().trayLayout,
	);
	// False until the platform, and on macOS and Linux the native helper, have answered: the
	// cursor toggle is only shown once it is known to change something.
	const [supportsCursorModeToggle, setSupportsCursorModeToggle] = useState(false);
	const [isLinuxHud, setIsLinuxHud] = useState(false);
	// The running version, and whether this copy may offer an update check at all — a
	// Store/Flathub/Snap/Nix install is kept current by its package manager and is offered
	// nothing (electron/install-channel.ts). Asked once: neither answer changes while the app
	// runs, and the HUD is rebuilt for every recording anyway.
	const [appInfo, setAppInfo] = useState<{ version: string; canCheckForUpdates: boolean } | null>(
		null,
	);
	/**
	 * Narrower than [`isLinuxHud`] on purpose: without the helper the recorder
	 * falls back to Chromium's capture, which DOES take a source id, so the
	 * in-app picker has to stay for that case.
	 */
	const portalOwnsSource = usePortalOwnsSource();
	const takeUiStarted =
		recording || saving || (starting && (hasSelectedSource || portalOwnsSource || Boolean(region)));

	// Notice refs measure the new DOM before layout effects can start the spring.
	const previousTake = useRef(takeUiStarted);
	const takeUiStartedRef = useRef(takeUiStarted);
	takeUiStartedRef.current = takeUiStarted;

	const isVertical = trayLayout === "vertical";
	const [sourceOpen, setSourceOpen] = useState(false);
	const sourceTriggerRef = useRef<HTMLButtonElement>(null);
	const recordAfterSourceSelectionRef = useRef(false);
	const isPopoverOpen = sourceOpen || isLanguageMenuOpen || isDeviceSettingsOpen;
	const windowsHud = getPlatform() === "win32";
	// Reserve both directions before opening a panel. Only the bar is clamped by main.
	const below = windowsHud && !isVertical ? WINDOWS_BELOW_RESERVE : 0;
	const barBottomPxRef = useRef<number | null>(null);
	const verticalBarHeightRef = useRef<number | null>(null);
	const pendingVerticalTopRef = useRef<number | null>(null);
	const verticalFlipTopAnchoredRef = useRef<boolean | null>(null);
	const controlsLocked = recording || saving || recordArmed;
	const audioLocked = saving || (recordArmed && !recording);

	const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);
	const languageTriggerRef = useRef<HTMLButtonElement | null>(null);
	const hudAnchorRef = useRef<HTMLDivElement | null>(null);
	const hudBarRef = useRef<HTMLDivElement | null>(null);
	const popoverRef = useRef<HTMLDivElement | null>(null);
	const hudNoticesRef = useRef<HTMLDivElement | null>(null);
	const hudToasterRef = useRef<HTMLDivElement | null>(null);
	// Height of the toasts on screen (0 when none), and where they sit: see the toaster at the
	// end of the render.
	const hudToastsHeightRef = useRef(0);
	const [hudToastBottom, setHudToastBottom] = useState(() => computeHudToastBottom(0));

	// The camera list is enumerated from mount rather than on first open. It costs
	// one enumerateDevices() call and means the picker renders its final content
	// on its very first frame, and that `webcamDeviceId` is already the default
	// device when the button is clicked — so enabling the camera acquires the
	// right stream once instead of acquiring the default and then re-acquiring.
	//
	// Passing `webcamDeviceId` as the preferred device is what keeps the pick the
	// user made in the editor's Rec stage: this window is destroyed and rebuilt
	// for every recording, so the enumeration default would otherwise revert the
	// camera to whatever the OS lists first on each take. Write-back waits for
	// persisted prefs so an enumeration default cannot overwrite a late cam2.
	const {
		devices: cameraDevices,
		selectedDeviceId: selectedCameraId,
		setSelectedDeviceId: setSelectedCameraId,
		isLoading: isCameraDevicesLoading,
		isReady: cameraDevicesReady,
		error: cameraDevicesError,
	} = useCameraHudSync({
		webcamDeviceId,
		webcamDeviceName,
		recordingPrefsLoaded,
		setWebcamDeviceId,
		setWebcamDeviceName,
	});
	// macOS 13 and 14 cannot record the microphone (#700): no button, no picker, no meter.
	const microphoneOffered = canRecordMicrophone();
	// The microphone list stays lazy: enumerating it asks for mic permission,
	// which would light the OS "in use" indicator just for opening the HUD.
	const {
		devices: micDevices,
		selectedDeviceId: selectedMicId,
		setSelectedDeviceId: setSelectedMicId,
		isReady: micDevicesReady,
	} = useMicrophoneDevices(
		microphoneOffered && (microphoneEnabled || isDeviceSettingsOpen),
		microphoneDeviceId,
		microphoneDeviceName,
	);

	useEffect(() => {
		if (selectedMicId && selectedMicId !== "default") {
			setMicrophoneDeviceId(selectedMicId);
			const liveLabel = micDevices.find((d) => d.deviceId === selectedMicId)?.label;
			if (liveLabel && !isPlaceholderMicrophoneLabel(liveLabel, selectedMicId)) {
				setMicrophoneDeviceName(liveLabel);
			}
		} else if (micDevicesReady) {
			setMicrophoneDeviceId(undefined);
			setMicrophoneDeviceName(undefined);
		}
	}, [selectedMicId, micDevices, micDevicesReady, setMicrophoneDeviceId, setMicrophoneDeviceName]);

	useEffect(() => {
		let cancelled = false;
		nativeBridgeClient.system
			.getPlatform()
			.then((platform) => {
				if (!cancelled) {
					// Every platform with a native capture helper that can honour the
					// choice, which is now all three. Windows passes `captureCursor`
					// to wgc-capture, macOS passes `hideSystemCursor` to the
					// ScreenCaptureKit helper, and Linux passes `cursorMode` to the
					// PipeWire helper, which asks the ScreenCast portal for METADATA
					// or EMBEDDED. All three genuinely omit the system cursor from
					// the pixels.
					//
					// Linux was excluded here until the helper existed, and the
					// reason is worth keeping: capture went through Chromium, and
					// Chromium offers NO way to suppress the cursor.
					// `DesktopCaptureDevice::Create` wraps every capturer in a
					// `DesktopAndCursorComposer` unconditionally; on Linux WebRTC
					// asks the portal for METADATA mode and then paints the cursor
					// back in itself. So the toggle would have switched the editor's
					// overlay on without changing the pixels — which is exactly how
					// you get two cursors. Verified against a real recording at the
					// time. The helper is what makes the control mean something,
					// because it owns the video and never asks WebRTC for anything.
					setIsLinuxHud(platform === "linux");
					// Without its native helper, macOS or Linux records through the browser, which
					// always bakes in the system cursor: an option that changes nothing is not
					// shown, so the toggle waits for the helper's answer, and a failed answer keeps
					// it hidden. The editor's Record mode asks the same question, in one place.
					void offersEditableCursor(platform, window.electronAPI).then((offered) => {
						if (!cancelled) setSupportsCursorModeToggle(offered);
					});
				}
			})
			.catch(() => {
				if (!cancelled) {
					setSupportsCursorModeToggle(false);
					setIsLinuxHud(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		const getAppInfo = window.electronAPI?.getAppInfo;
		if (!getAppInfo) return;
		let cancelled = false;
		getAppInfo()
			.then((info) => {
				if (!cancelled) setAppInfo(info);
			})
			.catch((error) => {
				// Leaves the About block out entirely rather than showing "Version undefined".
				console.warn("Failed to read app info:", error);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!import.meta.env.DEV) {
			return;
		}

		void requestCameraAccess().catch((error) => {
			console.warn("Failed to trigger camera access request during development:", error);
		});
	}, []);

	// One dismiss handler for both floating surfaces — they're mutually exclusive,
	// so a single pointerdown/Escape/blur listener covers the pair instead of two.
	const closePopovers = useCallback(() => {
		if (sourceOpen) recordAfterSourceSelectionRef.current = false;
		setSourceOpen(false);
		setIsDeviceSettingsOpen(false);
		setIsLanguageMenuOpen(false);
	}, [sourceOpen]);

	useEffect(() => {
		if (!isPopoverOpen) return;

		const handlePointerDown = (event: PointerEvent) => {
			const target = event.target as Node;
			const insideTrigger =
				sourceTriggerRef.current?.contains(target) ||
				settingsTriggerRef.current?.contains(target) ||
				languageTriggerRef.current?.contains(target);
			if (!insideTrigger && !popoverRef.current?.contains(target)) {
				closePopovers();
			}
		};

		const handleEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				// Back to the control that opened it, as the editor's menus do: with focus inside
				// the popover, unmounting it would drop focus to <body>.
				const trigger = settingsTriggerRef;
				(sourceOpen ? sourceTriggerRef : trigger).current?.focus();
				closePopovers();
			}
		};

		window.addEventListener("pointerdown", handlePointerDown);
		window.addEventListener("keydown", handleEscape);
		// The third dismiss path, and the one that made issue #435: the HUD's native
		// window is only 904x698, so a click anywhere else on screen reaches this
		// renderer as nothing at all — no pointerdown to hit-test — while still taking
		// keyboard focus away. Escape is then undeliverable here, and the popover was
		// stuck open until the trigger was found again. `blur` is the one signal that
		// crosses, so it closes the pair; after this the "popover open in a window
		// that has no focus" state simply doesn't exist. Bubble phase on purpose:
		// element blur doesn't bubble, so this only ever fires for the window itself
		// and never when focus moves between the menu's own buttons.
		window.addEventListener("blur", closePopovers);

		return () => {
			window.removeEventListener("pointerdown", handlePointerDown);
			window.removeEventListener("keydown", handleEscape);
			window.removeEventListener("blur", closePopovers);
		};
	}, [closePopovers, isPopoverOpen, sourceOpen]);

	// ---------------------------------------------------------------------------
	// Overlay window sizing
	//
	// The renderer owns the overlay window's size, so a naive "measure what's on
	// screen and grow to fit" is a feedback loop: the resize changes the viewport,
	// viewport-sized boxes re-layout, the observer fires again. That loop is what
	// made the HUD flicker and jump the first few times each popover was opened.
	//
	// Two rules break it, and both live here:
	//   1. Only the bar is measured. Everything floating above it has a fixed
	//      width and a capped height, so its space is *reserved* from the first
	//      frame — opening a popover costs zero native resizes.
	//   2. No measured box may be sized against the viewport. Caps come from
	//      screen.availHeight (which a window resize can't change) and are pushed
	//      down as CSS custom properties.
	// ---------------------------------------------------------------------------
	const hudAllocatedSizeRef = useRef({ width: 0, height: 0, orientation: trayLayout });
	// Last stack rect sent to the main process, so a measurement that changed nothing
	// costs no IPC.
	const lastSentHudContentRef = useRef<{
		x: number;
		y: number;
		width: number;
		height: number;
	} | null>(null);
	const isDraggingHudRef = useRef(false);

	const controlsRef = useRef<HTMLDivElement>(null);
	const prevTrayLayoutRef = useRef(trayLayout);
	const lastBarDimsRef = useRef<{ w: number; h: number } | null>(null);
	const morphFreezeRef = useRef(false);
	const idleBarRef = useRef({ width: 0, height: 0 });
	const cancelOrientation = useRef<(() => void) | undefined>(undefined);
	const [orientSeq, setOrientSeq] = useState(0);
	const cancelSpring = useRef<(() => void) | undefined>(undefined);
	const recordRef = useRef<ReturnType<typeof recordFrame>>(undefined);
	const verticalRecLiftRef = useRef(0);

	const captureBarDims = useCallback(() => {
		const controls = controlsRef.current;
		if (morphFreezeRef.current || previousTake.current !== takeUiStartedRef.current || !controls)
			return;
		const w = controls.offsetWidth;
		const h = controls.offsetHeight;
		if (w > 0 && h > 0) lastBarDimsRef.current = { w, h };
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: Changing orientation changes the measured bar height before paint.
	useLayoutEffect(() => {
		const anchor = hudAnchorRef.current;
		if (!anchor) return;
		if (windowsHud && barBottomPxRef.current !== null && !morphFreezeRef.current) {
			const height = hudBarRef.current?.getBoundingClientRect().height || 0;
			barBottomPxRef.current = clampHudBottom(barBottomPxRef.current, height);
		}
		const bottom = windowsHud ? (barBottomPxRef.current ?? HUD_BAR_BOTTOM + below) : HUD_BAR_BOTTOM;
		anchor.style.setProperty("--hud-bar-bottom", `${bottom}px`);
		anchor.style.setProperty("--hud-popover-gap", `${HUD_POPOVER_GAP}px`);
		anchor.style.setProperty("--hud-stack-gap", `${HUD_STACK_GAP}px`);
		anchor.style.setProperty("--hud-bar-max-h", hudBarMaxHeightCss());
	}, [below, isVertical, windowsHud]);

	const measureHudSize = useCallback(
		(anchorViewport?: HudViewportRect, onResize?: () => void) => {
			if (morphFreezeRef.current && !anchorViewport) return;
			if (previousTake.current === takeUiStartedRef.current) captureBarDims();
			const barEl = hudBarRef.current;
			if (!barEl || !window.electronAPI?.setHudOverlaySize) return;
			// While the user is dragging, a resize would re-anchor the window from its
			// own bounds and fight the position the drag is applying frame by frame.
			// Content is re-measured once the drag ends instead.
			if (isDraggingHudRef.current) return;

			const availableHeight = getAvailableScreenHeight();
			const barRect = barEl.getBoundingClientRect();
			const natural = controlsRef.current;
			const barWidth = natural?.offsetWidth || barRect.width || barEl.scrollWidth;
			const naturalHeight = natural?.offsetHeight || barRect.height || barEl.scrollHeight;
			const barHeight = isVertical
				? Math.min(naturalHeight, computeHudBarMaxHeight(availableHeight))
				: naturalHeight;
			if (isVertical && barHeight > 0) {
				verticalBarHeightRef.current = Math.ceil(barHeight);
				// The bar ref measures before layout effects. Resolve the instant flip here
				// so the first content rect and CSS both use the original horizontal top.
				if (pendingVerticalTopRef.current !== null) {
					const bottom = clampHudBottom(
						window.innerHeight - pendingVerticalTopRef.current - barHeight,
						barHeight,
					);
					pendingVerticalTopRef.current = null;
					barBottomPxRef.current = bottom;
					hudAnchorRef.current?.style.setProperty("--hud-bar-bottom", `${bottom}px`);
				}
			}
			const noticeEl = hudNoticesRef.current;
			const noticeHeight = windowsHud
				? 0
				: noticeEl?.getBoundingClientRect().height || noticeEl?.scrollHeight || 0;

			// The two floating surfaces get their own CSS caps (a 470px-tall language
			// list would look absurd), but the *window* always reserves room for the
			// taller of them. Sizing the reserve to whichever happens to be open would
			// mean the window grows when the panel opens — and since the stack is
			// bottom-anchored, growing upward moves every bit of content down in window
			// coordinates, which the renderer repaints a frame or two after the native
			// resize lands. That gap is visible as exactly the position judder this
			// whole architecture exists to remove. So: reserve the maximum, always.
			const popoverMaxHeight = computeHudPopoverMaxHeight(barHeight, availableHeight);
			const modalMaxHeight = computeHudModalMaxHeight(barHeight, availableHeight);
			const anchorEl = hudAnchorRef.current;
			anchorEl?.style.setProperty("--hud-popover-max-h", `${popoverMaxHeight}px`);
			anchorEl?.style.setProperty("--hud-modal-max-h", `${modalMaxHeight}px`);

			const { required, granted } = computeHudWindowSize({
				barWidth,
				barHeight,
				noticeHeight,
				availableHeight,
				stackMaxHeight: Math.max(popoverMaxHeight, modalMaxHeight),
			});

			if (windowsHud) {
				// Both layouts live in one HWND. Reserve the vertical bar on either side
				// of the horizontal bar's pivot, even before the first orientation change.
				const sidePopoverWidth = 52 + 2 * 480;
				const belowReserve = WINDOWS_BELOW_RESERVE;
				const verticalBar = Math.min(
					WINDOWS_VERTICAL_BAR_RESERVE,
					computeHudBarMaxHeight(availableHeight),
				);
				const modal = computeHudModalMaxHeight(52, availableHeight);
				const horizontalRequiredHeight =
					modal + HUD_POPOVER_GAP + HUD_EDGE_SLACK + 52 + HUD_BAR_BOTTOM + belowReserve;
				const verticalRequiredHeight = verticalBar + HUD_EDGE_SLACK + HUD_BAR_BOTTOM + belowReserve;
				for (const size of [required, granted]) {
					size.width = Math.max(size.width, sidePopoverWidth);
					size.height = Math.max(horizontalRequiredHeight, verticalRequiredHeight);
				}
			}

			const allocated = hudAllocatedSizeRef.current;
			// Keep the transparent margin during recording to avoid a native window shrink.
			if (takeUiStartedRef.current) {
				granted.width = Math.max(granted.width, allocated.width);
				granted.height = Math.max(granted.height, allocated.height);
			}
			const orientationChanged = allocated.orientation !== trayLayout;
			// Grow the moment the content stops fitting. Shrink only once the content
			// has fallen a whole reserve below what was granted — that asymmetry is the
			// hysteresis: the bar can grow into its reserve (recording controls, a
			// longer source name) and back out again without a single native resize,
			// while a one-off bad reading (an unstyled first paint in dev, say) can't
			// leave the overlay permanently oversized.
			const needsResize =
				(!windowsHud && orientationChanged) ||
				required.width > allocated.width ||
				required.height > allocated.height ||
				granted.width + HUD_GROWTH_RESERVE < allocated.width ||
				granted.height + HUD_GROWTH_RESERVE < allocated.height;

			// The main process keeps this rect on screen, not the window: the window is
			// mostly transparent reserve, and clamping it would strand the bar at the
			// bottom of the screen. It is the whole stack, the bar plus any popover or
			// notice open above it, because those are just as visible as the bar. Rects
			// are already window-relative (the frameless viewport is the whole window),
			// and since the stack is centred and pinned HUD_BAR_BOTTOM above the window's
			// bottom edge (LaunchWindow.module.css), the rect the granted size will
			// produce is computed exactly rather than measured a frame late.
			const anchorRect = anchorEl?.getBoundingClientRect();
			const stackRect = anchorRect?.width && anchorRect.height ? anchorRect : barRect;
			const expanding = previousTake.current && !takeUiStartedRef.current;
			// The flex anchor includes the bottom margin. Count it once in the idle footprint
			// and exclude it when predicting the expanded bar before the return spring.
			const lift = isVertical ? verticalRecLiftRef.current : 0;
			const stackHeight = expanding
				? Math.max(0, stackRect.height - barRect.height - lift) + barHeight
				: stackRect === barRect
					? barHeight + lift
					: stackRect.height;
			const stackWidth = expanding
				? Math.max(stackRect.width, barWidth)
				: stackRect.width || barWidth;
			// Toasts sit above the stack, and they are just as visible: a toast pushed off the top
			// of the screen is an error nobody reads.
			const effectiveBottom =
				windowsHud && barBottomPxRef.current !== null
					? barBottomPxRef.current
					: HUD_BAR_BOTTOM + below;
			setHudToastBottom(
				computeHudToastBottom(stackHeight) + Math.max(0, effectiveBottom - HUD_BAR_BOTTOM),
			);
			const visible = addHudToastsToStack(
				{ width: stackWidth, height: stackHeight },
				hudToastsHeightRef.current,
			);
			if (takeUiStartedRef.current) {
				visible.width = Math.max(visible.width, idleBarRef.current.width);
				visible.height = Math.max(visible.height, idleBarRef.current.height);
			} else if (!expanding && barWidth > 0 && barHeight > 0) {
				idleBarRef.current = { width: barWidth, height: barHeight };
			}
			const contentFor = (size: { width: number; height: number }) => ({
				x: (size.width - visible.width) / 2,
				y: size.height - effectiveBottom - visible.height,
				width: visible.width,
				height: visible.height,
			});
			// Computed from the allocation too, never read off stackRect: right after a
			// resize the observer fires while the old viewport is still laid out, and a
			// measured position would hand the main process a rect from a window it has
			// already replaced — the next flip then anchors on it and walks the bar (#951).
			const currentContent = contentFor(allocated);
			const grantedContent = contentFor(granted);

			if (!needsResize && !anchorViewport) {
				const last = lastSentHudContentRef.current;
				const contentChanged =
					!last ||
					last.width !== currentContent.width ||
					last.height !== currentContent.height ||
					Math.abs(last.x - currentContent.x) >= 1 ||
					Math.abs(last.y - currentContent.y) >= 1;
				if (windowsHud && orientationChanged) {
					// Reduced motion skips the spring and its cleanup.
					allocated.orientation = trayLayout;
					lastSentHudContentRef.current = currentContent;
					window.electronAPI.setHudOverlayContent(currentContent, true);
					return;
				}
				if (!contentChanged) return;
				// No resize, but the stack changed inside the reserve (the bar grew, a
				// popover opened), and the main process must keep it on screen.
				lastSentHudContentRef.current = currentContent;
				window.electronAPI.setHudOverlayContent?.(currentContent);
				return;
			}

			allocated.orientation = trayLayout;
			allocated.width = granted.width;
			allocated.height = granted.height;
			lastSentHudContentRef.current = grantedContent;
			if (anchorViewport && onResize) {
				return resizeHud(granted.width, granted.height, grantedContent, anchorViewport, onResize);
			}
			window.electronAPI.setHudOverlaySize(
				granted.width,
				granted.height,
				grantedContent,
				anchorViewport,
			);
		},
		[below, captureBarDims, isVertical, trayLayout, windowsHud],
	);

	const hudResizeObserverRef = useRef<ResizeObserver | null>(null);
	const latestMeasure = useRef(measureHudSize);
	const cancelGlide = useRef<(() => void) | undefined>(undefined);

	useLayoutEffect(() => {
		if (prevTrayLayoutRef.current !== trayLayout) {
			cancelSpring.current?.();
			verticalRecLiftRef.current = 0;
			if (hudBarRef.current) hudBarRef.current.style.marginBottom = "";
			prevTrayLayoutRef.current = trayLayout;
		}
		latestMeasure.current = measureHudSize;
		const controls = controlsRef.current;
		if (previousTake.current !== takeUiStarted) {
			cancelOrientation.current?.();
			const bar = hudBarRef.current;
			const from =
				morphFreezeRef.current && bar
					? { w: bar.offsetWidth, h: bar.offsetHeight }
					: lastBarDimsRef.current;
			morphFreezeRef.current = false;
			cancelSpring.current?.();
			cancelGlide.current?.();
			cancelGlide.current = undefined;
			if (!takeUiStarted) measureHudSize();
			previousTake.current = takeUiStarted;
			if (bar && controls && from) {
				const to = {
					w: Math.ceil(controls.offsetWidth),
					h: Math.ceil(controls.offsetHeight),
				};
				const fromRecord = recordRef.current;
				const toRecord = recordFrame(controls);
				const startLift = verticalRecLiftRef.current;
				let lift = 0;
				if (isVertical && takeUiStarted && fromRecord && toRecord) {
					const cap = bar.getBoundingClientRect();
					const row = controls.getBoundingClientRect();
					const idleCenter = fromRecord.rect.top + fromRecord.rect.height / 2;
					const recCenter = toRecord.rect.top - row.top + toRecord.rect.height / 2;
					const rawLift = Math.round(cap.bottom - (idleCenter + to.h - recCenter));
					lift = Math.max(0, Math.min(rawLift, Math.max(0, Math.round(from.h - to.h))));
				}
				const shift = lift - startLift;
				verticalRecLiftRef.current = lift;
				morphFreezeRef.current = true;
				hudResizeObserverRef.current?.unobserve(bar);
				const glide = glideRecord(fromRecord, toRecord, controls, takeUiStarted, shift);
				cancelGlide.current = glide?.cancel;
				cancelSpring.current = animateCapsuleSpring(
					bar,
					from,
					to,
					() => {
						if (!morphFreezeRef.current) return;
						morphFreezeRef.current = false;
						bar.style.marginBottom = lift > 0 ? `${lift}px` : "";
						glide?.finish();
						cancelGlide.current = undefined;
						const current = hudBarRef.current;
						if (current) hudResizeObserverRef.current?.observe(current);
						latestMeasure.current();
						recordRef.current = recordFrame(controlsRef.current);
					},
					(p) => {
						if (isVertical) {
							bar.style.marginBottom = `${(startLift + shift * p).toFixed(2)}px`;
						}
						glide?.paint(p);
					},
				);
			}
		}
		if (!morphFreezeRef.current) {
			captureBarDims();
			recordRef.current = recordFrame(controls);
		}
	});

	useLayoutEffect(() => {
		const bar = hudBarRef.current;
		return () => {
			cancelOrientation.current?.();
			morphFreezeRef.current = false;
			cancelSpring.current?.();
			cancelGlide.current?.();
			verticalRecLiftRef.current = 0;
			if (bar) bar.style.marginBottom = "";
		};
	}, []);

	useEffect(() => {
		const observer = new ResizeObserver(() => measureHudSize());
		hudResizeObserverRef.current = observer;
		if (hudBarRef.current && !morphFreezeRef.current) observer.observe(hudBarRef.current);
		if (hudNoticesRef.current) observer.observe(hudNoticesRef.current);
		if (hudAnchorRef.current) observer.observe(hudAnchorRef.current);
		measureHudSize();
		return () => {
			observer.disconnect();
			hudResizeObserverRef.current = null;
		};
	}, [measureHudSize]);

	// Toasts come and go inside sonner, which no ResizeObserver here sees: its toasts are
	// absolutely positioned, so nothing around them changes size. What it does change is its
	// own markup: a toast added or marked removed, and the front toast's height it measures
	// and writes on the list. Watch that, and re-measure when the height they take changes.
	useEffect(() => {
		const toaster = hudToasterRef.current;
		if (!toaster) return;
		const onToastsChange = () => {
			const list = toaster.querySelector<HTMLElement>("[data-sonner-toaster]");
			const count = list
				? list.querySelectorAll("[data-sonner-toast]:not([data-removed='true'])").length
				: 0;
			const frontHeight = Number.parseFloat(
				list?.style.getPropertyValue("--front-toast-height") ?? "",
			);
			const height = computeHudToastsHeight(frontHeight, count);
			if (height === hudToastsHeightRef.current) return;
			hudToastsHeightRef.current = height;
			measureHudSize();
		};
		const observer = new MutationObserver(onToastsChange);
		observer.observe(toaster, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["style", "data-removed"],
		});
		return () => observer.disconnect();
	}, [measureHudSize]);

	// Screen-derived caps follow the display the HUD is on: after a drag onto a
	// shorter display, a tall vertical tray would otherwise overflow its work area.
	useEffect(() => {
		const onScreenChange = () => {
			hudAnchorRef.current?.style.setProperty("--hud-bar-max-h", hudBarMaxHeightCss());
			measureHudSize();
		};
		// Chromium's Screen is an EventTarget; TypeScript's DOM lib does not say so yet.
		const hudScreen = window.screen as Screen & Partial<EventTarget>;
		hudScreen.addEventListener?.("change", onScreenChange);
		if (windowsHud) window.addEventListener("resize", onScreenChange);
		return () => {
			hudScreen.removeEventListener?.("change", onScreenChange);
			window.removeEventListener("resize", onScreenChange);
		};
	}, [measureHudSize, windowsHud]);

	const observeHudElement = useCallback(
		<T extends HTMLElement>(el: T | null, ref: React.MutableRefObject<T | null>) => {
			const observer = hudResizeObserverRef.current;
			if (ref.current && observer) observer.unobserve(ref.current);
			ref.current = el;
			if (el && observer && (ref !== hudBarRef || !morphFreezeRef.current)) {
				observer.observe(el);
			}
			measureHudSize();
		},
		[measureHudSize],
	);
	const setHudBarEl = useCallback(
		(el: HTMLDivElement | null) => observeHudElement(el, hudBarRef),
		[observeHudElement],
	);
	const setHudNoticesEl = useCallback(
		(el: HTMLDivElement | null) => observeHudElement(el, hudNoticesRef),
		[observeHudElement],
	);
	const setPopoverEl = useCallback((el: HTMLDivElement | null) => {
		popoverRef.current = el;
	}, []);

	// Absolute children of the transformed anchor stay out of its measured stack.
	// Opening or scrolling a picker must never move the bar under the pointer.
	useLayoutEffect(() => {
		const panel = popoverRef.current;
		const bar = hudBarRef.current;
		const anchor = hudAnchorRef.current;
		if (!windowsHud || !isPopoverOpen || !panel || !bar || !anchor) return;
		const place = () => {
			panel.style.position = "absolute";
			const layout = hudPlacement(bar.getBoundingClientRect(), hudWorkArea(), isVertical);
			const origin = anchor.getBoundingClientRect();
			panel.style.maxWidth = `${Math.max(0, layout.width)}px`;
			const menuCap = isLanguageMenuOpen ? HUD_POPOVER_MAX_HEIGHT : HUD_MODAL_MAX_HEIGHT;
			const cap = sourceOpen ? 420 : menuCap;
			panel.style.maxHeight = `${Math.max(0, Math.min(cap, layout.height))}px`;
			const point = layout.position(panel.offsetWidth, panel.offsetHeight);
			panel.style.left = `${point.left - origin.left}px`;
			panel.style.top = `${point.top - origin.top}px`;
			panel.style.zIndex = "10";
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(panel);
		observer.observe(anchor);
		window.addEventListener("resize", place);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", place);
		};
	}, [windowsHud, isVertical, sourceOpen, isLanguageMenuOpen, isPopoverOpen]);

	const hasNotices =
		Boolean(systemLocaleSuggestion) ||
		softwareEncoderFallbackNoticeVisible ||
		Boolean(lastSavedTake);

	// Keep notices anchored to the bar even while native window resizing is frozen.
	// biome-ignore lint/correctness/useExhaustiveDependencies: Notice content changes require placement before paint.
	useLayoutEffect(() => {
		const noticeEl = hudNoticesRef.current;
		const bar = hudBarRef.current;
		const anchor = hudAnchorRef.current;
		if (!windowsHud || !hasNotices || !noticeEl || !bar || !anchor) return;
		const placeNotice = () => {
			const barRect = bar.getBoundingClientRect();
			const origin = anchor.getBoundingClientRect();
			const layout = hudPlacement(barRect, hudWorkArea(), isVertical);
			noticeEl.style.maxWidth = `${Math.max(0, layout.width)}px`;
			noticeEl.style.maxHeight = `${Math.max(0, layout.height)}px`;
			const point = layout.position(noticeEl.offsetWidth, noticeEl.offsetHeight);
			noticeEl.style.left = `${point.left - origin.left}px`;
			noticeEl.style.top = `${point.top - origin.top}px`;
		};
		placeNotice();
		const observer = new ResizeObserver(placeNotice);
		observer.observe(noticeEl);
		observer.observe(bar);
		observer.observe(anchor);
		window.addEventListener("resize", placeNotice);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", placeNotice);
		};
	}, [
		windowsHud,
		isVertical,
		hasNotices,
		lastSavedTake,
		systemLocaleSuggestion,
		recording,
		saving,
	]);

	const { edge, collapsed, setHovered, setDragging } = useHudDock(
		controlsLocked || isPopoverOpen || hasNotices,
	);
	const [dismissSeq, setDismissSeq] = useState(0);
	const dismissTooltips = useCallback(() => setDismissSeq((seq) => seq + 1), []);
	const hudLayout = useMemo(
		() => ({ vertical: isVertical, dismissSeq, collapsed, takeUiStarted }),
		[isVertical, dismissSeq, collapsed, takeUiStarted],
	);

	useEffect(() => {
		window.addEventListener("blur", dismissTooltips);
		return () => window.removeEventListener("blur", dismissTooltips);
	}, [dismissTooltips]);

	const pointerOverHud = useRef(false);
	const hudIgnoreMouseEventsRef = useRef<boolean | undefined>(undefined);
	const setHudMouseEventsEnabled = useCallback(
		(enabled: boolean) => {
			const shouldIgnoreMouseEvents = !enabled && !isLinuxHud;
			if (hudIgnoreMouseEventsRef.current === shouldIgnoreMouseEvents) {
				return;
			}
			hudIgnoreMouseEventsRef.current = shouldIgnoreMouseEvents;
			window.electronAPI?.setHudOverlayIgnoreMouseEvents?.(shouldIgnoreMouseEvents);
		},
		[isLinuxHud],
	);

	useEffect(() => {
		setHudMouseEventsEnabled(false);
		return () => {
			// Through the wrapper, not the bridge under it: the wrapper owns
			// `hudIgnoreMouseEventsRef`, and a raw send here leaves that mirror
			// describing a state the main process has already left. The next run
			// then dedupes against a mirror that is wrong and sends nothing — under
			// StrictMode that is every mount, so the click-through path quietly
			// stops being exercised on the machine it is developed on.
			setHudMouseEventsEnabled(true);
		};
	}, [setHudMouseEventsEnabled]);

	// A popover reaches beyond the bar, and the gap between the two would otherwise
	// flip the window back to click-through mid-travel — so hold the overlay
	// interactive for as long as one is open, and hand control back to the
	// pointer-move tracking once it closes.
	useEffect(() => {
		setHudMouseEventsEnabled(isPopoverOpen);
	}, [isPopoverOpen, setHudMouseEventsEnabled]);

	useEffect(() => {
		if (collapsed) setHudMouseEventsEnabled(false);
	}, [collapsed, setHudMouseEventsEnabled]);

	// The way back out of click-through. Every other route below — pointerenter and
	// pointerdown on the bar, pointermove on the root — needs an event this document
	// stops receiving the moment the window goes input-transparent, which is what left
	// the HUD painted and permanently dead in #266 and again in #385. So the main
	// process samples the OS cursor and pushes it here instead, and the hit test is the
	// one `handleRootPointerMove` already runs, against the same layout: elementFromPoint
	// honours pointer-events, so a point over the transparent reserve resolves to the
	// root and correctly stays click-through.
	//
	// Only ever turns click-through OFF. Turning it back on is the DOM handlers' job,
	// and they are reliable by then — the window is receiving real input again.
	useEffect(() => {
		return window.electronAPI?.onHudOverlayCursor?.((x, y) => {
			const overInteractive = document
				.elementFromPoint(x, y)
				?.closest("[data-hud-interactive='true']");
			setHovered(Boolean(overInteractive));
			if (overInteractive) {
				setHudMouseEventsEnabled(true);
				return;
			}
			// Nothing interactive under the pointer: the pointer has left the bar. No mouseleave
			// reaches this document while it is input-transparent, so tooltips are closed from here.
			window.dispatchEvent(new CustomEvent("hud-pointer-left"));
		});
	}, [setHovered, setHudMouseEventsEnabled]);

	const defaultSourceName = t("sourceSelector.defaultSourceName");
	const [selectedSource, setSelectedSource] = useState(defaultSourceName);
	// Names the last pick in Apple's picker until a new one is made. It is only a name:
	// `hasSelectedSource` stays false, so Record still opens the picker first.
	const rememberedSourceName = useRememberedSourceName(hasSelectedSource);

	const applySelectedSource = useCallback(
		(source: ProcessedDesktopSource | null) => {
			if (source) {
				setSelectedSource(source.name);
				setHasSelectedSource(true);
				return;
			}

			setSelectedSource(defaultSourceName);
			setHasSelectedSource(false);
		},
		[defaultSourceName],
	);
	const deviceReadinessRef = useRef({
		recordingPrefsLoaded,
		cameraDevicesReady,
		micDevicesReady,
		microphoneEnabled,
		webcamEnabled,
	});
	const toggleRecordingRef = useRef(toggleRecording);
	const startWhenDevicesReadyInFlight = useRef<Promise<void> | null>(null);
	useLayoutEffect(() => {
		deviceReadinessRef.current = {
			recordingPrefsLoaded,
			cameraDevicesReady,
			micDevicesReady,
			microphoneEnabled,
			webcamEnabled,
		};
		toggleRecordingRef.current = toggleRecording;
	}, [
		recordingPrefsLoaded,
		cameraDevicesReady,
		micDevicesReady,
		microphoneEnabled,
		webcamEnabled,
		toggleRecording,
	]);
	const startWhenDevicesReady = useCallback(() => {
		if (startWhenDevicesReadyInFlight.current) {
			return startWhenDevicesReadyInFlight.current;
		}
		let settle!: () => void;
		const pending = new Promise<void>((resolve) => {
			settle = resolve;
		});
		startWhenDevicesReadyInFlight.current = pending;
		setWaitingForDevices(true);
		void (async () => {
			try {
				for (let attempt = 0; attempt < 100; attempt++) {
					const ready = deviceReadinessRef.current;
					if (
						ready.recordingPrefsLoaded &&
						(!ready.webcamEnabled || ready.cameraDevicesReady) &&
						(!ready.microphoneEnabled || ready.micDevicesReady)
					) {
						toggleRecordingRef.current();
						return;
					}
					await new Promise((resolve) => setTimeout(resolve, 25));
				}
				console.warn("Recording did not start because device preferences could not be resolved.");
			} finally {
				if (startWhenDevicesReadyInFlight.current === pending) {
					startWhenDevicesReadyInFlight.current = null;
					setWaitingForDevices(false);
				}
				settle();
			}
		})();
		return pending;
	}, []);

	// The main process pushes every change through `onSelectedSourceChanged`, so
	// this only needs one read to seed the initial value (plus one on focus, in
	// case a change was missed while this window was gone). The old 500ms poll ran
	// two IPC round-trips a second, forever, for a value that is event-driven.
	useEffect(() => {
		let cancelled = false;
		let regionRevision = 0;
		const applyRegion = (armed: Awaited<ReturnType<typeof window.electronAPI.getArmedRegion>>) => {
			setRegion(armed);
			setPendingRegion(armed);
		};
		const stopRegion = window.electronAPI?.onArmedRegionChanged?.((armed) => {
			regionRevision++;
			applyRegion(armed);
		});

		const refreshSelectedSource = async () => {
			if (!window.electronAPI) {
				return;
			}

			try {
				const source = await window.electronAPI.getSelectedSource();
				if (!cancelled) {
					applySelectedSource(source);
					// A region dragged in the last session was re-armed by the main process before
					// this ran: adopt it as the selection, or the bar claims nothing is picked while
					// a rectangle is on screen and Record would open the picker instead.
					const revision = regionRevision;
					const armed = await window.electronAPI.getArmedRegion?.();
					if (!cancelled && revision === regionRevision) applyRegion(armed ?? null);
					// Ask main to attach the highlight frame to whatever is selected, whoever picked
					// it: a remembered source restored at launch never goes through the picker, and
					// the frame has to be on the window before the user presses record.
					void window.electronAPI.syncWindowHighlight?.().catch(() => undefined);
				}
			} catch (error) {
				console.warn("Failed to refresh selected source:", error);
			}
		};

		void refreshSelectedSource();
		window.addEventListener("focus", refreshSelectedSource);

		return () => {
			cancelled = true;
			stopRegion?.();
			window.removeEventListener("focus", refreshSelectedSource);
		};
	}, [applySelectedSource, setPendingRegion]);

	useEffect(() => {
		const cleanupSourceChanged = window.electronAPI?.onSelectedSourceChanged?.((source) => {
			applySelectedSource(source);
			// Enumeration can refresh a title or restore a remembered source. Only the
			// inline picker's explicit confirmation may start a Windows take.
			if (windowsHud || !source) return;
			if (!recordAfterSourceSelectionRef.current || recording) {
				return;
			}

			recordAfterSourceSelectionRef.current = false;
			void startWhenDevicesReady();
		});
		const cleanupSelectorClosed = window.electronAPI?.onSourceSelectorClosed?.(() => {
			recordAfterSourceSelectionRef.current = false;
		});

		return () => {
			cleanupSourceChanged?.();
			cleanupSelectorClosed?.();
		};
	}, [applySelectedSource, recording, startWhenDevicesReady, windowsHud]);

	// Record's last resort before the picker. The mount-time restore is asynchronous, so a click
	// that lands early sees no selection and used to open the picker for a source the user had
	// already picked; asking once more settles it. Only an empty answer earns the picker.
	const restoreSelectedSource = useCallback(async (): Promise<boolean> => {
		try {
			const source = await window.electronAPI?.getSelectedSource?.();
			if (!source) {
				return false;
			}
			applySelectedSource(source);
			void window.electronAPI?.syncWindowHighlight?.().catch(() => undefined);
			return true;
		} catch {
			return false;
		}
	}, [applySelectedSource]);

	const openSourceSelector = useCallback(async () => {
		if (windowsHud) {
			setIsDeviceSettingsOpen(false);
			setIsLanguageMenuOpen(false);
			setSourceOpen(true);
			return { opened: true, reason: undefined };
		}
		// A missing macOS permission is handled on the main side: it opens the permissions
		// window and answers `screen-access-required`, so there is nothing to retry here.
		if (window.electronAPI) {
			return await window.electronAPI.openSourceSelector();
		}

		return { opened: false, reason: "electron-api-unavailable" };
	}, [windowsHud]);

	const handleRecordButtonClick = useCallback(
		(sourceSelectedOverride?: boolean) => {
			if (saving) {
				return;
			}
			if (recording) {
				toggleRecording();
				return;
			}
			// Linux never detours through the in-app picker: there is nothing for
			// it to select, and waiting for a selection that can never arrive left
			// the record button opening a modal instead of recording.
			// A region counts as a source. The rectangle is a slice of one display, so selecting it is
			// already "what am I recording"; demanding a source pick on top of it was the conflict.
			const sourceSelected =
				portalOwnsSource || (sourceSelectedOverride ?? hasSelectedSource) || Boolean(region);
			if (!sourceSelected && !recording) {
				// Set before anything awaits: a selection pushed while the restore is in flight has to
				// be honoured too, which is how "click Record, then pick" records by itself.
				recordAfterSourceSelectionRef.current = true;
				void (async () => {
					if (await restoreSelectedSource()) {
						// A pushed selection clears the flag and starts the take itself; only a restore
						// that lands with the flag still set is the one that has to start it here.
						if (!recordAfterSourceSelectionRef.current) {
							return;
						}
						recordAfterSourceSelectionRef.current = false;
						await startWhenDevicesReady();
						return;
					}
					if (!recordAfterSourceSelectionRef.current) return;
					const result = await openSourceSelector().catch(() => ({
						opened: false,
						reason: "electron-api-unavailable" as const,
					}));
					if (result.opened) {
						return;
					}
					recordAfterSourceSelectionRef.current = false;
					// The main process is the authority on who owns the choice,
					// and it answers synchronously. `portalOwnsSource` is resolved
					// over IPC, so for a moment after mount it still reads false —
					// and a Record click landing in that window used to open a
					// selector that refused, leaving the click doing nothing at
					// all. Honouring the refusal starts the recording instead,
					// whatever the local state has caught up to.
					if (result.reason === "portal-owns-selection" && !recording) {
						void startWhenDevicesReady();
					}
				})();
				return;
			}

			void startWhenDevicesReady();
		},
		[
			hasSelectedSource,
			portalOwnsSource,
			openSourceSelector,
			recording,
			region,
			restoreSelectedSource,
			saving,
			startWhenDevicesReady,
			toggleRecording,
		],
	);
	const handleRecordClick = useCallback(() => {
		if (recordArmed && !recording) return;
		// And put the bar in front, so the timer and the stop button are where the user is looking.
		void window.electronAPI?.bringHudToFront?.().catch(() => undefined);
		handleRecordButtonClick();
	}, [handleRecordButtonClick, recordArmed, recording]);

	// The editor's Rec-mode stage sends this once it hands off to the HUD
	// (source + prefs already persisted via IPC), so the user doesn't have to
	// click Record a second time after "Start recording" reopens this window.
	// The auto-start signal can arrive before this window's own initial
	// `getSelectedSource` round-trip has resolved, so `hasSelectedSource` may
	// still be stale — fetch a fresh value here instead of trusting it, otherwise
	// auto-start can wrongly fall through to opening the source selector.
	const handleRecordButtonClickRef = useRef(handleRecordButtonClick);
	handleRecordButtonClickRef.current = handleRecordButtonClick;
	const hasSelectedSourceRef = useRef(hasSelectedSource);
	hasSelectedSourceRef.current = hasSelectedSource;
	useEffect(() => {
		return window.electronAPI?.onAutoStartRecording?.(() => {
			void (async () => {
				let sourceSelected = hasSelectedSourceRef.current;
				try {
					const source = await window.electronAPI?.getSelectedSource?.();
					sourceSelected = !!source;
					applySelectedSource(source ?? null);
				} catch (error) {
					console.warn("Failed to refresh selected source before auto-start:", error);
				}
				handleRecordButtonClickRef.current(sourceSelected);
			})();
		});
	}, [applySelectedSource]);

	const sendHudOverlayHide = useCallback(() => {
		window.electronAPI?.hudOverlayHide?.();
	}, []);
	const sendHudOverlayClose = useCallback(() => {
		window.electronAPI?.hudOverlayClose?.();
	}, []);
	const openStudio = useCallback(() => {
		if (!saving) window.electronAPI.switchToEditor();
	}, [saving]);
	const openNotes = useCallback(() => {
		if (!saving) window.electronAPI.openNotes();
	}, [saving]);

	/** Switches the HUD between horizontal and vertical tray layouts. */
	const toggleTrayLayout = useCallback(async () => {
		if (takeUiStartedRef.current || cancelOrientation.current) return;
		closePopovers();
		const nextLayout = isVertical ? "horizontal" : "vertical";
		pendingVerticalTopRef.current = null;
		const flip = (topAnchored: boolean) => {
			if (windowsHud) verticalFlipTopAnchoredRef.current = isVertical ? null : topAnchored;
			saveUserPreferences({ trayLayout: nextLayout });
			setTrayLayout(nextLayout);
		};
		const bar = hudBarRef.current;
		const anchor = hudAnchorRef.current;
		const controls = controlsRef.current;
		const selector = '[data-hud-orient="true"]';
		const button = bar?.querySelector<HTMLButtonElement>(selector);
		if (!bar) {
			flip(true);
			return;
		}
		const rect = bar.getBoundingClientRect();
		if (isVertical && rect.height > 0) verticalBarHeightRef.current = Math.ceil(rect.height);
		const expectedVerticalHeight =
			verticalBarHeightRef.current ??
			Math.min(WINDOWS_VERTICAL_BAR_RESERVE, computeHudBarMaxHeight(getAvailableScreenHeight()));
		const shouldAnchorTop = (roomBelow: number) => {
			if (!windowsHud) return isVertical || roomBelow - rect.top >= 680;
			if (isVertical) return verticalFlipTopAnchoredRef.current ?? true;
			return (
				roomBelow - rect.top >= expectedVerticalHeight &&
				window.innerHeight - rect.top >= expectedVerticalHeight + HUD_BAR_BOTTOM
			);
		};
		if (
			!anchor ||
			!controls ||
			!button?.offsetWidth ||
			!button.offsetHeight ||
			!bar.animate ||
			window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
		) {
			let topAnchored = true;
			if (windowsHud) {
				let roomBelow = 0;
				if (!isVertical) {
					const cancel = () => {
						cancelOrientation.current = undefined;
					};
					cancelOrientation.current = cancel;
					roomBelow = await window.electronAPI.getHudOverlayRoomBelow().catch(() => 0);
					if (cancelOrientation.current !== cancel) return;
					cancelOrientation.current = undefined;
				}
				topAnchored = shouldAnchorTop(roomBelow);
				if (!isVertical && topAnchored) pendingVerticalTopRef.current = rect.top;
				const height = isVertical ? 52 : expectedVerticalHeight;
				const bottom = topAnchored ? rect.top + height : rect.bottom;
				barBottomPxRef.current = clampHudBottom(window.innerHeight - bottom, height);
			}
			flip(topAnchored);
			return;
		}

		const { width: heroW, height: heroH } = button.getBoundingClientRect();

		cancelSpring.current?.();
		cancelGlide.current?.();
		cancelGlide.current = undefined;
		morphFreezeRef.current = true;
		hudResizeObserverRef.current?.unobserve(bar);
		let cancelled = false;
		cancelOrientation.current = () => {
			cancelled = true;
			cancelOrientation.current = undefined;
			anchor.style.bottom = "";
			anchor.style.top = "";
			anchor.style.flexDirection = "";
			morphFreezeRef.current = false;
			hudResizeObserverRef.current?.observe(bar);
			latestMeasure.current(windowsHud ? undefined : hudViewportRect(bar.getBoundingClientRect()));
		};
		const roomBelow = isVertical
			? 0
			: await window.electronAPI.getHudOverlayRoomBelow().catch(() => 0);
		const topAnchored = shouldAnchorTop(roomBelow);
		if (cancelled) return;
		const curRect = bar.getBoundingClientRect();
		anchor.style.bottom = topAnchored ? "auto" : `${window.innerHeight - curRect.bottom}px`;
		anchor.style.top = topAnchored ? `${curRect.top}px` : "auto";
		anchor.style.flexDirection = topAnchored ? "column" : "column-reverse";
		const old = button.getBoundingClientRect();
		const cx = curRect.left + curRect.width / 2;
		const circleHalf = 26;
		const cy = topAnchored ? curRect.top + circleHalf : curRect.bottom - circleHalf;
		const dx = old.left + old.width / 2 - cx;
		const dy = old.top + old.height / 2 - cy;
		const angle = isVertical ? -90 : 90;
		const circle = { w: 52, h: 52 };
		const hero = document.createElement("div");
		hero.className = styles.orientHero;
		hero.setAttribute("aria-hidden", "true");
		Object.assign(hero.style, {
			width: `${heroW}px`,
			height: `${heroH}px`,
			marginLeft: `${-heroW / 2}px`,
			top: topAnchored ? `${circleHalf}px` : "auto",
			bottom: topAnchored ? "auto" : `${circleHalf}px`,
			marginTop: topAnchored ? `${-heroH / 2}px` : "0",
			marginBottom: topAnchored ? "0" : `${-heroH / 2}px`,
			color: getComputedStyle(button).color,
		});
		for (const child of button.children) hero.append(child.cloneNode(true));
		anchor.append(hero);
		const paint = (x: number, y: number, rotation: number, halo: number) => {
			hero.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${rotation}deg)`;
			hero.style.setProperty("--orient-halo", String(halo));
		};

		const alignBar = (vertical: boolean) => {
			const alignment = topAnchored ? "flex-start" : "flex-end";
			bar.style.justifyContent = vertical ? alignment : "";
		};
		bar.dataset.orienting = "";
		alignBar(isVertical);
		paint(dx, dy, 0, 0);
		button.style.visibility = "hidden";
		let activeButton = button;
		let stop: (() => void) | undefined;
		const fades: Animation[] = [];
		const cleanup = (complete: boolean) => {
			stop?.();
			for (const fade of fades) fade.cancel();
			activeButton.style.visibility = "";
			hero.remove();
			bar.style.width = "";
			bar.style.height = "";
			delete bar.dataset.orienting;
			bar.style.justifyContent = "";
			const settled = bar.getBoundingClientRect();
			const settledViewport = hudViewportRect(settled);
			const unpin = () => {
				if (cancelOrientation.current !== unpin) return;
				cancelOrientation.current = undefined;
				anchor.style.bottom = "";
				anchor.style.top = "";
				anchor.style.flexDirection = "";
				morphFreezeRef.current = false;
				if (hudBarRef.current) hudResizeObserverRef.current?.observe(hudBarRef.current);
			};
			cancelOrientation.current = unpin;
			if (complete && windowsHud) {
				if (nextLayout === "vertical" && settled.height > 0) {
					verticalBarHeightRef.current = Math.ceil(settled.height);
				}
				const nextBottom = clampHudBottom(window.innerHeight - settled.bottom, settled.height);
				settledViewport.y = window.innerHeight - nextBottom - settled.height;
				barBottomPxRef.current = nextBottom;
				anchor.style.setProperty("--hud-bar-bottom", `${nextBottom}px`);
				unpin();
				hudAllocatedSizeRef.current.orientation = nextLayout;
				lastSentHudContentRef.current = settledViewport;
				window.electronAPI.setHudOverlayContent(settledViewport, true);
				latestMeasure.current();
				return;
			}
			if (!complete || !latestMeasure.current(settledViewport, unpin)) unpin();
		};
		cancelOrientation.current = () => cleanup(false);
		for (const child of controls.children) {
			if (child.contains(button)) continue;
			const box = child.getBoundingClientRect();
			const delta = isVertical ? cy - box.top - box.height / 2 : cx - box.left - box.width / 2;
			const transform = `translate${isVertical ? "Y" : "X"}(${delta}px)`;
			fades.push(
				child.animate([{ opacity: 1 }, { opacity: 0, transform }], {
					duration: 110,
					easing: "ease-out",
					fill: "forwards",
				}),
			);
		}
		const expand = () => {
			bar.style.width = "52px";
			bar.style.height = "52px";
			for (const fade of fades) fade.cancel();
			fades.length = 0;
			flushSync(() => {
				flip(topAnchored);
				setOrientSeq((s) => s + 1);
			});
			if (!cancelOrientation.current) return;
			alignBar(!isVertical);
			const row = controlsRef.current;
			const target = bar.querySelector<HTMLButtonElement>(selector);
			if (!row || !target) {
				cleanup(true);
				return;
			}
			activeButton = target;
			target.style.visibility = "hidden";
			hero.style.color = getComputedStyle(target).color;
			hero.replaceChildren();
			for (const child of target.children) hero.append(child.cloneNode(true));
			paint(0, 0, 0, 1);

			const rowRect = row.getBoundingClientRect();
			const targetRect = target.getBoundingClientRect();
			const targetW = rowRect.width;
			const targetH = rowRect.height;
			const x = targetRect.left - rowRect.left + targetRect.width / 2;
			const y = targetRect.top - rowRect.top + targetRect.height / 2;
			const targetDx = x - targetW / 2;
			const targetDy = topAnchored ? y - circleHalf : y - targetH + circleHalf;
			stop = animateCapsuleSpring(
				bar,
				circle,
				{ w: targetW, h: targetH },
				() => cleanup(true),
				(p) => {
					if (p === 1) paint(targetDx, targetDy, 0, 0);
					else paint(targetDx * p, targetDy * p, 0, 1 - p);
				},
				{ k: 540, c: 45, m: 0.9, tol: 0.35, vTol: 2 },
			);
		};
		stop = animateCapsuleSpring(
			bar,
			{ w: curRect.width, h: curRect.height },
			circle,
			expand,
			(p) => paint(dx * (1 - p), dy * (1 - p), angle * p, p),
			{ k: 920, c: 58, m: 0.9, tol: 4, vTol: 45 },
		);
	}, [closePopovers, isVertical, windowsHud]);

	/**
	 * Write a recording preference back to the main-process session store.
	 *
	 * The HUD is destroyed and rebuilt for every recording, so toggles and device
	 * choices need to share the same best-effort persistence path. Failing to
	 * persist a preference must not stop a recording.
	 */
	const persistRecordingPrefs = useCallback(
		(patch: {
			camEnabled?: boolean;
			camDeviceId?: string;
			camDeviceName?: string;
			camQuality?: WebcamQualityId;
			captureFps?: CaptureFps;
			windowAudioOnlyEnabled?: boolean;
			recordingAudioFormat?: RecordingAudioFormat;
			micEnabled?: boolean;
			micDeviceId?: string;
			micDeviceName?: string;
			systemAudioEnabled?: boolean;
			cursorCaptureMode?: "editable-overlay" | "system";
		}) => {
			void window.electronAPI?.setRecordingPrefs?.(patch).catch((error) => {
				console.warn("Failed to persist the device preference:", error);
			});
		},
		[],
	);

	const toggleSystemAudio = useCallback(() => {
		if (audioLocked) return;
		const next = !systemAudioEnabled;
		setSystemAudioEnabled(next);
		persistRecordingPrefs({ systemAudioEnabled: next });
	}, [audioLocked, persistRecordingPrefs, setSystemAudioEnabled, systemAudioEnabled]);

	const toggleCursorMode = useCallback(() => {
		if (controlsLocked) return;
		const next = cursorCaptureMode === "editable-overlay" ? "system" : "editable-overlay";
		setCursorCaptureMode(next);
		persistRecordingPrefs({ cursorCaptureMode: next });
	}, [controlsLocked, cursorCaptureMode, persistRecordingPrefs, setCursorCaptureMode]);

	// Refuses a microphone the OS does not list, as the camera toggle does (#995). A second
	// click while the check runs takes the first one back: the last click wins.
	const micTurningOn = useRef(false);
	// A take that starts while the check runs was decided without the microphone: keep it so.
	useEffect(() => {
		if (controlsLocked) micTurningOn.current = false;
	}, [controlsLocked]);
	const toggleMicrophone = useCallback(() => {
		if (audioLocked) return;
		if (microphoneEnabled) {
			setMicrophoneEnabled(false);
			persistRecordingPrefs({ micEnabled: false });
			return;
		}
		if (micTurningOn.current) {
			micTurningOn.current = false;
			return;
		}
		micTurningOn.current = true;
		void canTurnMicrophoneOn(tEditor).then((ok) => {
			const wanted = micTurningOn.current;
			micTurningOn.current = false;
			if (!ok || !wanted) return;
			setMicrophoneEnabled(true);
			persistRecordingPrefs({ micEnabled: true });
		});
	}, [audioLocked, microphoneEnabled, persistRecordingPrefs, setMicrophoneEnabled, tEditor]);

	const toggleWebcam = useCallback(() => {
		if (controlsLocked) return;
		const next = !webcamEnabled;
		void setWebcamEnabled(next).then((ok) => {
			if (ok) persistRecordingPrefs({ camEnabled: next });
		});
	}, [controlsLocked, persistRecordingPrefs, setWebcamEnabled, webcamEnabled]);

	// Selecting a device never switches it on. If the device is already live the
	// recorder re-acquires on the id change; if it isn't, this just records which
	// one the next toggle should use.
	const handleSelectMicDevice = useCallback(
		(device: MicrophoneDevice) => {
			setSelectedMicId(device.deviceId);
			setMicrophoneDeviceId(device.deviceId);
			setMicrophoneDeviceName(device.label);
			persistRecordingPrefs({ micDeviceId: device.deviceId, micDeviceName: device.label });
		},
		[persistRecordingPrefs, setMicrophoneDeviceId, setMicrophoneDeviceName, setSelectedMicId],
	);

	const handleSelectCameraDevice = useCallback(
		(device: CameraDevice) => {
			setSelectedCameraId(device.deviceId);
			setWebcamDeviceId(device.deviceId);
			setWebcamDeviceName(device.label);
			persistRecordingPrefs({ camDeviceId: device.deviceId, camDeviceName: device.label });
		},
		[persistRecordingPrefs, setSelectedCameraId, setWebcamDeviceId, setWebcamDeviceName],
	);

	const handleSelectCameraQuality = useCallback(
		(quality: WebcamQualityId) => {
			// The same guard the other controls carry. The gear is disabled mid-take,
			// but a settings panel already open stays mounted, so this stays
			// clickable. `webcamQuality` is a dependency of the webcam acquisition
			// effect: changing it re-runs that effect's cleanup, which stops every
			// track of the live stream -- the very stream the browser, macOS and
			// Linux paths are recording. The camera would end partway through the
			// take, silently.
			if (controlsLocked) return;
			setWebcamQuality(quality);
			persistRecordingPrefs({ camQuality: quality });
		},
		[controlsLocked, persistRecordingPrefs, setWebcamQuality],
	);

	// The same mid-take lock the other recording settings carry: the frame rate is read
	// when a take starts, so changing it now would only affect the *next* one — which is
	// exactly the kind of silent no-op that makes a settings panel feel broken.
	const handleSelectWindowAudioOnly = useCallback(
		(next: boolean) => {
			if (controlsLocked) return;
			setWindowAudioOnlyEnabled(next);
			persistRecordingPrefs({ windowAudioOnlyEnabled: next });
		},
		[controlsLocked, persistRecordingPrefs, setWindowAudioOnlyEnabled],
	);

	const handleSelectCaptureFps = useCallback(
		(fps: CaptureFps) => {
			if (controlsLocked) return;
			setCaptureFps(fps);
			persistRecordingPrefs({ captureFps: fps });
		},
		[controlsLocked, persistRecordingPrefs, setCaptureFps],
	);

	useEffect(() => {
		if (!isDeviceSettingsOpen) return;
		let active = true;
		let pendingIcon = true;
		const unsubscribe = window.electronAPI?.onAppIconStyleChanged?.((style) => {
			pendingIcon = false;
			setAppIconStyle(style);
		});
		void window.electronAPI
			?.getAppIconStyle?.()
			.then((style) => {
				if (pendingIcon) setAppIconStyle(style);
			})
			.catch((error) => console.warn("[app-icon] Could not load preference", error));
		window.electronAPI?.stt
			?.getSettings?.()
			.then(({ skipVad }) => {
				if (active) setSkipSttVad(skipVad);
			})
			.catch((error) => console.warn("[stt] Could not load settings", error));
		return () => {
			pendingIcon = false;
			unsubscribe?.();
			active = false;
		};
	}, [isDeviceSettingsOpen]);

	const handleSelectAppIconStyle = useCallback(async (style: "glass" | "classic") => {
		try {
			const next = await window.electronAPI?.setAppIconStyle?.(style);
			if (next) setAppIconStyle(next);
		} catch (error) {
			console.warn("[app-icon] Could not save preference", error);
		}
	}, []);

	const handleSelectSkipSttVad = useCallback(async (skipVad: boolean) => {
		try {
			const settings = await window.electronAPI?.stt?.setSettings?.({ skipVad });
			if (settings) setSkipSttVad(settings.skipVad);
		} catch (error) {
			console.warn("[stt] Could not change silence filtering", error);
		}
	}, []);

	// Applies to the NEXT take, exactly like the frame rate: the current one is already being
	// written. No lock on the control — flipping it mid-take is harmless, it just takes effect
	// on the take after.
	const handleSelectRecordingAudioFormat = useCallback(
		(format: RecordingAudioFormat) => {
			setRecordingAudioFormat(format);
			persistRecordingPrefs({ recordingAudioFormat: format });
		},
		[persistRecordingPrefs, setRecordingAudioFormat],
	);

	const toggleDeviceSettings = useCallback(() => {
		if (controlsLocked) return;
		if (sourceOpen) closePopovers();
		setIsLanguageMenuOpen(false);
		setIsDeviceSettingsOpen((open) => !open);
	}, [controlsLocked, sourceOpen, closePopovers]);

	const closeDeviceSettings = useCallback(() => {
		setIsDeviceSettingsOpen(false);
	}, []);

	// The takes land in a folder the app owns (userData/recordings, or wherever the user
	// pointed it), so "where did my recording go?" needs a door to it. The path is resolved
	// in main on every click rather than cached here: the recorder's settings can move it
	// while this window is open.
	// Region capture. The picker is a separate full-screen window, so this awaits its answer and
	// then arms the hook: the next take records only the rectangle, and a cancelled pick (null)
	// puts the bar back to recording the whole display.
	const pickRegion = useCallback(() => {
		void window.electronAPI
			?.openRegionPicker?.(null)
			.catch((err) => console.warn("[hud] region picker failed:", err));
	}, []);

	const openRecordingsFolder = useCallback(() => {
		void window.electronAPI
			?.getRecordingsDir?.()
			.then((dir) => (dir?.path ? window.electronAPI.revealInFolder(dir.path) : undefined))
			.catch((err) => console.warn("[hud] couldn't open the recordings folder:", err));
	}, []);

	// The three answers to "the take is saved": open it in the studio, show it in the folder, or
	// just put the offer away. Opening the studio is what upstream did on its own.
	const openSavedTakeInStudio = useCallback(() => {
		clearLastSavedTake();
		void window.electronAPI?.switchToEditor?.().catch((err) => {
			console.warn("[hud] couldn't open the studio:", err);
		});
	}, [clearLastSavedTake]);

	const revealSavedTake = useCallback(
		(renamedPath?: string) => {
			const savedPath = renamedPath ?? lastSavedTake?.path;
			if (!savedPath) {
				openRecordingsFolder();
				return;
			}
			void window.electronAPI
				?.revealInFolder?.(savedPath)
				.catch((err) => console.warn("[hud] couldn't reveal the take:", err));
		},
		[lastSavedTake, openRecordingsFolder],
	);

	// A new take makes the previous offer stale: leaving it up would let the user "open the
	// studio" onto the take they just replaced.
	useEffect(() => {
		if (recording && lastSavedTake) clearLastSavedTake();
	}, [recording, lastSavedTake, clearLastSavedTake]);

	const toggleLanguageMenu = useCallback(() => {
		if (saving) return;
		if (sourceOpen) closePopovers();
		setIsDeviceSettingsOpen(false);
		setIsLanguageMenuOpen((open) => !open);
	}, [saving, sourceOpen, closePopovers]);

	const handleSelectLocale = useCallback(
		(nextLocale: string) => {
			setLocale(nextLocale as Parameters<typeof setLocale>[0]);
			resolveSystemLocaleSuggestion();
			setIsLanguageMenuOpen(false);
		},
		[resolveSystemLocaleSuggestion, setLocale],
	);

	const enableHudMouseEvents = useCallback(() => {
		setHovered(true);
		setHudMouseEventsEnabled(true);
	}, [setHovered, setHudMouseEventsEnabled]);

	// ---------------------------------------------------------------------------
	// Dragging
	//
	// Deltas are absolute (total travel since pointerdown), not incremental: the
	// main process pins the window's origin at drag start and every move is
	// `origin + delta`. Accumulating per-frame deltas instead meant every rounded
	// setPosition compounded, and a dropped message drifted permanently. Absolute
	// deltas are self-correcting, and there's no requestAnimationFrame in the path
	// — pointermove is already delivered at most once per frame, so the rAF only
	// ever added a frame of latency to a gesture the user is watching.
	// ---------------------------------------------------------------------------
	const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
	const lastDragDeltaRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

	const handleHudDragPointerDown = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			event.preventDefault();
			event.stopPropagation();
			setHudMouseEventsEnabled(true);
			event.currentTarget.setPointerCapture(event.pointerId);
			dragOriginRef.current = { x: event.screenX, y: event.screenY };
			lastDragDeltaRef.current = { x: 0, y: 0 };
			isDraggingHudRef.current = true;
			pendingVerticalTopRef.current = null;
			verticalFlipTopAnchoredRef.current = null;
			setDragging(true);
			window.electronAPI?.beginHudOverlayDrag?.();
		},
		[setDragging, setHudMouseEventsEnabled],
	);

	const handleHudDragPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		const origin = dragOriginRef.current;
		if (!origin) return;
		const deltaX = event.screenX - origin.x;
		const deltaY = event.screenY - origin.y;
		const last = lastDragDeltaRef.current;
		if (last.x === deltaX && last.y === deltaY) return;
		lastDragDeltaRef.current = { x: deltaX, y: deltaY };
		window.electronAPI?.dragHudOverlayTo?.(deltaX, deltaY);
	}, []);

	const handleHudDragPointerEnd = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (!dragOriginRef.current) return;
			dragOriginRef.current = null;
			if (event.currentTarget.hasPointerCapture(event.pointerId)) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			isDraggingHudRef.current = false;
			setDragging(false);
			setHovered(!!hudBarRef.current?.matches(":hover"));
			window.electronAPI?.endHudOverlayDrag?.();
			measureHudSize();
		},
		[measureHudSize, setDragging, setHovered],
	);

	const handleRootPointerMove = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			// The pointer is captured by the drag handle anyway; skip the DOM walk.
			if (isDraggingHudRef.current) return;
			const target = event.target as HTMLElement | null;
			const interactive = Boolean(target?.closest("[data-hud-interactive='true']"));
			if (!interactive && pointerOverHud.current) dismissTooltips();
			pointerOverHud.current = interactive;
			setHovered(interactive);
			setHudMouseEventsEnabled(isPopoverOpen || interactive);
		},
		[dismissTooltips, isPopoverOpen, setHovered, setHudMouseEventsEnabled],
	);

	const handlePointerLeave = useCallback(() => {
		pointerOverHud.current = false;
		dismissTooltips();
		setHovered(false);
		if (!isPopoverOpen && !isDraggingHudRef.current) {
			setHudMouseEventsEnabled(false);
		}
	}, [dismissTooltips, isPopoverOpen, setHovered, setHudMouseEventsEnabled]);

	const dismissSoftwareFallbackForever = useCallback(() => {
		dismissSoftwareEncoderFallbackNotice(true);
	}, [dismissSoftwareEncoderFallbackNotice]);
	const dismissSoftwareFallbackOnce = useCallback(() => {
		dismissSoftwareEncoderFallbackNotice();
	}, [dismissSoftwareEncoderFallbackNotice]);

	// The Record button says what pressing it does. The source's name lives on the source
	// button, and naming it here as well is what made this button read "Display 1".
	//
	// On Linux the ScreenCast portal owns the choice, so there is no in-app selection to
	// demand: the idle label says what pressing record will do, and the portal reports a
	// KIND, never a window title, so no source is named at all. Naming a source we were never
	// told is what put a window's name on a full-screen recording.
	const recordLabel = saving
		? t("recording.saving")
		: recording
			? t("recording.stop")
			: portalOwnsSource
				? t("recording.systemPicker")
				: hasSelectedSource
					? t("recording.start")
					: t("recording.selectSource");

	// Stable identity, or the panel's memo boundary would break on every parent
	// render — including the once-a-second one during a recording.
	const deviceSettingsLabels = useMemo<HudDeviceSettingsLabels>(
		() => ({
			title: t("deviceSettings.title"),
			folder: tEditor("rec.recordingsFolder"),
			screenshot: locale === "zh-CN" ? "设置" : locale === "ja-JP" ? "設定" : "Settings",
			updateStatus: {
				checking: locale === "zh-CN" ? "正在检查…" : locale === "zh-TW" ? "正在檢查…" : "Checking…",
				downloading: tCommon("actions.downloadUpdate"),
				current: tCommon("updates.current", { currentVersion: appInfo?.version ?? "" }),
				ready:
					locale === "zh-CN" ? "可以安装" : locale === "zh-TW" ? "可以安裝" : "Ready to install",
				checkError: tCommon("updates.failed"),
				downloadError: tCommon("updates.downloadFailed"),
				retry: tCommon("actions.checkForUpdates"),
			},
			update:
				appInfo?.canCheckForUpdates && !recording && !saving
					? updateBadge
						? tCommon("actions.updateTo", { version: updateBadge.version })
						: tCommon("actions.checkForUpdates")
					: undefined,
			apply: !!updateBadge,
			close: t("deviceSettings.close"),
			microphone: t("audio.inputDevice"),
			camera: t("webcam.cameraDevice"),
			micLevel: t("deviceSettings.micLevel"),
			micHint: t("deviceSettings.micHint"),
			noMicrophones: t("deviceSettings.noMicrophones"),
			searching: t("webcam.searching"),
			noCameras: t("webcam.noneFound"),
			cameraUnavailable: t("webcam.unavailable"),
			preview: t("deviceSettings.preview"),
			previewUnavailable: t("deviceSettings.previewUnavailable"),
			about: t("deviceSettings.about"),
			cameraQuality: t("webcam.quality"),
			windowAudioOnly: t("deviceSettings.windowAudioOnly"),
			windowAudioOnlyWindow: t("deviceSettings.windowAudioOnlyWindow"),
			windowAudioOnlyAll: t("deviceSettings.windowAudioOnlyAll"),
			windowAudioOnlyHint: t("deviceSettings.windowAudioOnlyHint"),
			captureFps: t("deviceSettings.captureFps"),
			captureFpsOptions: {
				30: t("deviceSettings.captureFps30"),
				60: t("deviceSettings.captureFps60"),
			},
			hudTheme: t("deviceSettings.hudTheme"),
			hudThemeGlassLight: t("deviceSettings.hudThemeGlassLight"),
			hudThemeGlassDark: t("deviceSettings.hudThemeGlassDark"),
			appIcon: t("deviceSettings.appIcon"),
			appIconGlass: t("deviceSettings.appIconGlass"),
			appIconClassic: t("deviceSettings.appIconClassic"),
			sttVad: t("deviceSettings.sttVad"),
			sttVadFilter: t("deviceSettings.sttVadFilter"),
			sttVadSkip: t("deviceSettings.sttVadSkip"),
			sttVadHint: t("deviceSettings.sttVadHint"),
			recordingAudioFormat: t("deviceSettings.recordingAudioFormat"),
			recordingAudioFormatOptions: {
				none: t("deviceSettings.recordingAudioNone"),
				wav: t("deviceSettings.recordingAudioWav"),
				mp3: t("deviceSettings.recordingAudioMp3"),
			},
			cameraQualityOptions: {
				"1080p": t("webcam.quality1080p"),
				"1440p": t("webcam.quality1440p"),
				"2160p": t("webcam.quality2160p"),
			},
		}),
		[t, tCommon, tEditor, appInfo, recording, saving, updateBadge, locale],
	);

	const versionLabel = appInfo ? t("deviceSettings.version", { version: appInfo.version }) : null;
	const audioButtons = (
		<>
			<HudSystemAudioButton
				enabled={systemAudioEnabled}
				locked={saving}
				name={t("audio.systemAudio")}
				tooltip={t("tooltips.systemAudio")}
				onClick={toggleSystemAudio}
			/>
			{microphoneOffered && (
				<HudMicButton
					enabled={microphoneEnabled}
					locked={saving}
					name={t("audio.microphone")}
					tooltip={t("tooltips.microphone")}
					onClick={toggleMicrophone}
				/>
			)}
		</>
	);
	const notesButton = !isLinuxHud && (
		<HudNotesButton disabled={saving} label={t("tooltips.openNotes")} onClick={openNotes} />
	);

	return (
		// Avoid w-screen/h-screen: 100vw can exceed the inner layout width when scrollbars
		// affect the viewport (Windows), causing a horizontal scrollbar (issue #305).
		<div
			// No `electronDrag` here. This root is the whole 820x560 window, nearly all of
			// it invisible, and a drag region is honoured by the compositor whether or not
			// anything is painted there. On Windows/macOS that stayed hidden because
			// `setIgnoreMouseEvents` makes the transparent area input-transparent at the OS
			// level; on Linux that call is a no-op, so pressing empty space next to the bar
			// dragged the HUD from a spot the user was aiming *past*. The drag region
			// belongs on the grab handle, which is where it now lives.
			className="h-full w-full min-w-0 max-w-full overflow-x-hidden overflow-y-hidden bg-transparent"
			onPointerMove={handleRootPointerMove}
			onPointerLeave={handlePointerLeave}
		>
			{/* One bottom-anchored stack: the bar, then whatever floats above it.
			    Everything is laid out by flexbox relative to the bar, so no popover
			    needs a measured position and none of them can move the window. */}
			<div
				ref={hudAnchorRef}
				data-hud-theme={hudTheme}
				className={styles.hudAnchor}
				data-edge={edge ?? undefined}
				data-tucked={collapsed || undefined}
			>
				{edge && (
					<div
						aria-hidden="true"
						className={styles.hudGrip}
						data-hud-interactive="true"
						onPointerEnter={enableHudMouseEvents}
						onMouseEnter={enableHudMouseEvents}
					>
						<span className={styles.hudGripBar} />
						<span className={styles.hudGripDot} />
						<span className={styles.hudGripBar} />
					</div>
				)}
				<HudLayoutProvider value={hudLayout}>
					<div
						ref={setHudBarEl}
						data-hud-interactive="true"
						data-tray-layout={trayLayout}
						data-recording={takeUiStarted ? "true" : undefined}
						onScroll={({ currentTarget }) => {
							currentTarget.style.setProperty("--hud-scroll-y", `${currentTarget.scrollTop}px`);
						}}
						className={`${styles.hudBar} ${isVertical ? styles.hudBarVertical : styles.hudBarHorizontal}`}
						onPointerEnter={enableHudMouseEvents}
						onPointerDownCapture={() => {
							captureBarDims();
							recordRef.current = recordFrame(controlsRef.current);
						}}
						onPointerDown={enableHudMouseEvents}
						onMouseEnter={enableHudMouseEvents}
						onMouseLeave={handlePointerLeave}
					>
						<div ref={controlsRef} className={styles.controls}>
							<HudDragHandle
								vertical={isVertical}
								nativeDrag={isLinuxHud}
								onPointerDown={handleHudDragPointerDown}
								onPointerMove={handleHudDragPointerMove}
								onPointerEnd={handleHudDragPointerEnd}
							/>
							<HudStrip
								taking={takeUiStarted}
								canPause={!recording || canPauseRecording}
								vertical={isVertical}
								orientSeq={orientSeq}
							>
								{!takeUiStarted && (
									<>
										<HudTrayLayoutButton
											vertical={isVertical}
											label={
												isVertical ? t("tooltips.useHorizontalTray") : t("tooltips.useVerticalTray")
											}
											onClick={toggleTrayLayout}
										/>
										<HudDivider vertical={isVertical} />
										{/* No source button on Linux: `SelectSources` has no parameter
					    naming a source, so nothing this picker returned could reach
					    the capture. It raised a second portal dialog of its own —
					    via `desktopCapturer.getSources()` — whose grant was then
					    discarded, which is why picking a window here changed
					    nothing. The compositor's picker is the only one that
					    decides, and it appears when recording starts. */}
										{!portalOwnsSource && (
											<HudSourceButton
												vertical={isVertical}
												label={
													hasSelectedSource
														? selectedSource
														: (rememberedSourceName ?? selectedSource)
												}
												tooltip={
													hasSelectedSource || rememberedSourceName !== null
														? t("tooltips.changeSource")
														: t("recording.selectSource")
												}
												remembered={!hasSelectedSource && rememberedSourceName !== null}
												disabled={controlsLocked}
												triggerRef={sourceTriggerRef}
												onClick={sourceOpen ? closePopovers : openSourceSelector}
											/>
										)}

										<HudRegionButton
											label={t(region ? "recording.regionPicked" : "recording.pickRegion")}
											onClick={pickRegion}
											recording={recording}
											active={Boolean(region)}
										/>
										<HudDivider vertical={isVertical} />
										{audioButtons}
									</>
								)}
								<HudRecordButton
									recording={recording}
									paused={paused}
									saving={saving}
									vertical={isVertical}
									starting={starting && takeUiStarted}
									elapsedSeconds={elapsedSeconds}
									label={recordLabel}
									savingLabel={t("recording.saving")}
									onClick={handleRecordClick}
								/>
								{!takeUiStarted && (
									<>
										{supportsCursorModeToggle && (
											<HudCursorButton
												editableOverlay={cursorCaptureMode === "editable-overlay"}
												locked={controlsLocked}
												name={t("cursor.name")}
												tooltip={
													cursorCaptureMode === "editable-overlay"
														? t("cursor.editableTip")
														: t("cursor.systemTip")
												}
												onClick={toggleCursorMode}
											/>
										)}

										<HudDivider vertical={isVertical} />

										<HudStudioButton
											disabled={saving}
											label={t("tooltips.openStudio")}
											onClick={openStudio}
										/>
										<HudRecordingsButton
											label={t("deviceSettings.openRecordingsFolder")}
											onClick={openRecordingsFolder}
										/>
										{notesButton}
										<HudSnipButton />
									</>
								)}
								{takeUiStarted && (
									<>
										<HudRecordingControls
											vertical={isVertical}
											paused={paused}
											saving={saving}
											canPause={!recording || canPauseRecording}
											leaving={!takeUiStarted}
											pauseLabel={
												paused ? t("tooltips.resumeRecording") : t("tooltips.pauseRecording")
											}
											restartLabel={t("tooltips.restartRecording")}
											cancelLabel={t("tooltips.cancelRecording")}
											onTogglePause={() => {
												if (!recording) return;
												void togglePaused();
											}}
											onRestart={() => {
												if (!recording) return;
												void restartRecording();
											}}
											onCancel={() => {
												if (!recording) return;
												void cancelRecording();
											}}
										/>
										<HudDivider vertical={isVertical} />
										{audioButtons}
										{notesButton}
									</>
								)}
								{!takeUiStarted && (
									<>
										<HudDivider vertical={isVertical} />
										<HudSettingsButton
											buttonRef={settingsTriggerRef}
											locked={controlsLocked}
											expanded={isDeviceSettingsOpen}
											label={t("deviceSettings.title")}
											onClick={toggleDeviceSettings}
										/>

										<HudDivider vertical={isVertical} />

										<HudWindowControls
											vertical={isVertical}
											disabled={saving}
											hideLabel={t("tooltips.hideHUD")}
											hideTooltip={t("tooltips.hideHUDTip")}
											closeLabel={t("tooltips.closeApp")}
											onHide={sendHudOverlayHide}
											onClose={sendHudOverlayClose}
										/>
									</>
								)}
							</HudStrip>
						</div>
					</div>
				</HudLayoutProvider>

				{(isPopoverOpen || hasNotices) && (
					// column-reverse: first child sits closest to the bar.
					<div className={styles.hudAbove} style={windowsHud ? { display: "contents" } : undefined}>
						{sourceOpen && (
							<div
								ref={setPopoverEl}
								data-hud-interactive="true"
								data-testid="hud-source-panel"
								className="pointer-events-auto h-[420px] w-[448px] animate-in fade-in-0 zoom-in-95 duration-150"
							>
								<SourceSelector
									onDismiss={closePopovers}
									onSelected={(source) => {
										const start = recordAfterSourceSelectionRef.current;
										closePopovers();
										applySelectedSource(source);
										if (start && !recording) void startWhenDevicesReady();
									}}
								/>
							</div>
						)}
						{isDeviceSettingsOpen && (
							<HudDeviceSettings
								cameraToggle={
									<HudCameraButton
										enabled={webcamEnabled}
										locked={controlsLocked}
										name={t("webcam.camera")}
										tooltip={t("tooltips.camera")}
										onClick={toggleWebcam}
									/>
								}
								language={
									<HudLanguageButton
										buttonRef={languageTriggerRef}
										vertical={false}
										code={`${languageCode} · ${activeLanguageLabel}`}
										label={t("languageWithName", { language: activeLanguageLabel })}
										disabled={saving}
										expanded={isLanguageMenuOpen}
										onClick={toggleLanguageMenu}
									/>
								}
								onOpenFolder={openRecordingsFolder}
								showMicrophone={microphoneOffered}
								micDevices={micDevices}
								cameraDevices={cameraDevices}
								activeMicId={microphoneDeviceId || selectedMicId}
								activeCameraId={webcamDeviceId || selectedCameraId}
								cameraLoading={isCameraDevicesLoading}
								cameraError={cameraDevicesError}
								labels={deviceSettingsLabels}
								versionLabel={versionLabel}
								cameraQuality={webcamQuality}
								captureFps={captureFps}
								onSelectCaptureFps={handleSelectCaptureFps}
								windowAudioOnlyEnabled={windowAudioOnlyEnabled}
								onSelectWindowAudioOnly={windowsHud ? handleSelectWindowAudioOnly : undefined}
								recordingAudioFormat={recordingAudioFormat}
								hudTheme={hudTheme}
								onSelectHudTheme={setHudTheme}
								appIconStyle={appIconStyle}
								onSelectAppIconStyle={handleSelectAppIconStyle}
								skipSttVad={skipSttVad}
								onSelectSkipSttVad={handleSelectSkipSttVad}
								onSelectRecordingAudioFormat={handleSelectRecordingAudioFormat}
								onSelectCameraQuality={handleSelectCameraQuality}
								onSelectMic={handleSelectMicDevice}
								onSelectCamera={handleSelectCameraDevice}
								onClose={closeDeviceSettings}
								panelRef={setPopoverEl}
							/>
						)}

						{isLanguageMenuOpen && (
							<HudLanguageMenu
								locales={AVAILABLE_LOCALES}
								activeLocale={locale}
								getName={getLocaleName as (loc: string) => string}
								onSelect={handleSelectLocale}
								panelRef={setPopoverEl}
								onEnsureInteractive={enableHudMouseEvents}
							/>
						)}

						{hasNotices && (
							<div
								ref={setHudNoticesEl}
								data-testid="hud-notice-column"
								data-hud-interactive="true"
								className={styles.hudNoticeColumn}
								style={
									windowsHud ? { position: "absolute", overflow: "auto", zIndex: 9 } : undefined
								}
							>
								{lastSavedTake && !recording && !saving && (
									<HudTakeReadyNotice
										title={t("takeReady.title")}
										filePath={lastSavedTake.path}
										audioFormat={recordingAudioFormat}
										renamePlaceholder={t("takeReady.renamePlaceholder")}
										renameLabel={t("takeReady.rename")}
										renamedLabel={t("takeReady.renamed")}
										renameFailedLabel={t("takeReady.renameFailed")}
										onRename={renameLastSavedTake}
										description={lastSavedTake.path ?? t("takeReady.savedToFolder")}
										openStudioLabel={t("takeReady.openStudio")}
										openFolderLabel={t("takeReady.openFolder")}
										doneLabel={t("takeReady.done")}
										onOpenStudio={openSavedTakeInStudio}
										onOpenFolder={revealSavedTake}
										onDone={clearLastSavedTake}
									/>
								)}

								{systemLocaleSuggestion && (
									<HudNotice
										title={t("systemLanguagePrompt.title")}
										description={t("systemLanguagePrompt.description", {
											language: suggestedLanguageName,
										})}
										dismissLabel={t("systemLanguagePrompt.keepDefault")}
										confirmLabel={t("systemLanguagePrompt.switch", {
											language: suggestedLanguageName,
										})}
										onDismiss={dismissSystemLocaleSuggestion}
										onConfirm={acceptSystemLocaleSuggestion}
										confirmOnEnter={!isPopoverOpen}
									/>
								)}

								{softwareEncoderFallbackNoticeVisible && (
									<HudNotice
										title={t("softwareEncoderFallback.title")}
										description={t("softwareEncoderFallback.description")}
										dismissLabel={t("softwareEncoderFallback.dontShowAgain")}
										confirmLabel={t("softwareEncoderFallback.dismiss")}
										onDismiss={dismissSoftwareFallbackForever}
										onConfirm={dismissSoftwareFallbackOnce}
									/>
								)}
							</div>
						)}
					</div>
				)}
			</div>
			{/* This window's toasts, and only this window mounts a toaster (App skips its own
			    for the HUD). Centred above the whole stack rather than in sonner's corner,
			    which is where the bar is (#1149). The wrapper marks them interactive: the
			    window is click-through everywhere else, so without it a toast's close button
			    passed the click to the app behind. It has no box of its own, the toasts are
			    `fixed`, so it adds nothing to the hit area but the toasts themselves. */}
			<div ref={hudToasterRef} data-hud-interactive="true" data-testid="hud-toaster">
				<Toaster
					position="bottom-center"
					offset={{ bottom: hudToastBottom }}
					mobileOffset={{ bottom: hudToastBottom }}
				/>
			</div>
		</div>
	);
}
