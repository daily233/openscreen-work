import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probeWindowAt, setWindowProbeOverlay, stopWindowProbe } from "./regionWindowProbe";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("electron", () => ({ app: {} }));
vi.mock("./native-bridge/cursor/recording/windowsNativeRecordingSession", () => ({
	findCursorSamplerPath: () => "cursor-sampler.exe",
}));

function queueChild() {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		kill: vi.fn(),
		killed: false,
	});
	vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
	return child;
}

const bounds = { x: 14, y: 20, width: 40, height: 60 };

describe("region window probe", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		setWindowProbeOverlay(null);
		stopWindowProbe();
		vi.useRealTimers();
		vi.resetAllMocks();
	});

	it("ignores a timed-out child?s late response during the next probe", async () => {
		const stale = queueChild();
		const fresh = queueChild();
		const first = probeWindowAt(1, 2);
		await vi.advanceTimersByTimeAsync(200);
		await expect(first).resolves.toBeNull();
		expect(stale.kill).toHaveBeenCalledOnce();

		const second = probeWindowAt(14, 20);
		stale.stdout.write(`${JSON.stringify({ bounds: null })}\n`);
		fresh.stdout.write(`${JSON.stringify({ bounds })}\n`);
		await expect(second).resolves.toEqual(bounds);
	});

	it("uses a fresh probe for a reopened overlay, even if Windows reuses its handle", async () => {
		const old = queueChild();
		const fresh = queueChild();
		setWindowProbeOverlay(42);
		const first = probeWindowAt(1, 2);
		setWindowProbeOverlay(null);
		setWindowProbeOverlay(42);
		const second = probeWindowAt(14, 20);

		expect(old.kill).toHaveBeenCalledOnce();
		await expect(first).resolves.toBeNull();
		expect(spawn).toHaveBeenLastCalledWith(
			"cursor-sampler.exe",
			["--window-at", "42"],
			expect.anything(),
		);
		fresh.stdout.write(`${JSON.stringify({ bounds })}\n`);
		await expect(second).resolves.toEqual(bounds);
	});

	it("restarts after a child error", async () => {
		const broken = queueChild();
		const fresh = queueChild();
		const first = probeWindowAt(1, 2);
		broken.emit("error", new Error("spawn failed"));
		await expect(first).resolves.toBeNull();

		const second = probeWindowAt(14, 20);
		broken.emit("exit", 1);
		fresh.stdout.write(`${JSON.stringify({ bounds })}\n`);
		await expect(second).resolves.toEqual(bounds);
	});
});
