// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HudUpdateStatus } from "../../../electron/background-update";
import { WEBCAM_QUALITY_IDS } from "../../hooks/webcamCaptureTarget";
import { TooltipProvider } from "../ui/tooltip";
import { HudDeviceSettings, type HudDeviceSettingsLabels } from "./HudDeviceSettings";

vi.mock("../../hooks/useAudioLevelMeter", () => ({
	useAudioLevelMeter: () => ({ level: 0 }),
}));
vi.mock("../../hooks/useCameraPreviewStream", () => ({
	useCameraPreviewStream: () => ({ stream: null, error: null }),
}));

const labels: HudDeviceSettingsLabels = {
	title: "Device settings",
	close: "Close",
	microphone: "Microphone",
	camera: "Camera",
	micLevel: "Input level",
	micHint: "Speak to check",
	noMicrophones: "No microphone found",
	searching: "Searching...",
	noCameras: "No camera found",
	cameraUnavailable: "Camera unavailable",
	preview: "Preview",
	previewUnavailable: "Preview unavailable",
	about: "About",
	cameraQuality: "Camera quality",
	cameraQualityOptions: {
		"1080p": "1080p",
		"1440p": "1440p",
		"2160p": "4K",
	},
	captureFps: "Capture frame rate",
	captureFpsOptions: {
		30: "30 fps",
		60: "60 fps",
	},
	recordingAudioFormat: "Audio file",
	recordingAudioFormatOptions: {
		none: "Off",
		wav: "WAV · uncompressed",
		mp3: "MP3 · small file",
	},
};

function renderPanel(overrides: Partial<Parameters<typeof HudDeviceSettings>[0]> = {}) {
	const onSelectCameraQuality = vi.fn();
	render(
		// The close button's tooltip needs the provider the app mounts around every window.
		<TooltipProvider>
			<HudDeviceSettings
				showMicrophone
				micDevices={[]}
				cameraDevices={[{ deviceId: "cam-1", label: "Logitech BRIO", groupId: "group-1" }]}
				activeMicId={undefined}
				activeCameraId="cam-1"
				cameraLoading={false}
				cameraError={null}
				labels={labels}
				versionLabel={null}
				cameraQuality="1440p"
				onSelectCameraQuality={onSelectCameraQuality}
				captureFps={60}
				onSelectCaptureFps={vi.fn()}
				recordingAudioFormat="none"
				onSelectRecordingAudioFormat={vi.fn()}
				onSelectMic={vi.fn()}
				onSelectCamera={vi.fn()}
				onClose={vi.fn()}
				panelRef={() => undefined}
				{...overrides}
			/>
		</TooltipProvider>,
	);
	return { onSelectCameraQuality };
}

it.each([
	undefined,
	false,
	true,
])("selects window audio scope with preference %s", (windowAudioOnlyEnabled) => {
	const onSelectWindowAudioOnly = vi.fn();
	renderPanel({ windowAudioOnlyEnabled, onSelectWindowAudioOnly });
	const only = screen.getByTestId("window-audio-only");
	const all = screen.getByTestId("window-audio-all");
	expect(only.getAttribute("aria-checked")).toBe(String(windowAudioOnlyEnabled !== false));
	expect(all.getAttribute("aria-checked")).toBe(String(windowAudioOnlyEnabled === false));
	fireEvent.click(all);
	fireEvent.click(only);
	expect(onSelectWindowAudioOnly.mock.calls).toEqual([[false], [true]]);
});

it("omits the scope choice without a handler", () => {
	renderPanel();
	expect(screen.queryByTestId("window-audio-only")).toBeNull();
});

it("keeps the prism rim aligned when device settings scroll", () => {
	renderPanel({ hudTheme: "glass-dark" });
	const panel = screen.getByRole("dialog");
	fireEvent.scroll(panel, { target: { scrollTop: 56 } });
	expect(panel.style.getPropertyValue("--hud-scroll-y")).toBe("56px");
});

