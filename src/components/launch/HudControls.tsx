import {
	Check,
	Crop,
	FolderOpen,
	Languages,
	NotepadText,
	Pause,
	Play,
	RotateCcw,
	Scissors,
	Settings,
	Trash2,
} from "lucide-react";
import { motion } from "motion/react";
import {
	createContext,
	memo,
	type ReactElement,
	type Ref,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { moveMenuFocus } from "@/lib/menuKeyboard";
import { getPlatform } from "@/utils/platformUtils";
import type { RecordingAudioFormat } from "../../lib/recordingAudioFormat";
import { formatTimePadded } from "../../utils/timeUtils";
import { Button } from "../ui/button";
import { Tooltip } from "../ui/tooltip";
import {
	CameraIcon,
	CursorIcon,
	DragHandleIcon,
	getIcon,
	ICON_SIZE,
	MicIcon,
	OpenInEditorIcon,
	OrientationIcon,
	RecordGlyph,
	SourceIcon,
	VolumeIcon,
} from "./HudIcons";
import { hudPlacement, hudWorkArea } from "./hudPlacement";
import styles from "./LaunchWindow.module.css";

// Every control below is a `memo` boundary on purpose. The HUD's root re-renders
// once a second for the whole duration of a recording (the elapsed-time counter),
// and without these boundaries each of those ticks rebuilt ~15 Radix tooltip trees
// and ~60 host elements. Props are kept primitive (or stable refs/callbacks from
// the parent) so the boundaries actually hold.

const hudDisabledClasses =
	"disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none";

// A control that is only locked for the length of a take (the toggles and the gear) keeps its
// tooltip, so it says `aria-disabled` instead of `disabled`: a natively disabled button takes no
// pointer events at all, and its tooltip could never open. Dimmed, no hover wash, no press.
const hudLockedClasses =
	"aria-disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent aria-disabled:active:scale-100";

const HudLayoutContext = createContext({
	vertical: false,
	dismissSeq: 0,
	collapsed: false,
	takeUiStarted: false,
});
export const HudLayoutProvider = HudLayoutContext.Provider;

function HudTooltip({ content, children }: { content: string; children: ReactElement }) {
	const layout = useContext(HudLayoutContext);
	const { vertical } = layout;
	const interaction = useRef<typeof layout | null>(null);
	const suppressed = useRef(false);
	const [openedFor, setOpenedFor] = useState<typeof layout | null>(null);
	const arm = () => {
		if (suppressed.current) return;
		interaction.current = layout;
	};
	const trigger = useRef<HTMLButtonElement>(null);
	function tooltipPlacement() {
		const bar = trigger.current?.closest("[data-tray-layout]");
		if (!bar || getPlatform() !== "win32") return;
		const area = hudWorkArea();
		const { side } = hudPlacement(bar.getBoundingClientRect(), area, vertical);
		return {
			side,
			sideOffset: 18,
			collisionPadding: {
				left: area.left + 8,
				top: area.top + 8,
				right: window.innerWidth - area.right + 8,
				bottom: window.innerHeight - area.bottom + 8,
			},
		};
	}
	const [placement, setPlacement] = useState<ReturnType<typeof tooltipPlacement>>();
	return (
		<Tooltip
			ref={trigger}
			content={content}
			side={placement?.side ?? (vertical ? "right" : "top")}
			sideOffset={placement?.sideOffset}
			collisionPadding={placement?.collisionPadding}
			open={!layout.collapsed && openedFor === layout}
			onPointerOverCapture={arm}
			onPointerMoveCapture={arm}
			onPointerDownCapture={() => {
				suppressed.current = true;
				interaction.current = null;
				setOpenedFor(null);
			}}
			onPointerLeaveCapture={() => {
				suppressed.current = false;
				interaction.current = null;
			}}
			onFocusCapture={(event) => {
				if (!event.currentTarget.matches(":focus-visible")) return;
				suppressed.current = false;
				arm();
			}}
			onOpenChange={(open) => {
				// A delayed Radix open can arrive after the HUD switched to click-through.
				if (open && (layout.collapsed || suppressed.current || interaction.current !== layout)) {
					return;
				}
				if (open) {
					setOpenedFor(layout);
					setPlacement(tooltipPlacement());
				} else {
					// Keep the last side and offset throughout the exit animation.
					setOpenedFor(null);
				}
			}}
		>
			{children}
		</Tooltip>
	);
}
// The browser's default focus outline all but disappears on the dark bar.
const hudFocusClasses =
	"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10b981]/70";

const hudIconBtnClasses = `flex size-[34px] shrink-0 whitespace-nowrap items-center justify-center rounded-[10px] border-0 bg-transparent cursor-pointer transition-[background-color,color,transform] duration-150 active:scale-95 ${hudDisabledClasses} ${hudFocusClasses} ${styles.electronNoDrag}`;

const transportBtnClasses = `grid size-8 shrink-0 cursor-pointer place-items-center rounded-[10px] border-0 bg-[var(--hud-wash)] transition-[background-color,color,transform] duration-150 active:scale-95 hover:bg-[var(--hud-hover)] ${hudDisabledClasses} ${hudFocusClasses}`;

const windowBtnClasses = `flex size-8 shrink-0 whitespace-nowrap items-center justify-center rounded-[10px] border-0 bg-transparent cursor-pointer transition-[background-color,color,transform] duration-150 active:scale-95 ${hudDisabledClasses} ${hudFocusClasses}`;

export const HudDivider = memo(function HudDivider({ vertical }: { vertical: boolean }) {
	return (
		<span
			className={`${styles.hudDivider} ${vertical ? styles.hudDividerVertical : styles.hudDividerHorizontal}`}
			aria-hidden
		/>
	);
});

export const HudDragHandle = memo(function HudDragHandle({
	vertical,
	nativeDrag,
	onPointerDown,
	onPointerMove,
	onPointerEnd,
}: {
	vertical: boolean;
	/**
	 * Hand the gesture to the compositor instead of the pointer handlers below.
	 *
	 * Wayland forbids a client from reading or setting its own global position:
	 * `getPosition()` answers [0, 0] and `setPosition()` only updates Electron's
	 * own cache, so the origin+delta scheme the handlers implement cannot move
	 * the window there. `-webkit-app-region: drag` is the one path that does —
	 * it routes to `xdg_toplevel.move` and the compositor performs the move.
	 *
	 * A drag region swallows pointer events, so the two are mutually exclusive:
	 * platforms that can position themselves keep the handler path, which gives
	 * finer control and lets the HUD suppress resizes mid-gesture.
	 */
	nativeDrag: boolean;
	onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
	onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
	onPointerEnd: (event: React.PointerEvent<HTMLDivElement>) => void;
}) {
	return (
		<div
			data-testid="hud-drag-handle"
			className={`group flex ${vertical ? "h-5 w-7" : "w-5 h-7"} shrink-0 cursor-grab items-center justify-center active:cursor-grabbing ${
				nativeDrag ? styles.electronDrag : styles.electronNoDrag
			}`}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerEnd}
			onPointerCancel={onPointerEnd}
		>
			<DragHandleIcon
				vertical={vertical}
				className="text-[color:var(--hud-muted)] transition-colors duration-150 group-hover:text-[color:var(--hud-ink)]"
			/>
		</div>
	);
});

