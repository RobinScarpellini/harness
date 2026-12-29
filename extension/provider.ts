/**
 * Basalt fair-queue proxy connection manager for Pi.
 *
 * - Auto-detects the best reachable endpoint:
 *     1. BASALT_URL / LOCAL_LLM_URL (if explicitly set)
 *     2. http://127.0.0.1:8080 (localhost on llm-serv)
 *     3. http://192.168.2.11:8080 (same LAN)
 *     4. https://llm.scarpellini.me (external via Cloudflare Access env vars)
 * - Always routes through the fair-queue proxy (:8080 / HTTPS) with mandatory `/p/<project>/v1` tag.
 * - Probes `/control/api/status` on startup to discover live `context_length` and active preset.
 * - Registers the `local-llm` provider via `pi.registerProvider()` and provides `/basalt`.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const PROVIDER_ID = "local-llm";
export const GLIMMER_MODEL_ID = "Muse-Glimmer-1.5-30B";

const DEFAULT_ENDPOINTS = [
	{ origin: "http://127.0.0.1:8080", label: "localhost", timeoutMs: 450, remote: false },
	{ origin: "http://192.168.2.11:8080", label: "lan", timeoutMs: 750, remote: false },
	{ origin: "https://llm.scarpellini.me", label: "remote", timeoutMs: 2000, remote: true },
] as const;

const VALID_PRESETS = new Set([
	"glimmer-1x1m",
	"glimmer-2x640k",
	"glimmer-3x448k",
	"glimmer-4x320k",
	"glimmer-5x160k",
]);

export interface BasaltStatus {
	engine_state?: string;
	mode?: string;
	active_model?: string;
	active_alias?: string;
	policy?: string;
	upstream_model?: { context_length?: number; id?: string };
	mode_info?: { model?: string; label?: string; max_context?: number; max_running?: number; kv?: string; spec?: number };
	queue?: { max_concurrent?: number; active_total?: number; switching?: boolean; switching_to?: string | null };
	gpu?: { temp_c?: string; power_w?: string; vram_used_mib?: string; vram_total_mib?: string; util_pct?: string };
}

export interface ConnectionState {
	origin: string;
	label: string;
	remote: boolean;
	projectSlug: string;
	baseUrl: string;
	reachable: boolean;
	hasCfAccess: boolean;
	cfAccessFromEnv: boolean;
	cfHeaders?: Record<string, string>;
	status: BasaltStatus | null;
}

/** Read CF-Access headers from existing ~/.pi/agent/models.json if not set in env (never logged). */
function readModelsJsonCfHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> | null {
	try {
		const agentDir = env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
		const modelsPath = join(agentDir, "models.json");
		if (!existsSync(modelsPath)) return null;
		const parsed = JSON.parse(readFileSync(modelsPath, "utf8"));
		const hdrs = parsed?.providers?.[PROVIDER_ID]?.headers;
		if (!hdrs || typeof hdrs !== "object") return null;
		const id = hdrs["CF-Access-Client-Id"] || hdrs["cf-access-client-id"];
		const secret = hdrs["CF-Access-Client-Secret"] || hdrs["cf-access-client-secret"];
		if (typeof id === "string" && id && typeof secret === "string" && secret) {
			return { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret };
		}
		return null;
	} catch {
		return null;
	}
}

/** Sanitize a project slug to match fairqueue_proxy's `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` rule. */
export function sanitizeProjectSlug(raw: string): string {
	const cleaned = raw
		.trim()
		.replace(/[^A-Za-z0-9._-]+/g, "-")
		.replace(/^[^A-Za-z0-9]+/, "")
		.replace(/-+$/, "");
	const slug = cleaned || "pi-oppi";
	return slug.slice(0, 64);
}

/** Resolve the project slug from env vars or current working directory name. */
export function resolveProjectSlug(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
	const explicit = env.BASALT_PROJECT || env.LOCAL_LLM_PROJECT;
	if (explicit && explicit.trim()) return sanitizeProjectSlug(explicit);
	const dirName = basename(cwd || process.cwd()) || "workspace";
	return sanitizeProjectSlug(`pi-oppi-${dirName}`);
}

/** Strip trailing `/v1` or `/p/<slug>/v1` from a user-supplied URL to extract origin and optional project. */
export function parseExplicitUrl(rawUrl: string): { origin: string; embeddedProject?: string } {
	const trimmed = rawUrl.trim().replace(/\/+$/, "");
	const pMatch = trimmed.match(/^(https?:\/\/[^/]+)\/p\/([^/]+)(?:\/v1)?$/i);
	if (pMatch) return { origin: pMatch[1], embeddedProject: sanitizeProjectSlug(pMatch[2]) };
	const v1Match = trimmed.match(/^(https?:\/\/[^/]+)\/v1$/i);
	if (v1Match) return { origin: v1Match[1] };
	return { origin: trimmed };
}

function buildFetchHeaders(remote: boolean, cfHeaders?: Record<string, string>): Record<string, string> {
	if (remote && cfHeaders) return { ...cfHeaders };
	return {};
}