it("offers Frosted Prism under the existing dark theme ID", () => {
	const onSelectHudTheme = vi.fn();
	renderPanel({ hudTheme: "glass-light", onSelectHudTheme });
	const dark = screen.getByRole("menuitemradio", { name: "Frosted Prism", checked: false });
	fireEvent.click(dark);
	expect(onSelectHudTheme).toHaveBeenCalledWith("glass-dark");
});

it("selects a HUD appearance independently of the app icon", () => {
	const onSelectHudTheme = vi.fn();
	renderPanel({ hudTheme: "glass-dark", onSelectHudTheme });
	const light = screen.getByTestId("hud-theme-glass-light");
	const dark = screen.getByTestId("hud-theme-glass-dark");
	expect(light.getAttribute("aria-checked")).toBe("false");
	expect(dark.getAttribute("aria-checked")).toBe("true");
	fireEvent.click(light);
	fireEvent.click(dark);
	expect(onSelectHudTheme.mock.calls).toEqual([["glass-light"], ["glass-dark"]]);
});

describe("HudDeviceSettings app icon", () => {
	it.each(["glass", "classic"] as const)("shows %s as selected", (appIconStyle) => {
		const onSelectAppIconStyle = vi.fn();
		renderPanel({ appIconStyle, onSelectAppIconStyle });
		for (const style of ["glass", "classic"]) {
			const option = screen.getByTestId(`app-icon-${style}`);
			expect(option.getAttribute("aria-checked")).toBe(String(style === appIconStyle));
			fireEvent.click(option);
		}
		expect(onSelectAppIconStyle.mock.calls).toEqual([["glass"], ["classic"]]);
	});
	it("omits both options without a callback", () => {
		renderPanel();
		expect(screen.queryByTestId("app-icon-glass")).toBeNull();
		expect(screen.queryByTestId("app-icon-classic")).toBeNull();
	});
});

describe("HudDeviceSettings transcription", () => {
	it("offers both silence filtering modes when configured", () => {
		const onSelectSkipSttVad = vi.fn();
		renderPanel({ skipSttVad: true, onSelectSkipSttVad });
		const filter = screen.getByTestId("stt-vad-filter");
		const skip = screen.getByTestId("stt-vad-skip");
		expect(filter.getAttribute("aria-checked")).toBe("false");
		expect(skip.getAttribute("aria-checked")).toBe("true");
		fireEvent.click(filter);
		fireEvent.click(skip);
		expect(onSelectSkipSttVad.mock.calls).toEqual([[false], [true]]);
	});

	it("hides the controls without a settings callback", () => {
		renderPanel();
		expect(screen.queryByTestId("stt-vad-filter")).toBeNull();
		expect(screen.queryByTestId("stt-vad-skip")).toBeNull();
	});
});

describe("HudDeviceSettings camera quality", () => {
	it("offers every preset the capture pipeline knows about", () => {
		renderPanel();

		for (const id of WEBCAM_QUALITY_IDS) {
			expect(screen.getByTestId(`camera-quality-${id}`)).toBeTruthy();
		}
	});

	it("marks the stored choice as the checked one", () => {
		renderPanel();

		expect(screen.getByTestId("camera-quality-1440p").getAttribute("aria-checked")).toBe("true");
		expect(screen.getByTestId("camera-quality-2160p").getAttribute("aria-checked")).toBe("false");
	});

	it("reports the picked preset so it can be persisted", () => {
		const { onSelectCameraQuality } = renderPanel();

		fireEvent.click(screen.getByTestId("camera-quality-2160p"));

		expect(onSelectCameraQuality).toHaveBeenCalledWith("2160p");
	});

	it("hides the choice when there is no camera to apply it to", () => {
		// A resolution picker above "No camera found" is a control that cannot do
		// anything, and it pushes the real message out of view.
		renderPanel({ cameraDevices: [], activeCameraId: undefined });

		expect(screen.queryByTestId("camera-quality-2160p")).toBeNull();
	});
});