export const HudTrayLayoutButton = memo(function HudTrayLayoutButton({
	vertical,
	label,
	onClick,
}: {
	vertical: boolean;
	label: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={label}>
			<button
				data-testid="launch-tray-layout-button"
				data-hud-orient="true"
				type="button"
				aria-label={label}
				className={hudIconBtnClasses}
				onClick={onClick}
			>
				<OrientationIcon vertical={vertical} />
			</button>
		</HudTooltip>
	);
});

export const HudSourceButton = memo(function HudSourceButton({
	triggerRef,
	vertical,
	label,
	tooltip,
	remembered = false,
	disabled,
	onClick,
}: {
	vertical: boolean;
	triggerRef?: Ref<HTMLButtonElement>;
	/** The source's name: what the button shows, and its accessible name. */
	label: string;
	/** What a click does, which the name alone does not say. */
	tooltip: string;
	/** The label names the last pick, which is not live: same button, rest colour. */
	remembered?: boolean;
	disabled: boolean;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={tooltip}>
			<button
				data-hud-tint="blue"
				type="button"
				ref={triggerRef}
				data-testid="launch-source-selector-button"
				onContextMenu={(event) => {
					event.preventDefault();
					if (!disabled) void window.electronAPI.clearHudSelection("window");
				}}
				data-remembered={remembered || undefined}
				className={`flex h-[34px] shrink-0 items-center gap-[7px] rounded-[10px] border-0 bg-transparent ${
					remembered ? "opacity-80" : ""
				} transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${hudDisabledClasses} ${hudFocusClasses} ${
					vertical ? "w-[34px] justify-center px-0" : "pr-3 pl-2.5"
				} ${styles.electronNoDrag}`}
				onClick={onClick}
				disabled={disabled}
				aria-label={label}
			>
				<SourceIcon className="shrink-0" />
				<span
					className={`${vertical ? "sr-only" : "max-w-[86px]"} truncate text-[13px] font-medium`}
				>
					{label}
				</span>
			</button>
		</HudTooltip>
	);
});

