import { useEffect, useState } from "react";
import type { PinControl, PinToolbarState } from "../../../electron/snipCore";
import { useHudTheme } from "../../lib/hudTheme";
import { SnipToolbar, sizeShortcut } from "./SnipToolbar";

function send(control: PinControl) {
	void window.electronAPI.snip({ action: "pin-control", control });
}

function resizeToolbar(toolbarHeight: number) {
	void window.electronAPI.snip({ action: "pin-toolbar-height", toolbarHeight });
}

export function PinToolbarWindow() {
	useHudTheme();
	const [state, setState] = useState<PinToolbarState>();
	useEffect(() => {
		let active = true;
		let received = false;
		const remove = window.electronAPI.onPinToolbarState((next) => {
			received = true;
			setState(next);
		});
		void window.electronAPI.snip({ action: "init" }).then(({ toolbarState }) => {
			if (active && !received) setState(toolbarState);
		});
		return () => {
			active = false;
			remove();
		};
	}, []);

	useEffect(() => {
		if (!state) return;
		function key(event: KeyboardEvent) {
			if (!state) return;
			const size = sizeShortcut(event, state.tool, state.width, state.fontSize);
			if (size !== undefined) {
				send({ action: state.tool === "text" ? "fontSize" : "width", value: size });
			} else if (event.key === "Escape") {
				send({ action: "run", value: "close" });
			}
		}
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [state]);

	if (!state) return null;
	return (
		<div className="flex w-full justify-center">
			<SnipToolbar
				{...state}
				sendControl={send}
				pin
				onHeight={resizeToolbar}
				select={(value) => send({ action: "select", value })}
				setWidth={(value) => send({ action: "width", value })}
				setFontSize={(value) => send({ action: "fontSize", value })}
				setColor={(value) => send({ action: "color", value })}
				setFont={(value) => send({ action: "font", value })}
				setBold={(value) => send({ action: "bold", value })}
				setItalic={(value) => send({ action: "italic", value })}
				run={(value) => send({ action: "run", value })}
				undo={() => send({ action: "undo" })}
				redo={() => send({ action: "redo" })}
				back={() => send({ action: "back" })}
				toggle={() => send({ action: "toggle" })}
				copyText={() => send({ action: "copyText" })}
			/>
		</div>
	);
}
