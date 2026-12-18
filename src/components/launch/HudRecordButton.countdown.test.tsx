// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "../ui/tooltip";
import { HudRecordButton } from "./HudControls";
import styles from "./LaunchWindow.module.css";

function renderButton(props: Partial<Parameters<typeof HudRecordButton>[0]> = {}) {
	return render(
		<TooltipProvider>
			<HudRecordButton
				recording={false}
				paused={false}
				saving={false}
				starting={false}
				countdown={null}
				countingDone={false}
				elapsedSeconds={0}
				label="Record"
				savingLabel="Saving"
				onClick={() => undefined}
				{...props}
			/>
		</TooltipProvider>,
	);
}

describe("HudRecordButton countdown", () => {
	it("shows the on-screen digit in the middle of the button while arming", () => {
		renderButton({ starting: true, countdown: 3 });
		expect(screen.getByTestId("launch-record-countdown").textContent).toBe("3");
	});

	it("stays compact throughout the countdown", () => {
		renderButton({ starting: true, countdown: 2 });
		const button = screen.getByTestId("launch-record-button");
		expect(button.className).toContain("size-[36px]");
		// No clock and no spinner yet: one thing at a time.
		expect(button.textContent).toBe("2");
	});

	it("hands straight over to the clock once the digits end, with no spinner", () => {
		renderButton({ starting: true, countdown: null, countingDone: true });
		const button = screen.getByTestId("launch-record-button");
		expect(button.className).toContain("h-[34px]");
		expect(button.className).toContain("gap-2");
		expect(button.className).toContain("px-3");
		expect(button.textContent).toContain("00:00");
		expect(screen.queryByTestId("launch-record-countdown")).toBeNull();
	});

	it("keeps the same width between the click and the first digit", () => {
		renderButton({ starting: true, countdown: null, countingDone: false });
		const button = screen.getByTestId("launch-record-button");
		expect(button.className).toContain("size-[36px]");
		expect(button.textContent ?? "").not.toContain("00:00");
	});

	it.each([false, true])("uses a compact vertical layout when recording is %s", (recording) => {
		renderButton({ vertical: true, recording });
		const button = screen.getByTestId("launch-record-button");
		if (!recording) {
			expect(button.className).toContain("size-[36px]");
			return;
		}
		expect(button.className).toContain("flex-col");
		expect(button.className).toContain("px-1.5");
		expect(button.className).toContain("py-1.5");
	});

	it("runs the clock once the take is actually recording", () => {
		renderButton({ recording: true, starting: false, elapsedSeconds: 7 });
		expect(screen.getByTestId("launch-record-button").textContent).toBe("00:07");
	});

	it("keeps the same ring and halo from the countdown into the take, so nothing jumps", () => {
		const { rerender } = renderButton({ starting: true, countdown: 1 });
		const button = screen.getByTestId("launch-record-button");
		expect(screen.getByTestId("launch-record-countdown").textContent).toBe("1");
		const armed = button.className;
		rerender(
			<TooltipProvider>
				<HudRecordButton
					recording={true}
					paused={false}
					saving={false}
					starting={false}
					countdown={null}
					countingDone={true}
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
		const live = button.className;
		for (const token of [
			"ring-2",
			"ring-[#f87171]",
			"shadow-[0_0_0_4px_rgba(248,113,113,0.18)]",
			"bg-[rgba(248,113,113,0.30)]",
		]) {
			expect(armed).toContain(token);
			expect(live).toContain(token);
		}
	});
});
