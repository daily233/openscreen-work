import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import { PinToolbarWindow } from "./components/launch/PinToolbarWindow";
import { I18nProvider } from "./contexts/I18nContext";
import { clearStaleSourceCache } from "./lib/exporter/localSourceFile";
import { SnipWindow } from "./SnipWindow";
import "./hooks/rendererConsoleForwarder";
import "./index.css";

const windowType = new URLSearchParams(window.location.search).get("windowType") || "";

// Reclaim multi-GB OPFS source copies left behind by a previous session (they
// are only pruned opportunistically during the next large-file load otherwise).
// Nothing is referenced at startup, so everything stale is safe to remove.
if (!windowType) {
	window.setTimeout(() => {
		clearStaleSourceCache().catch(() => undefined);
	}, 5_000);
}
const showNotes = new URLSearchParams(window.location.search).get("showNotes") === "true";
if (
	showNotes ||
	windowType === "hud-overlay" ||
	windowType === "source-selector" ||
	windowType === "countdown-overlay" ||
	windowType === "window-highlight" ||
	windowType === "region-picker" ||
	windowType === "update-progress" ||
	windowType === "pin-toolbar"
) {
	document.body.style.background = "transparent";
	document.documentElement.style.background = "transparent";
	document.getElementById("root")?.style.setProperty("background", "transparent");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
	windowType === "pin-toolbar" ? (
		<PinToolbarWindow />
	) : windowType === "snip" ? (
		<SnipWindow />
	) : (
		<React.StrictMode>
			<I18nProvider>
				<App />
			</I18nProvider>
		</React.StrictMode>
	),
);
