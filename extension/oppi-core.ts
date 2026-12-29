/**
 * Oppi core tools and lean system prompt (adapted from @huggingface/oppi, Apache-2.0).
 *
 * Replaces Pi's four default tools (`bash`, `read`, `edit`, `write`) with Harness-Leaderboard-tuned
 * implementations and sets Oppi's concise system prompt (including `search_session_history`).
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createEditToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	getShellConfig,
	SettingsManager,
	type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const num = (name: string, fallback: number) => {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value > 0 ? value : fallback;
};
const DEFAULT_TIMEOUT_S = num("OPPI_BASH_TIMEOUT", 300);
const MAX_TIMEOUT_S = 24 * 3600;
const MAX_OUTPUT_CHARS = num("OPPI_MAX_OUTPUT_CHARS", 12_000);
const WIN = process.platform === "win32";
const OUTPUT_DIR = process.env.OPPI_OUTPUT_DIR || (WIN ? join(tmpdir(), "oppi-output") : "/tmp/oppi-output");
const KILL_GRACE_MS = 2_000;
const EDIT_SNIPPET_CHARS = 3_000;

export function systemPrompt(cwd: string, contextFiles: { path: string; content: string }[] = []): string {
	const parts = [
		`You are oppi, an autonomous coding agent working in a terminal. No one will answer questions: work until the task is fully done, verify the result, then reply with a short summary.

Tools: bash, read, edit, write, search_session_history.
- bash: each call runs in a fresh shell in ${cwd} (cd does not carry over). A command is stopped after ${DEFAULT_TIMEOUT_S}s unless you pass a larger timeout (seconds). Output over ${MAX_OUTPUT_CHARS} chars keeps its start and end; the full output is saved to a file.
- Start servers and long jobs in the background: nohup CMD > /tmp/NAME.log 2>&1 & . They keep running after the call returns and after you finish.
- read: view a file (offset/limit for long ones) or an image.
- edit: exact-text replacements in one file; put several changes to a file in one call.
- write: create or overwrite a file.
- search_session_history: search earlier verbatim turns of this session (including pre-compaction history) when you need exact specs, constraints, paths, or error codes from earlier turns.

Use the facts the task and its files give you (dates, versions, paths, data) over your own assumptions.`,
	];
	for (const file of contextFiles) parts.push(`Instructions from ${file.path}:\n${file.content}`);
	parts.push(`Working directory: ${cwd}`);
	return parts.join("\n\n");
}

function alias(args: unknown, map: Record<string, string>): unknown {
	if (!args || typeof args !== "object" || Array.isArray(args)) return args;
	const out: Record<string, unknown> = { ...(args as Record<string, unknown>) };
	for (const [from, to] of Object.entries(map)) {
		if (from in out && !(to in out)) out[to] = out[from];
		if (from in out) delete out[from];
	}
	return out;
}

function requireArgs(tool: string, args: unknown, params: Record<string, string>, required: string[]): unknown {
	if (!args || typeof args !== "object" || Array.isArray(args)) return args;
	const given = args as Record<string, unknown>;
	const missing = required.filter((name) => given[name] === undefined);
	if (missing.length === 0) return args;
	const unknown = Object.keys(given).filter((k) => !(k in params));
	const expected = Object.entries(params)
		.map(([name, type]) => `${name} (${type}${required.includes(name) ? ", required" : ", optional"})`)
		.join(", ");
	throw new Error(
		`${tool}: missing required argument ${missing.map((m) => `"${m}"`).join(", ")}.` +
			(unknown.length ? ` Unknown argument ${unknown.map((u) => `"${u}"`).join(", ")}.` : "") +
			` ${tool} takes: ${expected}.`,
	);
}

const PATH_ALIASES = { file_path: "path", filePath: "path", filename: "path", file: "path", absolute_path: "path" };

export function collapseCarriageReturns(text: string): string {
	if (!text.includes("\r")) return text;
	return text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => {
			const parts = line.split("\r");
			for (let i = parts.length - 1; i >= 0; i--) if (parts[i] !== "") return parts[i];
			return "";
		})
		.join("\n");
}

const countLines = (text: string) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

export function truncateMiddle(text: string, limit: number, fullPath?: string): { text: string; truncated: boolean } {
	if (text.length <= limit) return { text, truncated: false };
	const headBudget = Math.floor(limit / 3);
	const tailBudget = limit - headBudget;
	let headEnd = text.lastIndexOf("\n", headBudget);
	if (headEnd < headBudget / 2) headEnd = headBudget;
	else headEnd += 1;
	let tailStart = text.indexOf("\n", text.length - tailBudget);
	if (tailStart === -1 || tailStart - (text.length - tailBudget) > tailBudget / 2) tailStart = text.length - tailBudget;
	else tailStart += 1;
	const head = text.slice(0, headEnd);
	const tail = text.slice(tailStart);
	const firstOmitted = countLines(head) + (head.endsWith("\n") || head === "" ? 1 : 0);
	const totalLines = countLines(text);
	const lastOmitted = totalLines - countLines(tail) + (tail.startsWith("\n") ? 0 : text[tailStart - 1] === "\n" ? 0 : 1);
	const omittedChars = tailStart - headEnd;
	const where = fullPath
		? ` Full output (${totalLines} lines): ${fullPath}. Search it with grep -n PATTERN ${fullPath}, or print a range with sed -n 'START,ENDp' ${fullPath}.`
		: "";
	const marker = `${head.endsWith("\n") ? "" : "\n"}[... ${omittedChars} chars omitted (lines ${firstOmitted}-${Math.max(firstOmitted, lastOmitted)} of ${totalLines}).${where} ...]\n`;
	return { text: head + marker + tail, truncated: true };
}

const SIGINT_BIT = 1n << 1n;

function groupMembers(pgid: number): number[] {
	if (existsSync("/proc/self/stat")) {
		const pids: number[] = [];
		for (const entry of readdirSync("/proc")) {
			if (!/^\d+$/.test(entry)) continue;
			try {
				const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
				const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
				if (Number(fields[2]) === pgid) pids.push(Number(entry));
			} catch {}
		}
		return pids;
	}
	const ps = spawnSync("ps", ["-A", "-o", "pid=,pgid="], { encoding: "utf8" });
	return (ps.stdout || "")
		.split("\n")
		.map((line) => line.trim().split(/\s+/).map(Number))
		.filter(([pid, group]) => group === pgid && pid > 0)
		.map(([pid]) => pid);
}

function isBackgroundJob(pid: number): boolean {
	try {
		const status = readFileSync(`/proc/${pid}/status`, "utf8");
		const mask = /SigIgn:\s*([0-9a-f]+)/.exec(status)?.[1];
		return mask !== undefined && (BigInt(`0x${mask}`) & SIGINT_BIT) !== 0n;
	} catch {
		return false;
	}
}

const signal = (pid: number, sig: NodeJS.Signals) => {
	try {
		process.kill(pid, sig);
	} catch {}
};

async function stopForeground(pgid: number, exited: () => boolean): Promise<void> {
	signal(-pgid, "SIGINT");
	const deadline = Date.now() + KILL_GRACE_MS;
	while (!exited() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
	for (const pid of groupMembers(pgid)) if (!isBackgroundJob(pid)) signal(pid, "SIGKILL");
	signal(pgid, "SIGKILL");
}

const killTree = (pid: number) =>
	spawn(join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/F", "/T", "/PID", String(pid)], {
		stdio: "ignore",
		windowsHide: true,
	}).once("error", () => {});

const shellConfig = (cwd: string): { shell: string; args: string[]; commandTransport?: string } =>
	WIN ? getShellConfig(SettingsManager.create(cwd).getShellPath()) : { shell: "bash", args: ["-c"] };

let runCounter = 0;

interface ShellRun {
	exitCode: number | null;
	signal: NodeJS.Signals | null;
	timedOut: boolean;
	aborted: boolean;
	seconds: number;
	output: string;
	outputFile: string;
}

async function runShell(command: string, cwd: string, timeoutS: number, abort?: AbortSignal): Promise<ShellRun> {
	mkdirSync(OUTPUT_DIR, { recursive: true });
	const outputFile = join(OUTPUT_DIR, `run-${process.pid}-${++runCounter}.log`);
	const fd = openSync(outputFile, "w");
	const started = Date.now();
	const { shell, args, commandTransport } = shellConfig(cwd);
	const viaStdin = commandTransport === "stdin";
	const viaEnv = commandTransport === "env";
	const spawnArgs = viaStdin || viaEnv ? args : [...args, command];
	const env = viaEnv ? { ...process.env, PI_BASH_COMMAND: command } : process.env;
	const child = spawn(shell, spawnArgs, { cwd, detached: !WIN, windowsHide: true, stdio: [viaStdin ? "pipe" : "ignore", fd, fd], env });
	closeSync(fd);
	if (viaStdin) child.stdin?.on("error", () => {}).end(command);
	let exited = false;
	let timedOut = false;
	let aborted = false;
	const done = new Promise<{ code: number | null; sig: NodeJS.Signals | null }>((resolve, reject) => {
		child.once("error", reject);
		child.once("exit", (code, sig) => {
			exited = true;
			resolve({ code, sig });
		});
	});
	const pgid = child.pid as number;
	const timer = setTimeout(() => {
		timedOut = true;
		if (WIN) killTree(pgid);
		else void stopForeground(pgid, () => exited);
	}, timeoutS * 1000);
	const onAbort = () => {
		aborted = true;
		if (WIN) killTree(pgid);
		else signal(-pgid, "SIGKILL");
	};
	abort?.addEventListener("abort", onAbort, { once: true });
	try {
		const { code, sig } = await done;
		const size = statSync(outputFile).size;
		const buffer = Buffer.alloc(size);
		const readFd = openSync(outputFile, "r");
		try {
			let offset = 0;
			while (offset < size) {
				const n = readSync(readFd, buffer, offset, size - offset, offset);
				if (n <= 0) break;
				offset += n;
			}
		} finally {
			closeSync(readFd);
		}
		return {
			exitCode: code,
			signal: sig,
			timedOut,
			aborted,
			seconds: (Date.now() - started) / 1000,
			output: buffer.toString("utf8"),
			outputFile,
		};
	} finally {
		clearTimeout(timer);
		abort?.removeEventListener("abort", onAbort);
	}
}

function formatSeconds(s: number): string {
	return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
}

const bashSchema = Type.Object({
	command: Type.String({ description: "Bash command to run" }),
	timeout: Type.Optional(Type.Number({ description: `Seconds before the command is stopped (default ${DEFAULT_TIMEOUT_S})` })),
});

function bashTool() {
	return {
		name: "bash",
		label: "bash",
		description: `Run a bash command in a fresh shell in the working directory and return its combined stdout and stderr. Stopped after ${DEFAULT_TIMEOUT_S}s unless timeout is set; background jobs (cmd > log 2>&1 &) keep running. Output over ${MAX_OUTPUT_CHARS} chars keeps the start and end, and the full output is saved to a file.`,
		promptSnippet: "Run bash commands",
		parameters: bashSchema,
		prepareArguments: (args: unknown) => {
			const out = alias(args, { cmd: "command", script: "command", timeout_seconds: "timeout", timeoutSeconds: "timeout", timeout_sec: "timeout" }) as Record<string, unknown>;
			if (out && typeof out.timeout === "string" && /^\d+(\.\d+)?$/.test(out.timeout)) out.timeout = Number(out.timeout);
			return requireArgs("bash", out, { command: "string", timeout: "seconds" }, ["command"]);
		},
		async execute(_id: string, params: { command: string; timeout?: number }, abort: AbortSignal | undefined, _onUpdate: unknown, ctx: { cwd?: string } | undefined) {
			const requested = params.timeout;
			if (requested !== undefined && (!Number.isFinite(requested) || requested <= 0)) {
				throw new Error(`Invalid timeout ${requested}: give a positive number of seconds (default ${DEFAULT_TIMEOUT_S}, max ${MAX_TIMEOUT_S}).`);
			}
			const timeoutS = Math.min(requested ?? DEFAULT_TIMEOUT_S, MAX_TIMEOUT_S);
			const cwd = ctx?.cwd || process.cwd();
			if (!existsSync(cwd)) throw new Error(`Working directory does not exist: ${cwd}`);
			const run = await runShell(params.command, cwd, timeoutS, abort);
			let fullPath: string | undefined;
			let output = collapseCarriageReturns(run.output);
			if (output.length > MAX_OUTPUT_CHARS) {
				fullPath = run.outputFile.replace(/\.log$/, ".full.log");
				copyFileSync(run.outputFile, fullPath);
			}
			try {
				unlinkSync(run.outputFile);
			} catch {}
			output = truncateMiddle(output, MAX_OUTPUT_CHARS, fullPath).text;
			const notes: string[] = [];
			if (run.aborted) notes.push("[command aborted]");
			else if (run.timedOut)
				notes.push(
					`[timed out after ${formatSeconds(timeoutS)}: the command was stopped; ${WIN ? "so were background jobs it started" : "background jobs it started are still running"}. If it needs longer, run it again with a larger timeout (seconds), or in the background (nohup CMD > /tmp/NAME.log 2>&1 &) and check the log.]`,
				);
			else if (run.exitCode !== 0) notes.push(run.exitCode === null ? `[killed by ${run.signal}]` : `[exit code ${run.exitCode}]`);
			if (!run.timedOut && run.seconds >= 30) notes.push(`[took ${formatSeconds(run.seconds)}]`);
			const body = output.trim() === "" ? "(no output)" : output.replace(/\n+$/, "");
			const text = notes.length ? `${body}\n${notes.join(" ")}` : body;
			return {
				content: [{ type: "text" as const, text }],
				details: { exitCode: run.exitCode, timedOut: run.timedOut, seconds: run.seconds, fullOutputPath: fullPath },
				isError: run.aborted || run.timedOut || run.exitCode !== 0,
			};
		},
	};
}

function readTool(cwd: string) {
	const base = createReadToolDefinition(cwd);
	return {
		...base,
		description:
			"Read a text file (up to 2000 lines or 50KB per call; use offset/limit for more) or an image (jpg, png, gif, webp, bmp), which is returned with its path.",
		prepareArguments: (args: unknown) =>
			requireArgs(
				"read",
				alias(args, { ...PATH_ALIASES, start_line: "offset", line: "offset", lines: "limit", max_lines: "limit" }),
				{ path: "string", offset: "first line, 1-based", limit: "number of lines" },
				["path"],
			),
		async execute(id: string, params: any, abort: any, onUpdate: any, ctx: any) {
			const result = await base.execute(id, params, abort, onUpdate, ctx);
			const content = result.content.map((block: any) =>
				block.type === "text" && block.text.startsWith("Read image file [")
					? { ...block, text: block.text.replace(/^Read image file \[/, `Image ${params.path} [`) }
					: block,
			);
			return { ...result, content };
		},
	};
}

const editSchema = Type.Object({
	path: Type.String(),
	edits: Type.Array(Type.Object({ oldText: Type.String(), newText: Type.String() })),
});

function editTool(cwd: string) {
	const base = createEditToolDefinition(cwd);
	return {
		...base,
		parameters: editSchema,
		description:
			"Edit one file by exact text replacement. Each edits[].oldText must match exactly once in the original file (keep it small but unique); edits must not overlap. Put all changes to one file in a single call. The result shows the changed lines.",
		prepareArguments: (args: unknown) => {
			let out = alias(args, PATH_ALIASES) as Record<string, any>;
			out = alias(out, { old_string: "oldText", new_string: "newText", old_str: "oldText", new_str: "newText", old: "oldText", new: "newText" }) as Record<string, any>;
			if (Array.isArray(out?.edits))
				out.edits = out.edits.map((e: unknown) =>
					alias(e, { old_string: "oldText", new_string: "newText", old_str: "oldText", new_str: "newText", old: "oldText", new: "newText" }),
				);
			const prepared = base.prepareArguments ? base.prepareArguments(out) : out;
			return requireArgs("edit", prepared, { path: "string", edits: "list of {oldText, newText}" }, ["path", "edits"]);
		},
		async execute(id: string, params: any, abort: any, onUpdate: any, ctx: any) {
			const result: any = await base.execute(id, params, abort, onUpdate, ctx);
			const diff: string = result.details?.diff ?? "";
			let snippet = diff.length > EDIT_SNIPPET_CHARS ? `${diff.slice(0, EDIT_SNIPPET_CHARS)}\n[... diff cut; read the file to see the rest]` : diff;
			snippet = snippet ? `\n${snippet}` : "";
			const n = params.edits?.length ?? 1;
			return {
				...result,
				content: [{ type: "text", text: `Edited ${params.path} (${n} replacement${n === 1 ? "" : "s"}). Changed lines (- old, + new):${snippet}` }],
			};
		},
	};
}

function writeTool(cwd: string) {
	const base = createWriteToolDefinition(cwd);
	return {
		...base,
		prepareArguments: (args: unknown) =>
			requireArgs("write", alias(args, { ...PATH_ALIASES, contents: "content", text: "content", data: "content" }), { path: "string", content: "string" }, ["path", "content"]),
		async execute(id: string, params: any, abort: any, onUpdate: any, ctx: any) {
			const result: any = await base.execute(id, params, abort, onUpdate, ctx);
			const content: string = params.content ?? "";
			const lines = countLines(content);
			return {
				...result,
				content: [{ type: "text", text: `Wrote ${params.path} (${lines} line${lines === 1 ? "" : "s"}, ${Buffer.byteLength(content)} bytes).` }],
			};
		},
	};
}

export function registerOppiCore(pi: ExtensionAPI, cwd: string): void {
	pi.registerTool(bashTool() as any);
	pi.registerTool(readTool(cwd) as any);
	pi.registerTool(editTool(cwd) as any);
	pi.registerTool(writeTool(cwd) as any);
	pi.on("before_agent_start", (event: any, ctx: any) => {
		const options = event.systemPromptOptions ?? {};
		const parts = [systemPrompt((options.cwd ?? ctx?.cwd ?? cwd).replace(/\\/g, "/"), options.contextFiles ?? [])];
		// Preserve any extra prompt sections added by third-party Pi extensions (e.g. TokenEconomizer/skills)
		const extraSections = options.sections as Record<string, string> | undefined;
		if (extraSections && typeof extraSections === "object") {
			for (const [key, val] of Object.entries(extraSections)) {
				if (typeof val === "string" && val.trim()) {
					parts.push(`<${key}>\n${val.trim()}\n</${key}>`);
				}
			}
		}
		return { systemPrompt: parts.join("\n\n") };
	});
}