// The three toggles below and the cursor button share one pattern: a constant `name`, the state
// in `aria-pressed`, and one `tooltip` sentence. While a take runs they are `locked`: still
// there, still focusable and hoverable, still saying what is being recorded, and inert.

export const HudSystemAudioButton = memo(function HudSystemAudioButton({
	enabled,
	locked,
	name,
	tooltip,
	onClick,
}: {
	enabled: boolean;
	locked: boolean;
	name: string;
	tooltip: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={tooltip}>
			<button
				data-hud-tint="green"
				type="button"
				data-testid="launch-system-audio-button"
				className={`${hudIconBtnClasses} ${hudLockedClasses}`}
				aria-label={name}
				aria-pressed={enabled}
				aria-disabled={locked || undefined}
				onClick={locked ? undefined : onClick}
			>
				<VolumeIcon muted={!enabled} />
			</button>
		</HudTooltip>
	);
});

export const HudMicButton = memo(function HudMicButton({
	enabled,
	locked,
	name,
	tooltip,
	onClick,
}: {
	enabled: boolean;
	locked: boolean;
	name: string;
	tooltip: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={tooltip}>
			<button
				data-hud-tint="green"
				type="button"
				data-testid="launch-microphone-button"
				className={`${hudIconBtnClasses} ${hudLockedClasses}`}
				aria-label={name}
				aria-pressed={enabled}
				aria-disabled={locked || undefined}
				onClick={locked ? undefined : onClick}
			>
				<MicIcon muted={!enabled} />
			</button>
		</HudTooltip>
	);
});

export const HudCameraButton = memo(function HudCameraButton({
	enabled,
	locked,
	name,
	tooltip,
	onClick,
}: {
	enabled: boolean;
	locked: boolean;
	name: string;
	tooltip: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={tooltip}>
			<button
				data-hud-tint="green"
				type="button"
				data-testid="launch-webcam-button"
				className={`${hudIconBtnClasses} ${hudLockedClasses}`}
				aria-label={name}
				aria-pressed={enabled}
				aria-disabled={locked || undefined}
				onClick={locked ? undefined : onClick}
			>
				<CameraIcon off={!enabled} />
			</button>
		</HudTooltip>
	);
});

export const HudSettingsButton = memo(function HudSettingsButton({
	locked,
	expanded,
	label,
	onClick,
	buttonRef,
}: {
	locked: boolean;
	expanded: boolean;
	label: string;
	onClick: () => void;
	buttonRef: React.MutableRefObject<HTMLButtonElement | null>;
}) {
	return (
		<HudTooltip content={label}>
			<button
				ref={buttonRef}
				type="button"
				data-testid="launch-device-settings-button"
				aria-label={label}
				aria-expanded={expanded}
				aria-haspopup="dialog"
				aria-disabled={locked || undefined}
				// Dimmer at rest than the toggles it configures, so it reads as their
				// accessory rather than a fourth peer control.
				className={`${hudIconBtnClasses} ${hudLockedClasses}`}
				onClick={locked ? undefined : onClick}
			>
				<Settings size={17} />
			</button>
		</HudTooltip>
	);
});

