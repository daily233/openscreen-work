// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "../ui/tooltip";
import { HudRecordButton } from "./HudControls";
import styles from "./LaunchWindow.module.css";

const css = readFileSync("src/components/launch/LaunchWindow.module.css", "utf8");

function renderButton(props: Partial<Parameters<typeof HudRecordButton>[0]> = {}) {
	return render(
		<TooltipProvider>
			<HudRecordButton
				recording={false}
				paused={false}
				saving={false}
				starting={false}
				elapsedSeconds={0}
				label="Record"
				savingLabel="Saving"
				onClick={() => undefined}
				{...props}
			/>
		</TooltipProvider>,
	);
}

describe("HudRecordButton instant start", () => {
	it("presses the idle button and glyph inward with a stronger halo", () => {
		renderButton();
		const button = screen.getByTestId("launch-record-button");
		for (const token of [
			"group",
			"cursor-pointer",
			"disabled:cursor-not-allowed",
			styles.recordButton,
		]) {
			expect(button.classList.contains(token)).toBe(true);
		}
		expect(button.dataset.busy).toBe("false");
		expect(css).toContain(
			"box-shadow: var(--record-ring), var(--record-glint), var(--record-halo)",
		);
		expect(css).toMatch(/\.recordButton:enabled:active\s*\{[^}]*scale\(0\.88\)/);
		expect(
			button.getElementsByClassName(
				"transition-[opacity,transform] duration-150 group-hover:scale-105 group-active:scale-90",
			),
		).toHaveLength(1);
	});

	it("disables press feedback while saving", () => {
		renderButton({ saving: true });
		const button = screen.getByTestId("launch-record-button");
		expect(button.hasAttribute("disabled")).toBe(true);
		expect(button.dataset.busy).toBe("true");
	});

	it("shows the recording pill immediately while capture opens", () => {
		renderButton({ starting: true });
		const button = screen.getByTestId("launch-record-button");
		expect(button.className).toContain("h-[34px]");
		expect(button.textContent).toBe("00:00");
		expect(screen.queryByTestId("launch-record-countdown")).toBeNull();
	});

	it("shows the clock as soon as recording begins", () => {
		renderButton({ recording: true });
		const button = screen.getByTestId("launch-record-button");
		expect(button.className).toContain("h-[34px]");
		expect(button.className).toContain("gap-2");
		expect(button.className).toContain("px-3");
		expect(button.textContent).toContain("00:00");
	});

	it.each([false, true])("uses a compact vertical layout when recording is %s", (recording) => {
		renderButton({ vertical: true, recording });
		const button = screen.getByTestId("launch-record-button");
		if (!recording) {
			expect(button.className).toContain("size-[36px]");
			return;
		}
		expect(button.className).toContain("flex-col");
		expect(button.className).toContain("w-[36px]");
		expect(button.className).toContain("px-0");
		expect(button.className).toContain("py-1.5");
	});

	it("runs the clock once the take is actually recording", () => {
		renderButton({ recording: true, starting: false, elapsedSeconds: 7 });
		expect(screen.getByTestId("launch-record-button").textContent).toBe("00:07");
	});

	it("keeps the same ring and halo from the click into the take", () => {
		const { rerender } = renderButton({ starting: true });
		const button = screen.getByTestId("launch-record-button");
		expect(button.textContent).toBe("00:00");
		expect(button.dataset.busy).toBe("true");
		const armed = button.className;
		rerender(
			<TooltipProvider>
				<HudRecordButton
					recording={true}
					paused={false}
					saving={false}
					starting={false}
					elapsedSeconds={0}
					label="Record"
					savingLabel="Saving"
					onClick={() => undefined}
				/>
			</TooltipProvider>,
		);
		expect(screen.getByTestId("launch-record-button")).toBe(button);
		expect(screen.queryByTestId("launch-record-countdown")).toBeNull();
		expect(button.getElementsByClassName(styles.recordDot)).toHaveLength(1);
		expect(button.textContent).toBe("00:00");
		expect(button.dataset.busy).toBe("true");
		expect(button.className).toBe(armed);
		expect(button.classList.contains(styles.recordButton)).toBe(true);
		expect(button.className).not.toMatch(/ring-2|shadow-\[/);
		expect(css).toMatch(
			/\.recordButton\[data-busy="true"\]:enabled:active\s*\{[^}]*scale\(0\.94\)/,
		);
	});
});
