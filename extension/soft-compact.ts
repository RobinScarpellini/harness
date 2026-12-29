/**
 * Benchmarked long-session upgrades for Basalt + Oppi:
 *   1. Adaptive soft compaction (default ~55% of active model's contextWindow).
 *   2. Lossless `search_session_history` tool over raw verbatim branch entries.
 *   3. Hot-cache auto-continue on `stopReason === "length"` (max-token truncation).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { getSoftCompactRatio, getSoftCompactTokenCap, searchBranchTurns } from "./soft-compact-core.ts";

export { getSoftCompactRatio, getSoftCompactTokenCap, searchBranchTurns };

const searchSchema = Type.Object({
	query: Type.String({
		description: "Keywords, identifier, exact phrase, or regex pattern to search for in earlier verbatim session turns.",
	}),
	windowTurns: Type.Optional(
		Type.Number({
			description: "Number of surrounding turns before and after each match to include (default 1, max 3).",
		}),
	),
	maxMatches: Type.Optional(
		Type.Number({
			description: "Maximum number of top matching turns to return (default 5, max 10).",
		}),
	),
});

const COMPACT_INSTRUCTIONS =
	"Preserve all exact identifiers, file paths, error codes, numeric thresholds, and user constraints verbatim. " +
	"Add one line at the end of the summary reminding yourself that full pre-compaction verbatim turns remain searchable via the `search_session_history` tool.";

export function registerSoftCompactUpgrades(pi: ExtensionAPI): void {
	let autoContinueCount = 0;
	let compactInFlight = false;

	pi.on("agent_start", () => {
		autoContinueCount = 0;
	});

	pi.registerTool({
		name: "search_session_history",
		label: "search_session_history",
		description:
			"Search earlier verbatim turns of this session (including turns archived before context compaction) by keywords, identifier, or regex. Use this whenever you need exact wording, specs, constraints, error codes, file paths, or numbers from earlier in the conversation that may have been summarized away.",
		promptSnippet: "Search earlier verbatim session turns (including pre-compaction history)",
		parameters: searchSchema,
		async execute(_id, params, _abort, _onUpdate, ctx) {
			const query = (params.query ?? "").trim();
			if (!query) {
				return {
					content: [{ type: "text" as const, text: "Error: query must be a non-empty string." }],
					details: { matches: 0 },
					isError: true,
				};
			}
			const windowTurns = Math.max(0, Math.min(3, Math.floor(params.windowTurns ?? 1)));
			const maxMatches = Math.max(1, Math.min(10, Math.floor(params.maxMatches ?? 5)));
			const res = searchBranchTurns(ctx.sessionManager.getBranch(), query, windowTurns, maxMatches);
			return {
				content: [{ type: "text" as const, text: res.text }],
				details: { matches: res.matches, shownHits: res.shownHits, totalTurns: res.totalTurns },
			};
		},
	});

	// 1. Hot-cache auto-continue on max-token truncation
	pi.on("agent_before_settle", (event) => {
		if (event.outcome !== "completed" || autoContinueCount >= 2) return;
		const msgs = event.context.contextMessages;
		const last = msgs[msgs.length - 1] as any;
		if (last && last.role === "assistant" && last.stopReason === "length") {
			autoContinueCount++;
			return {
				continue: true,
				entries: [
					{
						type: "custom_message",
						customType: "basalt-oppi-auto-continue",
						content: "Your previous response hit the max output token limit and was truncated. Continue seamlessly from where you stopped.",
						display: false,
					},
				],
			};
		}
	});

	// 2. Adaptive soft compaction once context crosses the configured watermark (~55% default)
	pi.on("agent_settled", async (event, ctx) => {
		if (event.aborted || compactInFlight) return;
		const usage = ctx.getContextUsage();
		if (!usage || usage.tokens === null || !usage.contextWindow) return;
		const threshold = getSoftCompactTokenCap(usage.contextWindow);
		if (threshold === null || usage.tokens < threshold) return;

		const leaf = ctx.sessionManager.getLeafEntry();
		if (leaf && leaf.type === "compaction") return;

		compactInFlight = true;
		try {
			await new Promise<void>((resolve) => {
				ctx.compact({
					customInstructions: COMPACT_INSTRUCTIONS,
					onComplete: () => resolve(),
					onError: () => resolve(),
				});
			});
		} finally {
			compactInFlight = false;
		}
	});
}
