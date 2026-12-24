import { toast } from "sonner";
import { create } from "zustand";
import type { AxcutWord } from "@/lib/ai-edition/schema";
import type { TranscriptLane } from "@/lib/ai-edition/timeline/aggregated-transcript";
import { nativeBridgeClient } from "@/native/client";
import type { AiEditionTokenUsage, AiEditionTranscriptProofreadProgress } from "@/native/contracts";

export interface ProofreadSourceRow {
	id: string;
	assetId: string;
	start: number;
	tokens: AxcutWord[];
	text: string;
}
export interface ProofreadSuggestion extends ProofreadSourceRow {
	proposed: string;
	checked: boolean;
}
type Mode = "words" | "sentences";
interface Session {
	projectId: string | null;
	lane: TranscriptLane | null;
	snapshot: ProofreadSourceRow[] | null;
	runId: string | null;
	status: "idle" | "running" | "review" | "clean" | "error";
	progress: Omit<AiEditionTranscriptProofreadProgress, "runId" | "usage"> | null;
	usage: AiEditionTokenUsage | null;
	model: string | null;
	suggestions: ProofreadSuggestion[];
	error: string | null;
}
interface ProofreadStore extends Session {
	mode: Mode;
	setMode: (mode: Mode) => void;
	reconcile: (
		projectId: string | null,
		lane: TranscriptLane,
		currentSource: ProofreadSourceRow[],
		laneBusy: boolean,
	) => void;
	startProofread: (
		projectId: string | null,
		lane: TranscriptLane,
		source: ProofreadSourceRow[],
		labels: { clean: string; error: string },
	) => Promise<void>;
	cancelProofread: () => void;
	toggleSuggestion: (id: string) => void;
	dismiss: () => void;
}

const idle: Session = {
	projectId: null,
	lane: null,
	snapshot: null,
	runId: null,
	status: "idle",
	progress: null,
	usage: null,
	model: null,
	suggestions: [],
	error: null,
};

function sameSource(before: ProofreadSourceRow[], current: ProofreadSourceRow[]) {
	return (
		before.length === current.length &&
		current.every((row, i) => {
			const prev = before[i];
			return (
				row.id === prev.id &&
				row.assetId === prev.assetId &&
				row.start === prev.start &&
				row.text === prev.text &&
				row.tokens.length === prev.tokens.length &&
				row.tokens.every((word, j) => {
					const old = prev.tokens[j];
					return (
						word.id === old.id &&
						word.text === old.text &&
						word.startSec === old.startSec &&
						word.endSec === old.endSec
					);
				})
			);
		})
	);
}

// The listener belongs to the renderer. Pane lifetimes are independent of a run.
let unsubscribe: (() => void) | undefined;
export const useTranscriptProofreadStore = create<ProofreadStore>((set, get) => ({
	...idle,
	mode: "words",
	setMode: (mode) => set({ mode }),
	reconcile(projectId, lane, currentSource, laneBusy) {
		const state = get();
		if (
			state.snapshot &&
			(state.projectId !== projectId ||
				state.lane !== lane ||
				laneBusy ||
				!sameSource(state.snapshot, currentSource))
		)
			state.cancelProofread();
	},
	cancelProofread() {
		const { runId } = get();
		set(idle);
		if (runId)
			void nativeBridgeClient.aiEdition.transcriptProofreadCancel?.(runId)?.catch(() => undefined);
	},
	dismiss() {
		get().cancelProofread();
	},
	toggleSuggestion(id) {
		set(({ suggestions }) => ({
			suggestions: suggestions.map((item) =>
				item.id === id ? { ...item, checked: !item.checked } : item,
			),
		}));
	},
	async startProofread(projectId, lane, source, labels) {
		if (get().runId) return;
		const runId = crypto.randomUUID();
		set({
			...idle,
			projectId,
			lane,
			snapshot: source,
			runId,
			status: "running",
		});
		try {
			if (
				typeof window !== "undefined" &&
				!unsubscribe &&
				typeof window.electronAPI?.onAiEditionProofreadProgress === "function"
			) {
				unsubscribe = window.electronAPI.onAiEditionProofreadProgress(
					({ runId, usage, ...progress }) => {
						if (runId === get().runId) set({ progress, usage: usage ?? get().usage });
					},
				);
			}
			const result = await nativeBridgeClient.aiEdition.transcriptProofread({
				runId,
				segments: source.map(({ id, text }) => ({ id, text })),
			});
			if (get().runId !== runId) return;
			if (result.cancelled) {
				set(idle);
				return;
			}
			const finished = {
				runId: null,
				progress: null,
				usage: result.usage ?? get().usage,
				model: result.model ?? null,
			};
			if (!result.success) {
				const error = result.error || labels.error;
				set({ ...finished, status: "error", error });
				toast.error(error);
				return;
			}
			const suggestions = source.flatMap((row) => {
				const proposed = result.segments[row.id]?.trim();
				return proposed && proposed !== row.text.trim()
					? [{ ...row, proposed, checked: true }]
					: [];
			});
			set({
				...finished,
				status: suggestions.length ? "review" : "clean",
				suggestions,
			});
			if (!suggestions.length) toast.success(labels.clean);
		} catch (cause) {
			if (get().runId !== runId) return;
			const error = cause instanceof Error && cause.message ? cause.message : labels.error;
			set({ runId: null, progress: null, status: "error", error });
			toast.error(error);
		}
	},
}));

export function resetTranscriptProofreadStore() {
	unsubscribe?.();
	unsubscribe = undefined;
	useTranscriptProofreadStore.setState({ ...idle, mode: "words" });
}