export const HudCursorButton = memo(function HudCursorButton({
	editableOverlay,
	locked,
	name,
	tooltip,
	onClick,
}: {
	editableOverlay: boolean;
	locked: boolean;
	name: string;
	/** One sentence per mode: each defines the mode it names. */
	tooltip: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={tooltip}>
			<button
				data-hud-tint="amber"
				type="button"
				data-testid="launch-cursor-mode-button"
				aria-label={name}
				aria-pressed={editableOverlay}
				aria-disabled={locked || undefined}
				className={`flex size-[34px] shrink-0 whitespace-nowrap items-center justify-center rounded-[10px] border-0 cursor-pointer transition-[background-color,color,transform,opacity] duration-150 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:scale-100 ${hudFocusClasses} ${styles.electronNoDrag}`}
				onClick={locked ? undefined : onClick}
			>
				<CursorIcon off={!editableOverlay} />
			</button>
		</HudTooltip>
	);
});

export const HudRecordButton = memo(function HudRecordButton({
	vertical = false,
	recording,
	paused,
	saving,
	starting = false,
	elapsedSeconds,
	label,
	savingLabel,
	onClick,
}: {
	vertical?: boolean;
	recording: boolean;
	paused: boolean;
	saving: boolean;
	/** True between the click and the take actually running: the click must not look ignored. */
	starting?: boolean;
	elapsedSeconds: number;
	label: string;
	savingLabel: string;
	onClick: () => void;
}) {
	const timerShown = (recording || starting) && !saving;
	const busy = starting || recording || saving;
	const showLabel = timerShown || (saving && !vertical);
	const shape = showLabel
		? vertical
			? "w-[36px] flex-col justify-center gap-0.5 px-0 py-1.5"
			: "h-[34px] justify-start gap-2 px-3"
		: "size-[36px] justify-center";
	return (
		<HudTooltip content={label}>
			<button
				data-hud-tint="rose"
				type="button"
				data-testid="launch-record-button"
				data-idle={!busy || undefined}
				data-busy={busy}
				disabled={saving}
				className={`relative inline-flex shrink-0 items-center whitespace-nowrap rounded-[11px] border-0 group cursor-pointer disabled:cursor-not-allowed ${styles.recordButton} ${shape} ${styles.electronNoDrag} ${paused ? "text-amber-400" : "text-[#f87171]"}`}
				onClick={starting && !recording ? undefined : onClick}
				aria-label={label}
			>
				<span aria-hidden="true" className="relative grid shrink-0 place-items-center">
					{timerShown ? (
						<span
							className={`${styles.recordDot} size-2.5 rounded-full bg-[#f43f5e]`}
							data-paused={paused || undefined}
						/>
					) : (
						<RecordGlyph
							recording={false}
							className={`transition-[opacity,transform] duration-150 ${saving ? "opacity-0" : "group-hover:scale-105 group-active:scale-90"}`}
						/>
					)}
					<span className={`absolute ${saving ? "animate-spin" : "hidden"}`}>
						{getIcon("spinner")}
					</span>
				</span>
				{showLabel && (
					<motion.span
						key={timerShown ? "timer" : "saving"}
						data-hud-timer={timerShown || undefined}
						className={`${vertical ? "text-[10px] leading-[12px]" : "text-xs"} font-semibold text-[color:var(--hud-ink)] tabular-nums`}
						initial={{ opacity: 0, ...(vertical ? { y: -4 } : { x: -4 }) }}
						animate={{ opacity: 1, x: 0, y: 0 }}
						transition={{ duration: 0.22, delay: 0.03 }}
					>
						{timerShown ? formatTimePadded(recording ? elapsedSeconds : 0) : savingLabel}
					</motion.span>
				)}
			</button>
		</HudTooltip>
	);
});

export const HudStudioButton = memo(function HudStudioButton({
	disabled,
	label,
	onClick,
}: {
	disabled: boolean;
	label: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={label}>
			<button
				data-hud-tint="blue"
				data-testid="launch-open-studio-button"
				aria-label={label}
				disabled={disabled}
				className={hudIconBtnClasses}
				onClick={onClick}
			>
				<OpenInEditorIcon />
			</button>
		</HudTooltip>
	);
});

