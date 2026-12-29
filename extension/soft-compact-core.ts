/**
 * Pure (zero-dependency) helpers for adaptive soft compaction and verbatim branch search.
 */

const MAX_RESULT_CHARS = 12_000;
const MAX_SNIPPET_PER_ENTRY = 2_400;
const DEFAULT_COMPACT_RATIO = 0.55;

export interface TurnRecord {
	index: number;
	id: string;
	role: string;
	timestamp?: string;
	text: string;
}

export function getSoftCompactRatio(env: NodeJS.ProcessEnv = process.env): number {
	const raw = env.BASALT_COMPACT_RATIO ?? env.PI_COMPACT_RATIO;
	if (raw === undefined || raw.trim() === "") return DEFAULT_COMPACT_RATIO;
	const n = Number(raw);
	if (!Number.isFinite(n) || n <= 0) return 0; // disabled
	return Math.min(0.95, Math.max(0.1, n));
}

export function getSoftCompactTokenCap(contextWindow: number, env: NodeJS.ProcessEnv = process.env): number | null {
	const explicitRaw = env.BASALT_COMPACT_TOKENS ?? env.PI_COMPACT_TOKENS;
	if (explicitRaw !== undefined && explicitRaw.trim() !== "") {
		const cap = Number(explicitRaw);
		if (Number.isFinite(cap) && cap > 0) return Math.floor(cap);
		return null;
	}
	const ratio = getSoftCompactRatio(env);
	if (ratio <= 0 || !Number.isFinite(contextWindow) || contextWindow <= 0) return null;
	return Math.floor(contextWindow * ratio);
}

function extractContentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const b = block as Record<string, unknown>;
		if (b.type === "text" && typeof b.text === "string") {
			parts.push(b.text);
		} else if (b.type === "toolCall") {
			const name = String(b.name ?? "tool");
			const args = b.arguments ? JSON.stringify(b.arguments) : "{}";
			parts.push(`[tool_call ${name}(${args.slice(0, 300)})]`);
		}
	}
	return parts.join("\n").trim();
}

export function collectTurns(branchEntries: readonly any[]): TurnRecord[] {
	const turns: TurnRecord[] = [];
	for (const entry of branchEntries) {
		if (!entry || entry.type !== "message" || !entry.message) continue;
		const msg = entry.message;
		const role = String(msg.role ?? "unknown");
		const text = extractContentText(msg.content);
		if (!text) continue;
		turns.push({
			index: turns.length,
			id: String(entry.id ?? turns.length),
			role: role === "toolResult" ? `toolResult:${msg.toolName ?? "tool"}` : role,
			timestamp: entry.timestamp,
			text,
		});
	}
	return turns;
}

function scoreText(haystackLower: string, queryLower: string, tokens: string[], regex: RegExp | null): number {
	let score = 0;
	if (haystackLower.includes(queryLower)) score += 10;
	if (regex && regex.test(haystackLower)) score += 6;
	let matchedTokens = 0;
	for (const tok of tokens) {
		if (haystackLower.includes(tok)) {
			matchedTokens++;
			score += Math.min(5, Math.max(1, Math.floor(tok.length / 3)));
		}
	}
	if (tokens.length > 1 && matchedTokens === tokens.length) score += 8;
	return score;
}

function clipText(text: string, maxChars: number, queryLower: string): string {
	if (text.length <= maxChars) return text;
	const idx = text.toLowerCase().indexOf(queryLower);
	if (idx === -1) {
		return `${text.slice(0, maxChars)}\n[... truncated ${text.length - maxChars} chars]`;
	}
	const half = Math.floor(maxChars / 2);
	const start = Math.max(0, idx - half);
	const end = Math.min(text.length, start + maxChars);
	const prefix = start > 0 ? "[... " : "";
	const suffix = end < text.length ? " ...]" : "";
	return `${prefix}${text.slice(start, end)}${suffix}`;
}

export function searchBranchTurns(
	branchEntries: readonly any[],
	query: string,
	windowTurns = 1,
	maxMatches = 5,
): { text: string; matches: number; shownHits: number; totalTurns: number } {
	const turns = collectTurns(branchEntries);
	if (turns.length === 0) {
		return { text: "No session history turns found.", matches: 0, shownHits: 0, totalTurns: 0 };
	}

	const queryLower = query.toLowerCase();
	const tokens = queryLower
		.split(/[\s,;:()[\]{}|]+/)
		.map((t) => t.trim())
		.filter((t) => t.length >= 2);

	let regex: RegExp | null = null;
	try {
		regex = new RegExp(query, "i");
	} catch {
		regex = null;
	}

	const scored: { turn: TurnRecord; score: number }[] = [];
	for (const turn of turns) {
		if (turn.role === "toolResult:search_session_history") continue;
		const s = scoreText(turn.text.toLowerCase(), queryLower, tokens, regex);
		if (s > 0) scored.push({ turn, score: s });
	}

	if (scored.length === 0) {
		return {
			text: `No matches for "${query}" across ${turns.length} verbatim session turns.`,
			matches: 0,
			shownHits: 0,
			totalTurns: turns.length,
		};
	}

	scored.sort((a, b) => b.score - a.score || a.turn.index - b.turn.index);
	const topHits = scored.slice(0, maxMatches);

	const ranges: [number, number][] = topHits
		.map((h) => [Math.max(0, h.turn.index - windowTurns), Math.min(turns.length - 1, h.turn.index + windowTurns)] as [number, number])
		.sort((a, b) => a[0] - b[0]);

	const merged: [number, number][] = [];
	for (const [s, e] of ranges) {
		if (merged.length === 0 || s > merged[merged.length - 1][1] + 1) {
			merged.push([s, e]);
		} else {
			merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
		}
	}

	const chunks: string[] = [
		`Found ${scored.length} matching turn(s) for "${query}" across ${turns.length} verbatim turns (showing top ${topHits.length} with ±${windowTurns} window):`,
	];
	let totalChars = chunks[0].length;

	for (const [start, end] of merged) {
		for (let i = start; i <= end; i++) {
			const t = turns[i];
			const body = clipText(t.text, MAX_SNIPPET_PER_ENTRY, queryLower);
			const block = `\n--- [Turn #${t.index + 1} | ${t.role}] ---\n${body}`;
			if (totalChars + block.length > MAX_RESULT_CHARS) {
				chunks.push("\n[... output capped at 12000 chars; narrow your query for more specific turns ...]");
				totalChars = MAX_RESULT_CHARS;
				break;
			}
			chunks.push(block);
			totalChars += block.length;
		}
		if (totalChars >= MAX_RESULT_CHARS) break;
	}

	return {
		text: chunks.join("\n"),
		matches: scored.length,
		shownHits: topHits.length,
		totalTurns: turns.length,
	};
}