it("keeps the update flow inline and displays progress from the updater", () => {
	let receive: ((status: HudUpdateStatus) => void) | undefined;
	const checkForHudUpdate = vi.fn(async () => undefined);
	vi.stubGlobal("electronAPI", {
		checkForHudUpdate,
		onHudUpdateStatus: (callback: typeof receive) => {
			receive = callback;
		},
	});
	try {
		const onClose = vi.fn();
		renderPanel({
			onClose,
			labels: {
				...labels,
				update: "Check for Updates",
				updateStatus: {
					checking: "Checking…",
					downloading: "Downloading",
					current: "Up to date",
					ready: "Ready to install",
					checkError: "Could not check",
					downloadError: "Could not download",
					retry: "Check for Updates",
				},
			},
		});
		fireEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
		expect(checkForHudUpdate).toHaveBeenCalledOnce();
		expect(onClose).not.toHaveBeenCalled();
		act(() => receive?.({ phase: "checking" }));
		expect(screen.getByRole("progressbar", { name: "Checking…" }).getAttribute("value")).toBeNull();
		act(() =>
			receive?.({
				phase: "downloading",
				progress: { percent: 45.4, transferred: 450, total: 1000 },
			}),
		);
		expect(screen.getByRole("progressbar", { name: "Downloading" }).getAttribute("value")).toBe(
			"45.4",
		);
		expect(screen.getByText("45%")).toBeTruthy();
		act(() => receive?.({ phase: "ready", version: "2.3.4" }));
		expect(
			screen.getByRole("progressbar", { name: "Ready to install" }).getAttribute("value"),
		).toBe("100");
		act(() => receive?.({ phase: "current" }));
		expect(screen.queryByRole("progressbar")).toBeNull();
		expect(screen.getByText("Up to date")).toBeTruthy();
	} finally {
		vi.unstubAllGlobals();
	}
});

it("opens upward near the bottom, supports keyboard selection and dismisses outside", () => {
	const devices = ["a", "b"].map((deviceId) => ({ deviceId, label: deviceId, groupId: "group" }));
	const onSelectMic = vi.fn();
	renderPanel({ micDevices: devices, onSelectMic });
	const trigger = screen.getByRole("combobox", { name: labels.microphone });
	vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
		new DOMRect(10, window.innerHeight - 50, 180, 32),
	);
	fireEvent.keyDown(trigger, { key: " " });
	expect(screen.getByRole("listbox").dataset.dropUp).toBe("true");
	fireEvent.keyDown(trigger, { key: "ArrowUp" });
	fireEvent.keyDown(trigger, { key: "Enter" });
	expect(onSelectMic).toHaveBeenCalledWith(devices[1]);
	fireEvent.click(trigger);
	fireEvent.pointerDown(document.body);
	expect(screen.queryByRole("listbox")).toBeNull();
});
it("selects microphone and camera devices by ID", () => {
	const onSelectMic = vi.fn();
	const onSelectCamera = vi.fn();
	const devices = ["a", "b"].map((deviceId) => ({ deviceId, label: deviceId, groupId: "group" }));
	renderPanel({
		micDevices: devices,
		cameraDevices: devices,
		activeCameraId: undefined,
		onSelectMic,
		onSelectCamera,
	});
	for (const name of [labels.microphone, labels.camera]) {
		const select = screen.getByRole("combobox", { name });
		expect(select.textContent).toBe("a");
		fireEvent.click(select);
		fireEvent.click(screen.getByRole("option", { name: "b" }));
	}
	expect(onSelectMic).toHaveBeenCalledWith(devices[1]);
	expect(onSelectCamera).toHaveBeenCalledWith(devices[1]);
});
it("shows Settings without a screenshot shortcut hint", () => {
	renderPanel();
	expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
	expect(screen.queryByText("F1 / F3")).toBeNull();
});