export const HudNotesButton = memo(function HudNotesButton({
	disabled,
	label,
	onClick,
}: {
	disabled: boolean;
	label: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={label}>
			<button
				data-hud-tint="purple"
				type="button"
				aria-label={label}
				disabled={disabled}
				className={hudIconBtnClasses}
				onClick={onClick}
			>
				<NotepadText size={ICON_SIZE} />
			</button>
		</HudTooltip>
	);
});

// Opens the folder the takes are written to. A plain action, not a toggle, so it takes the
// same icon-button treatment as Notes/Studio rather than the green on/off wash.
export const HudRecordingsButton = memo(function HudRecordingsButton({
	label,
	onClick,
}: {
	label: string;
	onClick: () => void;
}) {
	return (
		<HudTooltip content={label}>
			<button
				data-hud-tint="amber"
				type="button"
				data-testid="launch-recordings-folder-button"
				aria-label={label}
				className={hudIconBtnClasses}
				onClick={onClick}
			>
				<FolderOpen size={ICON_SIZE} />
			</button>
		</HudTooltip>
	);
});

/**
 * Region capture: opens the full-screen picker and records only what was dragged.
 *
 * Green rather than the bar's neutral icon colour while a region is armed, because the bar has no
 * other way to say "the next take is a rectangle" — and recording the whole screen because the
 * user forgot that is exactly the mistake this dot exists to prevent.
 */
export const HudRegionButton = memo(function HudRegionButton({
	label,
	onClick,
	active,
	recording,
}: {
	label: string;
	onClick: () => void;
	active?: boolean;
	recording?: boolean;
}) {
	return (
		<HudTooltip content={label}>
			<button
				data-hud-tint="cyan"
				type="button"
				data-testid="launch-region-button"
				onContextMenu={(event) => {
					event.preventDefault();
					if (active && !recording) void window.electronAPI.clearHudSelection("region");
				}}
				aria-label={label}
				aria-pressed={active === true}
				className={hudIconBtnClasses}
				onClick={onClick}
			>
				<Crop size={ICON_SIZE} />
			</button>
		</HudTooltip>
	);
});

export const HudRecordingControls = memo(function HudRecordingControls({
	vertical,
	paused,
	saving,
	canPause,
	leaving = false,
	pauseLabel,
	restartLabel,
	cancelLabel,
	onTogglePause,
	onRestart,
	onCancel,
}: {
	vertical: boolean;
	paused: boolean;
	saving: boolean;
	canPause: boolean;
	/** True while the take is ending: the row shrinks away instead of vanishing. */
	leaving?: boolean;
	pauseLabel: string;
	restartLabel: string;
	cancelLabel: string;
	onTogglePause: () => void;
	onRestart: () => void;
	onCancel: () => void;
}) {
	const PauseIcon = paused ? Play : Pause;
	return (
		<div
			className={`${styles.transport} ${vertical ? "origin-top" : "origin-left"} ${leaving ? styles.transportLeaving : ""}`}
			aria-hidden={leaving}
		>
			<div
				className={`flex items-center gap-0.5 ${vertical ? "flex-col" : ""} ${styles.electronNoDrag}`}
			>
				{canPause && (
					<HudTooltip content={pauseLabel}>
						<button
							type="button"
							data-testid="launch-pause-button"
							className={transportBtnClasses}
							aria-label={pauseLabel}
							onClick={onTogglePause}
							disabled={saving || leaving}
						>
							<PauseIcon size={16} strokeWidth={1.8} />
						</button>
					</HudTooltip>
				)}
				<HudTooltip content={restartLabel}>
					<button
						type="button"
						data-testid="launch-restart-button"
						className={transportBtnClasses}
						aria-label={restartLabel}
						onClick={onRestart}
						disabled={saving || leaving}
					>
						<RotateCcw size={16} strokeWidth={1.8} />
					</button>
				</HudTooltip>
				<HudTooltip content={cancelLabel}>
					<button
						type="button"
						data-testid="launch-cancel-button"
						className={`${transportBtnClasses} hover:bg-rose-500/25 hover:text-[var(--hud-rose)]`}
						aria-label={cancelLabel}
						onClick={onCancel}
						disabled={saving || leaving}
					>
						<Trash2 size={16} strokeWidth={1.8} />
					</button>
				</HudTooltip>
			</div>
		</div>
	);
});

