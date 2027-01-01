/**
 * Pure system prompt helpers for Oppi (zero Pi runtime dependencies so unit tests can import directly).
 */

export const MISTRAL_MODEL_RE = /(?:^|\/)(?:mistral|nemochonk|devstral|codestral|ministral)/i;

export function isMistralModel(modelId?: string | null): boolean {
	return typeof modelId === "string" && MISTRAL_MODEL_RE.test(modelId.trim());
}

/**
 * Compact behavioral guidance adapted from Mistral's official reference harness
 * (`mistralai/mistral-vibe`, v3.2.10 `cli_ml4_2026-10_v2.md` & `cli_2026-08_v3.md`).
 * Appended only when running Mistral models to curb overthinking and sequential exploration.
 */
export const MISTRAL_VIBE_GUIDANCE = `Mistral execution discipline:
- IMPORTANT: keep your reasoning short. NEVER draft your answer or full file contents in your reasoning; write directly in your tool call or reply.
- Batch independent read/search calls in parallel in one response instead of running one command per turn. Prefer read and edit over bash for inspecting and modifying files, and batch multiple edits to the same file in one edit call.
- After an edit mismatch or two failures of the same approach, re-read the actual state once and switch strategy instead of oscillating.
- Once the requested changes and relevant checks pass, finish immediately — do not reopen settled choices or run speculative extra exploration.`;

export interface SystemPromptConfig {
	defaultTimeoutS?: number;
	maxOutputChars?: number;
}

export function buildSystemPrompt(
	cwd: string,
	contextFiles: { path: string; content: string }[] = [],
	modelId?: string | null,
	config: SystemPromptConfig = {},
): string {
	const defaultTimeoutS = config.defaultTimeoutS ?? 300;
	const maxOutputChars = config.maxOutputChars ?? 12_000;
	const parts = [
		`You are oppi, an autonomous coding agent working in a terminal. No one will answer questions: work until the task is fully done, verify the result, then reply with a short summary.

Tools: bash, read, edit, write, search_session_history.
- bash: each call runs in a fresh shell in ${cwd} (cd does not carry over). A command is stopped after ${defaultTimeoutS}s unless you pass a larger timeout (seconds). Output over ${maxOutputChars} chars keeps its start and end; the full output is saved to a file.
- Start servers and long jobs in the background: nohup CMD > /tmp/NAME.log 2>&1 & . They keep running after the call returns and after you finish.
- read: view a file (offset/limit for long ones) or an image.
- edit: exact-text replacements in one file; put several changes to a file in one call.
- write: create or overwrite a file.
- search_session_history: search earlier verbatim turns of this session (including pre-compaction history) when you need exact specs, constraints, paths, or error codes from earlier turns.

Use the facts the task and its files give you (dates, versions, paths, data) over your own assumptions.`,
	];
	if (isMistralModel(modelId)) parts.push(MISTRAL_VIBE_GUIDANCE);
	for (const file of contextFiles) parts.push(`Instructions from ${file.path}:\n${file.content}`);
	parts.push(`Working directory: ${cwd}`);
	return parts.join("\n\n");
}