async function probeStatus(origin: string, timeoutMs: number, remote: boolean, cfHeaders?: Record<string, string>): Promise<BasaltStatus | null> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(`${origin}/control/api/status`, {
			method: "GET",
			headers: buildFetchHeaders(remote, cfHeaders),
			signal: controller.signal,
		});
		if (!res.ok) return null;
		const contentType = res.headers.get("content-type") || "";
		if (!contentType.includes("application/json")) return null;
		return (await res.json()) as BasaltStatus;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

export async function discoverConnection(cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<ConnectionState> {
	const cfAccessFromEnv = Boolean(env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET);
	const cfHeaders: Record<string, string> | undefined = cfAccessFromEnv
		? { "CF-Access-Client-Id": env.CF_ACCESS_CLIENT_ID!, "CF-Access-Client-Secret": env.CF_ACCESS_CLIENT_SECRET! }
		: (readModelsJsonCfHeaders(env) ?? undefined);
	const hasCfAccess = Boolean(cfHeaders);
	const explicitUrl = env.BASALT_URL || env.LOCAL_LLM_URL;

	if (explicitUrl && explicitUrl.trim()) {
		const { origin, embeddedProject } = parseExplicitUrl(explicitUrl);
		const remote = origin.startsWith("https://");
		const projectSlug = embeddedProject || resolveProjectSlug(cwd, env);
		const status = await probeStatus(origin, remote ? 2000 : 800, remote, cfHeaders);
		return {
			origin,
			label: "custom",
			remote,
			projectSlug,
			baseUrl: `${origin}/p/${projectSlug}/v1`,
			reachable: status !== null,
			hasCfAccess,
			cfAccessFromEnv,
			cfHeaders,
			status,
		};
	}

	const projectSlug = resolveProjectSlug(cwd, env);
	for (const candidate of DEFAULT_ENDPOINTS) {
		const status = await probeStatus(candidate.origin, candidate.timeoutMs, candidate.remote, cfHeaders);
		if (status !== null) {
			return {
				origin: candidate.origin,
				label: candidate.label,
				remote: candidate.remote,
				projectSlug,
				baseUrl: `${candidate.origin}/p/${projectSlug}/v1`,
				reachable: true,
				hasCfAccess,
				cfAccessFromEnv,
				cfHeaders,
				status,
			};
		}
	}

	// Fallback if server is temporarily down or restarting: prefer remote if CF creds exist, else localhost
	const fallback = hasCfAccess ? DEFAULT_ENDPOINTS[2] : DEFAULT_ENDPOINTS[0];
	return {
		origin: fallback.origin,
		label: `${fallback.label} (offline fallback)`,
		remote: fallback.remote,
		projectSlug,
		baseUrl: `${fallback.origin}/p/${projectSlug}/v1`,
		reachable: false,
		hasCfAccess,
		cfAccessFromEnv,
		cfHeaders,
		status: null,
	};
}

function buildModels(status: BasaltStatus | null) {
	const liveCtx = status?.upstream_model?.context_length || status?.mode_info?.max_context;
	const glimmerCtx = liveCtx && liveCtx > 0 ? liveCtx : 655360;

	return [
		{
			id: GLIMMER_MODEL_ID,
			name: "Muse Glimmer 1.5 30B (Basalt)",
			input: ["text", "image"] as ("text" | "image")[],
			reasoning: true,
			thinkingLevelMap: {
				minimal: "low",
				low: "low",
				medium: "medium",
				high: "xhigh",
				xhigh: "xhigh",
			},
			contextWindow: glimmerCtx,
			maxTokens: 32768,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		},
	];
}

export function registerBasaltProvider(pi: ExtensionAPI, conn: ConnectionState): void {
	// Prefer $ENV_VAR interpolation when env vars are set; otherwise forward headers read from models.json
	const headers: Record<string, string> = {};
	if (conn.remote && conn.hasCfAccess) {
		if (conn.cfAccessFromEnv) {
			headers["CF-Access-Client-Id"] = "$CF_ACCESS_CLIENT_ID";
			headers["CF-Access-Client-Secret"] = "$CF_ACCESS_CLIENT_SECRET";
		} else if (conn.cfHeaders) {
			headers["CF-Access-Client-Id"] = conn.cfHeaders["CF-Access-Client-Id"];
			headers["CF-Access-Client-Secret"] = conn.cfHeaders["CF-Access-Client-Secret"];
		}
	}

	pi.registerProvider(PROVIDER_ID, {
		baseUrl: conn.baseUrl,
		apiKey: "local",
		api: "openai-completions",
		headers: Object.keys(headers).length ? headers : undefined,
		compat: {
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsReasoningEffort: true,
			thinkingFormat: "openai",
			maxTokensField: "max_tokens",
		},
		models: buildModels(conn.status) as any,
	} as any);
}

function formatStatusReport(conn: ConnectionState, usage?: { tokens: number | null; contextWindow: number; percent: number | null }, compactRatio?: number): string {
	const lines = [
		`Basalt endpoint: ${conn.origin} [${conn.label}] (${conn.reachable ? "online" : "unreachable"})`,
		`Base URL:        ${conn.baseUrl}`,
		`Project tag:     ${conn.projectSlug}`,
	];
	if (conn.remote && !conn.hasCfAccess) {
		lines.push("Warning:         Remote endpoint selected without CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET env vars.");
	}
	const s = conn.status;
	if (s) {
		const ctx = s.upstream_model?.context_length || s.mode_info?.max_context;
		lines.push(`Active model:    ${s.active_alias || s.active_model || "unknown"} (mode: ${s.mode || "unknown"}, state: ${s.engine_state || "unknown"})`);
		if (ctx) lines.push(`Slot context:    ${ctx.toLocaleString()} tokens (slots: ${s.queue?.max_concurrent ?? "?"}, active: ${s.queue?.active_total ?? 0})`);
		if (s.gpu) {
			lines.push(`GPU:             ${s.gpu.util_pct ?? "?"}% util · ${s.gpu.vram_used_mib ?? "?"}/${s.gpu.vram_total_mib ?? "?"} MiB VRAM · ${s.gpu.temp_c ?? "?"}°C · ${s.gpu.power_w ?? "?"}W`);
		}
	}
	if (usage && usage.contextWindow) {
		const tokStr = usage.tokens !== null ? usage.tokens.toLocaleString() : "unknown";
		const pctStr = usage.percent !== null ? `${usage.percent.toFixed(1)}%` : "unknown";
		const ratioStr = compactRatio && compactRatio > 0 ? `${Math.round(compactRatio * 100)}%` : "disabled";
		lines.push(`Session context: ${tokStr} / ${usage.contextWindow.toLocaleString()} (${pctStr}) · soft-compact @ ${ratioStr}`);
	}
	return lines.join("\n");
}

export async function setupBasaltConnection(
	pi: ExtensionAPI,
	cwd: string,
	getCompactRatio: () => number,
): Promise<{ getConnection: () => ConnectionState }> {
	let conn = await discoverConnection(cwd);
	registerBasaltProvider(pi, conn);

	pi.registerCommand("basalt", {
		description: "Show Basalt server status, refresh connection, or switch preset (/basalt [status|refresh|mode <preset>])",
		handler: async (args, ctx) => {
			const parts = (args || "").trim().split(/\s+/).filter(Boolean);
			const sub = (parts[0] || "status").toLowerCase();

			if (sub === "refresh") {
				conn = await discoverConnection(ctx.cwd || cwd);
				registerBasaltProvider(pi, conn);
				const report = formatStatusReport(conn, ctx.getContextUsage(), getCompactRatio());
				if (ctx.hasUI) ctx.ui.notify(report, conn.reachable ? "info" : "warning");
				else console.log(report);
				return;
			}

			if (sub === "mode") {
				const preset = parts[1];
				if (!preset || !VALID_PRESETS.has(preset)) {
					const msg = `Usage: /basalt mode <preset>\nValid presets: ${Array.from(VALID_PRESETS).join(", ")}`;
					if (ctx.hasUI) ctx.ui.notify(msg, "warning");
					else console.log(msg);
					return;
				}
				try {
					const res = await fetch(`${conn.origin}/control/api/mode`, {
						method: "POST",
						headers: { "Content-Type": "application/json", ...buildFetchHeaders(conn.remote, conn.cfHeaders) },
						body: JSON.stringify({ mode: preset }),
					});
					const body = await res.text();
					if (!res.ok) {
						const errMsg = `Failed to switch Basalt mode to ${preset}: HTTP ${res.status} ${body}`;
						if (ctx.hasUI) ctx.ui.notify(errMsg, "error");
						else console.error(errMsg);
						return;
					}
					conn = await discoverConnection(ctx.cwd || cwd);
					registerBasaltProvider(pi, conn);
					const okMsg = `Switched Basalt mode to ${preset}.\n${formatStatusReport(conn, ctx.getContextUsage(), getCompactRatio())}`;
					if (ctx.hasUI) ctx.ui.notify(okMsg, "info");
					else console.log(okMsg);
				} catch (err: any) {
					const errMsg = `Error switching Basalt mode: ${err?.message || String(err)}`;
					if (ctx.hasUI) ctx.ui.notify(errMsg, "error");
					else console.error(errMsg);
				}
				return;
			}

			// Default: status (fresh quick probe)
			const freshStatus = await probeStatus(conn.origin, conn.remote ? 2000 : 600, conn.remote, conn.cfHeaders);
			if (freshStatus) {
				conn = { ...conn, reachable: true, status: freshStatus };
			}
			const report = formatStatusReport(conn, ctx.getContextUsage(), getCompactRatio());
			if (ctx.hasUI) ctx.ui.notify(report, conn.reachable ? "info" : "warning");
			else console.log(report);
		},
	});

	return { getConnection: () => conn };
}