export const HudLanguageButton = memo(function HudLanguageButton({
	vertical,
	code,
	label,
	disabled,
	expanded,
	onClick,
	buttonRef,
}: {
	vertical: boolean;
	code: string;
	label: string;
	disabled: boolean;
	expanded: boolean;
	onClick: () => void;
	buttonRef: React.MutableRefObject<HTMLButtonElement | null>;
}) {
	return (
		<HudTooltip content={label}>
			<button
				ref={buttonRef}
				type="button"
				aria-label={label}
				aria-expanded={expanded}
				aria-haspopup="menu"
				disabled={disabled}
				onClick={onClick}
				className={`flex h-[34px] shrink-0 whitespace-nowrap items-center rounded-[10px] border-0 bg-[var(--hud-wash)] transition-colors duration-150 ${
					vertical ? "w-[34px] justify-center px-0" : "gap-1.5 px-2.5"
				} ${hudDisabledClasses} ${hudFocusClasses} ${styles.electronNoDrag}`}
			>
				<Languages size={16} className="shrink-0" />
				<span className={`${vertical ? "sr-only" : ""} text-[12px] font-semibold`}>{code}</span>
			</button>
		</HudTooltip>
	);
});

export const HudWindowControls = memo(function HudWindowControls({
	vertical,
	disabled,
	hideLabel,
	hideTooltip,
	closeLabel,
	onHide,
	onClose,
}: {
	vertical: boolean;
	disabled: boolean;
	/** The accessible name; the tooltip goes on to say how to get the bar back. */
	hideLabel: string;
	hideTooltip: string;
	closeLabel: string;
	onHide: () => void;
	onClose: () => void;
}) {
	return (
		<div className={`flex items-center gap-[5px] ${vertical ? "flex-col" : ""}`}>
			<HudTooltip content={hideTooltip}>
				<button
					type="button"
					className={windowBtnClasses}
					aria-label={hideLabel}
					onClick={onHide}
					disabled={disabled}
				>
					{getIcon("minimize")}
				</button>
			</HudTooltip>
			<HudTooltip content={closeLabel}>
				<button
					type="button"
					data-close="true"
					className={windowBtnClasses}
					aria-label={closeLabel}
					onClick={onClose}
					disabled={disabled}
				>
					{getIcon("close")}
				</button>
			</HudTooltip>
		</div>
	);
});

function splitTakePath(path: string) {
	const start = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
	const dot = path.lastIndexOf(".");
	const end = dot > start ? dot : path.length;
	return {
		directory: path.slice(0, start),
		base: path.slice(start, end),
		extension: path.slice(end),
	};
}

// The take is stored; the next step belongs to the user. Three actions rather than the two a
// HudNotice offers, because "open the studio" and "open the folder" are both plausible answers
// and neither is the default one.
export const HudTakeReadyNotice = memo(function HudTakeReadyNotice({
	title,
	description,
	filePath,
	audioFormat,
	renamePlaceholder,
	renameLabel,
	renamedLabel,
	renameFailedLabel,
	onRename,
	openStudioLabel,
	openFolderLabel,
	doneLabel,
	onOpenStudio,
	onOpenFolder,
	onDone,
}: {
	title: string;
	description: string;
	filePath?: string | null;
	audioFormat?: RecordingAudioFormat;
	renamePlaceholder?: string;
	renameLabel?: string;
	renamedLabel?: string;
	renameFailedLabel?: string;
	onRename?: (
		newBaseName: string,
	) => Promise<{ success: boolean; path?: string; message?: string }>;
	openStudioLabel: string;
	openFolderLabel: string;
	doneLabel: string;
	onOpenStudio: () => void;
	onOpenFolder: (path?: string) => void;
	onDone: () => void;
}) {
	const [savedPath, setSavedPath] = useState(filePath ?? "");
	const { directory, base, extension } = splitTakePath(savedPath);
	const [draft, setDraft] = useState(base);
	const [renaming, setRenaming] = useState(false);
	const [status, setStatus] = useState<{
		success: boolean;
		message?: string;
		path?: string;
	} | null>(null);
	useEffect(() => {
		const path = filePath ?? "";
		setSavedPath(path);
		setDraft(splitTakePath(path).base);
		setStatus((previous) => (previous?.path === path ? previous : null));
	}, [filePath]);

	const name = draft.trim();
	const changed = name !== base;
	async function commitRename() {
		if (!filePath || !onRename || !changed) return savedPath;
		if (renaming) return;
		if (!name) {
			setStatus({ success: false });
			return;
		}
		setRenaming(true);
		try {
			const result = await onRename(name);
			if (!result.success) {
				setStatus(result);
				return;
			}
			const path = result.path ?? directory + name + extension;
			setSavedPath(path);
			setDraft(splitTakePath(path).base);
			setStatus({ success: true, path });
			return path;
		} catch (error) {
			setStatus({ success: false, message: error instanceof Error ? error.message : undefined });
		} finally {
			setRenaming(false);
		}
	}

	async function runAction(action: (path?: string) => void) {
		if (!filePath || !onRename) {
			action();
			return;
		}
		const path = changed ? await commitRename() : savedPath;
		if (path) action(path);
	}

	return (
		<div
			data-hud-interactive="true"
			data-testid="hud-take-ready"
			className={`${styles.hudNotice} w-full p-3 animate-in fade-in-0 zoom-in-95 duration-200 ${styles.electronNoDrag}`}
		>
			<div className="text-[14px] font-semibold">{title}</div>
			<div className="mt-1 truncate text-[12.5px] leading-relaxed text-[color:var(--hud-muted)]">
				{filePath && onRename ? savedPath : description}
			</div>
			{filePath && onRename && (
				<>
					<div className="mt-2 flex items-center gap-1 rounded-[10px] border border-[var(--hud-line)] bg-[var(--hud-input)] p-1 focus-within:border-[var(--hud-accent)]">
						<input
							type="text"
							aria-label={renamePlaceholder}
							placeholder={renamePlaceholder}
							value={draft}
							disabled={renaming}
							onChange={(event) => {
								setDraft(event.target.value);
								setStatus(null);
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.nativeEvent.isComposing) {
									event.preventDefault();
									void commitRename();
								}
							}}
							className="min-w-0 flex-1 bg-transparent px-1.5 text-[13px] text-inherit outline-none"
						/>
						<span className="whitespace-nowrap rounded-md bg-[var(--hud-wash)] px-1.5 py-1 text-xs text-[color:var(--hud-muted)]">
							{extension}
							{audioFormat === "mp3" || audioFormat === "wav" ? ` + .${audioFormat}` : ""}
						</span>
						<button
							type="button"
							aria-label={renameLabel}
							disabled={renaming || !changed || !name}
							onClick={() => void commitRename()}
							className={`grid size-7 shrink-0 place-items-center rounded-lg text-[color:var(--hud-accent)] hover:bg-[var(--hud-hover)] disabled:opacity-40 ${hudFocusClasses}`}
						>
							<Check size={16} aria-hidden="true" />
						</button>
					</div>
					{status && (
						<div
							role="status"
							className={`mt-1 break-words text-xs ${status.success ? "text-[color:var(--hud-green)]" : "text-[color:var(--hud-rose)]"}`}
						>
							{status.success ? renamedLabel : status.message || renameFailedLabel}
						</div>
					)}
				</>
			)}
			<div className="mt-3 flex items-center justify-end gap-2">
				<Button
					type="button"
					variant="ghost"
					size="sm"
					disabled={renaming}
					onClick={() => void runAction(() => onDone())}
					className={`h-8 rounded-[9px] text-[13px] text-inherit hover:bg-[var(--hud-hover)] ${hudFocusClasses}`}
				>
					{doneLabel}
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					disabled={renaming}
					onClick={() => void runAction(onOpenFolder)}
					className={`h-8 rounded-[9px] text-[13px] text-inherit hover:bg-[var(--hud-hover)] ${hudFocusClasses}`}
				>
					{openFolderLabel}
				</Button>
				<Button
					type="button"
					size="sm"
					disabled={renaming}
					onClick={() => void runAction(() => onOpenStudio())}
					className={`h-8 rounded-[9px] bg-[image:var(--hud-primary)] text-[13px] font-semibold text-[color:var(--hud-primary-ink,white)] hover:brightness-110 ${hudFocusClasses}`}
				>
					{openStudioLabel}
				</Button>
			</div>
		</div>
	);
});

export const HudLanguageMenu = memo(function HudLanguageMenu({
	locales,
	activeLocale,
	getName,
	onSelect,
	panelRef,
	onEnsureInteractive,
}: {
	locales: readonly string[];
	activeLocale: string;
	getName: (locale: string) => string;
	onSelect: (locale: string) => void;
	panelRef: (el: HTMLDivElement | null) => void;
	onEnsureInteractive: () => void;
}) {
	// Into the list as it opens, on the language in use, so the arrows work straight away.
	const activeItemRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		activeItemRef.current?.focus();
	}, []);

	return (
		<div
			ref={panelRef}
			data-hud-interactive="true"
			data-testid="hud-language-menu"
			role="menu"
			onKeyDown={moveMenuFocus}
			className={`${styles.hudPopover} ${styles.hudPopoverScroll} ${styles.hudScrollbar} animate-mic-panel-in ${styles.electronNoDrag}`}
			onPointerDown={(event) => event.stopPropagation()}
			onPointerEnter={onEnsureInteractive}
			onWheel={(event) => {
				onEnsureInteractive();
				event.stopPropagation();
			}}
		>
			{locales.map((loc) => (
				<button
					key={loc}
					ref={loc === activeLocale ? activeItemRef : undefined}
					type="button"
					role="menuitemradio"
					aria-checked={loc === activeLocale}
					onClick={() => onSelect(loc)}
					className={`${styles.languageMenuItem} ${loc === activeLocale ? styles.languageMenuItemActive : ""}`}
				>
					<span className="truncate">{getName(loc)}</span>
					{loc === activeLocale ? <Check size={14} /> : null}
				</button>
			))}
		</div>
	);
});

export const HudNotice = memo(function HudNotice({
	title,
	description,
	dismissLabel,
	confirmLabel,
	onDismiss,
	onConfirm,
	confirmOnEnter = false,
}: {
	title: string;
	description: string;
	dismissLabel: string;
	confirmLabel: string;
	onDismiss: () => void;
	onConfirm: () => void;
	/** Enter confirms while no control has focus; a focused control keeps its own Enter. */
	confirmOnEnter?: boolean;
}) {
	useEffect(() => {
		if (!confirmOnEnter) return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Enter" || event.repeat || event.target !== document.body) return;
			if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
			onConfirm();
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [confirmOnEnter, onConfirm]);

	return (
		<div
			data-hud-interactive="true"
			className={`${styles.hudNotice} w-full p-3 animate-in fade-in-0 zoom-in-95 duration-200 ${styles.electronNoDrag}`}
		>
			<div className="text-[14px] font-semibold">{title}</div>
			<div className="mt-1 text-[12.5px] leading-relaxed text-[color:var(--hud-muted)]">
				{description}
			</div>
			<div className="mt-3 flex items-center justify-end gap-2">
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={onDismiss}
					className={`h-8 rounded-[9px] text-[13px] text-inherit hover:bg-[var(--hud-hover)] ${hudFocusClasses}`}
				>
					{dismissLabel}
				</Button>
				<Button
					type="button"
					size="sm"
					onClick={onConfirm}
					className={`h-8 rounded-[9px] bg-[image:var(--hud-primary)] text-[13px] font-semibold text-[color:var(--hud-primary-ink,white)] hover:brightness-110 ${hudFocusClasses}`}
				>
					{confirmLabel}
				</Button>
			</div>
		</div>
	);
});
export function HudSnipButton() {
	return (
		<HudTooltip content="截屏">
			<button
				data-hud-tint="cyan"
				type="button"
				aria-label="截屏"
				data-hud-interactive="true"
				className={hudIconBtnClasses}
				onClick={() => void window.electronAPI.snip({ action: "start" })}
			>
				<Scissors size={ICON_SIZE} />
			</button>
		</HudTooltip>
	);
}
