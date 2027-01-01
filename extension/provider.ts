/**
 * Dual-backend fair-queue proxy connection manager for Pi (RTX 5080 Basalt + Mac mini M5 Pro).
 *
 * - Auto-detects the best reachable endpoint:
 *     1. BASALT_URL / LOCAL_LLM_URL (if explicitly set)
 *     2. http://127.0.0.1:8080 (localhost on llm-serv)
 *     3. http://192.168.2.11:8080 (same LAN)
 *     4. https://llm.scarpellini.me (external via Cloudflare Access env vars)
 * - Always routes through the fair-queue proxy (:8080 / HTTPS) with mandatory `/p/<project>/v1` tag.
 * - Probes `/control/api/status` and `/p/<project>/v1/models` on startup to discover live
 *   models (`Muse-Glimmer-1.5-30B`, `Mistral-5-Nano`, `Muse-Glimmer-1.5-30B-HQ`) and context limits.
 * - Registers the `local-llm` provider via `pi.registerProvider()` and provides `/basalt`.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isMistralModel } from "./oppi-prompt.ts";

export const PROVIDER_ID = "local-llm";
export const GLIMMER_MODEL_ID = "Muse-Glimmer-1.5-30B";
export const MISTRAL_NANO_MODEL_ID = "Mistral-5-Nano";
export const GLIMMER_HQ_MODEL_ID = "Muse-Glimmer-1.5-30B-HQ";
export const MAMMOTH_MODEL_ID = "mammoth-1";
export const WEAVE_MODEL_ID = "weave-8b-v0.1";

const DEFAULT_ENDPOINTS = [
	{ origin: "http://127.0.0.1:8080", label: "localhost", timeoutMs: 450, remote: false },
	{ origin: "http://192.168.2.11:8080", label: "lan", timeoutMs: 750, remote: false },
	{ origin: "https://llm.scarpellini.me", label: "remote", timeoutMs: 2000, remote: true },
] as const;

export const VALID_PRESETS = new Set([
	"glimmer-1x1m",
	"glimmer-2x640k",
	"glimmer-3x512k",
	"glimmer-4x384k",
	"glimmer-5x192k",
	"mistral-1x200k",
]);

const MISTRAL_THINKING_LEVEL_MAP: Record<string, string> = {
	off: "low",
	minimal: "low",
	low: "low",
	medium: "low",
	high: "high",
	xhigh: "max",
	max: "max",
};

export interface DiscoveredModelEntry {
	id: string;
	owned_by?: string;
	context_length?: number;
	context_window?: number;
	architecture?: { input_modalities?: string[]; output_modalities?: string[] };
	meta?: { backend?: string; is_decision?: boolean; is_relational?: boolean; is_forecast?: boolean; max_context?: number; n_ctx?: number };
	status?: { value?: string };
}

export interface MacSplashSummary {
	model?: string;
	ready?: boolean;
	kv_format?: string;
	maximum_context_tokens?: number;
	memory_pressure?: string;
	thermal_state?: string;
	memory_used_bytes?: number;
	memory_budget_bytes?: number;
	kv_fill_pct?: number;
	kv_used_bytes?: number;
	kv_capacity_bytes?: number;
	persistent_cache?: { enabled?: boolean; used_bytes?: number; limit_bytes?: number; token_hit_rate?: number };
	active_requests?: number;
	decode_tok_s?: number;
}

export interface MacMetricsSummary {
	power_w?: { sys?: number; chip?: number; gpu?: number; ram?: number; cpu?: number; ane?: number };
	temp_c?: { cpu?: number; gpu?: number };
	gpu?: { active_pct?: number; freq_mhz?: number };
	memory?: { total_bytes?: number; used_bytes?: number; wired_bytes?: number; pressure_percent?: number };
	fans?: { name?: string; rpm?: number; max_rpm?: number }[];
}

export interface MacBackendStatus {
	enabled?: boolean;
	upstream?: string | null;
	online?: boolean;
	running?: string[];
	running_details?: { model?: string; state?: string }[];
	mode?: string;
	active_model?: string;
	home_model?: string;
	policy?: string;
	loading?: string | null;
	models?: Record<string, { alias: string; name?: string; short?: string; default_mode?: string; is_decision?: boolean }>;
	modes?: Record<string, { model?: string; label?: string; max_context?: number; max_running?: number; kv?: string }>;
	queue?: { max_concurrent?: number; active_total?: number; queued_by_model?: Record<string, number>; switching?: boolean; switching_to?: string | null };
	splash?: MacSplashSummary | null;
	metrics?: MacMetricsSummary | null;
}

export interface BasaltStatus {
	engine_state?: string;
	mode?: string;
	active_model?: string;
	active_alias?: string;
	policy?: string;
	upstream_model?: { context_length?: number; id?: string; meta?: { n_ctx?: number } };
	mode_info?: { model?: string; label?: string; max_context?: number; max_running?: number; kv?: string; spec?: number };
	queue?: { max_concurrent?: number; active_total?: number; queued_by_model?: Record<string, number>; switching?: boolean; switching_to?: string | null };
	gpu?: { temp_c?: string; power_w?: string; vram_used_mib?: string; vram_total_mib?: string; util_pct?: string };
	wolf?: { active?: boolean; switching?: string | null; lan_ip?: string };
	mac?: MacBackendStatus;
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
	discoveredModels: DiscoveredModelEntry[];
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

async function probeModels(
	origin: string,
	projectSlug: string,
	timeoutMs: number,
	remote: boolean,
	cfHeaders?: Record<string, string>,
): Promise<DiscoveredModelEntry[]> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(`${origin}/p/${projectSlug}/v1/models`, {
			method: "GET",
			headers: buildFetchHeaders(remote, cfHeaders),
			signal: controller.signal,
		});
		if (!res.ok) return [];
		const contentType = res.headers.get("content-type") || "";
		if (!contentType.includes("application/json")) return [];
		const payload = (await res.json()) as { data?: DiscoveredModelEntry[] };
		return Array.isArray(payload?.data) ? payload.data : [];
	} catch {
		return [];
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
		const timeoutMs = remote ? 2000 : 800;
		const status = await probeStatus(origin, timeoutMs, remote, cfHeaders);
		const discoveredModels = status !== null ? await probeModels(origin, projectSlug, timeoutMs, remote, cfHeaders) : [];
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
			discoveredModels,
		};
	}

	const projectSlug = resolveProjectSlug(cwd, env);
	for (const candidate of DEFAULT_ENDPOINTS) {
		const status = await probeStatus(candidate.origin, candidate.timeoutMs, candidate.remote, cfHeaders);
		if (status !== null) {
			const discoveredModels = await probeModels(candidate.origin, projectSlug, candidate.timeoutMs, candidate.remote, cfHeaders);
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
				discoveredModels,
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
		discoveredModels: [],
	};
}

function resolveEntryContext(entry: DiscoveredModelEntry | undefined, fallback: number): number {
	const candidates = [entry?.context_length, entry?.context_window, entry?.meta?.n_ctx, entry?.meta?.max_context];
	for (const c of candidates) {
		if (typeof c === "number" && Number.isFinite(c) && c > 0) return Math.floor(c);
	}
	return fallback;
}

function isDecisionOnly(entry: DiscoveredModelEntry): boolean {
	if (entry.meta?.is_decision || entry.meta?.is_relational || entry.meta?.is_forecast) return true;
	const low = entry.id.toLowerCase();
	return low === MAMMOTH_MODEL_ID || low === WEAVE_MODEL_ID;
}

export function buildModels(status: BasaltStatus | null, discoveredModels: DiscoveredModelEntry[] = []) {
	const byId = new Map<string, DiscoveredModelEntry>();
	for (const entry of discoveredModels) {
		if (entry && typeof entry.id === "string" && entry.id.trim()) {
			byId.set(entry.id, entry);
		}
	}

	const servIsGlimmer = !status?.active_model || status.active_model === "glimmer";
	const liveGlimmerCtx =
		(servIsGlimmer
			? status?.upstream_model?.context_length ||
				status?.upstream_model?.meta?.n_ctx ||
				status?.mode_info?.max_context
			: undefined) ||
		resolveEntryContext(byId.get(GLIMMER_MODEL_ID), 655360);
	const glimmerCtx = liveGlimmerCtx && liveGlimmerCtx > 0 ? liveGlimmerCtx : 655360;

	const models: Array<{
		id: string;
		name: string;
		input: ("text" | "image")[];
		reasoning: boolean;
		thinkingLevelMap?: Record<string, string>;
		contextWindow: number;
		maxTokens: number;
		cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
	}> = [
		{
			id: GLIMMER_MODEL_ID,
			name: "Muse Glimmer 1.5 30B (RTX 5080 · Basalt)",
			input: ["text", "image"],
			reasoning: true,
			thinkingLevelMap: {
				minimal: "low",
				low: "low",
				medium: "medium",
				high: "high",
				xhigh: "xhigh",
			},
			contextWindow: glimmerCtx,
			maxTokens: 32768,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		},
	];
	const registeredIds = new Set<string>([GLIMMER_MODEL_ID]);

	const macEnabled = Boolean(status?.mac?.enabled);
	const macModes = status?.mac?.modes || {};

	const registerMistral = (entry?: DiscoveredModelEntry) => {
		if (registeredIds.has(MISTRAL_NANO_MODEL_ID)) return;
		const isBasalt =
			entry?.owned_by === "basalt" ||
			entry?.meta?.backend === "basalt" ||
			status?.active_model === "mistral";
		const fallbackCtx = isBasalt
			? (status?.active_model === "mistral" ? status?.mode_info?.max_context : undefined) || 204800
			: macModes["mac-mistral-4x512k"]?.max_context || macModes["mac-mistral-4x256k"]?.max_context || 524288;
		models.push({
			id: MISTRAL_NANO_MODEL_ID,
			name: isBasalt
				? "Mistral 5 Nano 95B-A7B (RTX 5080 · Basalt)"
				: "Mistral 5 Nano 95B-A7B (Mac mini · Splash)",
			input: ["text", "image"],
			reasoning: true,
			thinkingLevelMap: { ...MISTRAL_THINKING_LEVEL_MAP },
			contextWindow: resolveEntryContext(entry, fallbackCtx),
			maxTokens: 32768,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
		registeredIds.add(MISTRAL_NANO_MODEL_ID);
	};

	const registerGlimmerHq = (entry?: DiscoveredModelEntry) => {
		if (registeredIds.has(GLIMMER_HQ_MODEL_ID)) return;
		const fallbackCtx = macModes["mac-glimmer-4x512k"]?.max_context || macModes["mac-glimmer-4x256k"]?.max_context || 524288;
		models.push({
			id: GLIMMER_HQ_MODEL_ID,
			name: "Muse Glimmer 1.5 30B HQ (Mac mini · Q8_0 BF16 KV)",
			input: ["text", "image"],
			reasoning: true,
			thinkingLevelMap: {
				minimal: "low",
				low: "low",
				medium: "medium",
				high: "high",
				xhigh: "xhigh",
			},
			contextWindow: resolveEntryContext(entry, fallbackCtx),
			maxTokens: 32768,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
		registeredIds.add(GLIMMER_HQ_MODEL_ID);
	};

	if (
		byId.has(MISTRAL_NANO_MODEL_ID) ||
		status?.active_model === "mistral" ||
		(macEnabled && status?.mac?.models?.mistral_nano)
	) {
		registerMistral(byId.get(MISTRAL_NANO_MODEL_ID));
	}
	if (byId.has(GLIMMER_HQ_MODEL_ID) || (macEnabled && status?.mac?.models?.glimmer_hq)) {
		registerGlimmerHq(byId.get(GLIMMER_HQ_MODEL_ID));
	}

	// Register any additional non-decision chat models advertised by /v1/models
	for (const entry of discoveredModels) {
		if (!entry?.id || registeredIds.has(entry.id) || isDecisionOnly(entry)) continue;
		const mods = entry.architecture?.input_modalities || [];
		const input: ("text" | "image")[] = mods.includes("image") ? ["text", "image"] : ["text"];
		const backendTag = entry.owned_by ? ` (${entry.owned_by})` : "";
		models.push({
			id: entry.id,
			name: `${entry.id}${backendTag}`,
			input,
			reasoning: true,
			...(isMistralModel(entry.id) ? { thinkingLevelMap: { ...MISTRAL_THINKING_LEVEL_MAP } } : {}),
			contextWindow: resolveEntryContext(entry, 262144),
			maxTokens: 32768,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
		registeredIds.add(entry.id);
	}

	return models;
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
		models: buildModels(conn.status, conn.discoveredModels) as any,
	} as any);
}

const fmtGb = (bytes?: number) => (bytes && bytes > 0 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : "?");

export function formatStatusReport(
	conn: ConnectionState,
	usage?: { tokens: number | null; contextWindow: number; percent: number | null },
	compactRatio?: number,
): string {
	const models = buildModels(conn.status, conn.discoveredModels);
	const lines = [
		`Proxy endpoint:  ${conn.origin} [${conn.label}] (${conn.reachable ? "online" : "unreachable"})`,
		`Base URL:        ${conn.baseUrl}`,
		`Project tag:     ${conn.projectSlug}`,
		`Chat models:     ${models.map((m) => m.id).join(", ")}`,
	];
	if (conn.remote && !conn.hasCfAccess) {
		lines.push("Warning:         Remote endpoint selected without CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET env vars.");
	}
	const s = conn.status;
	if (s) {
		const ctx = s.upstream_model?.context_length || s.upstream_model?.meta?.n_ctx || s.mode_info?.max_context;
		const wolfNote = s.wolf?.active ? " [WOLF GAMING ACTIVE -> Mac failover]" : "";
		lines.push(`RTX 5080 (serv): ${s.active_alias || s.active_model || "unknown"} (mode: ${s.mode || "unknown"}, state: ${s.engine_state || "unknown"})${wolfNote}`);
		if (ctx) lines.push(`  Slots/Context: ${ctx.toLocaleString()} tok/slot (${s.queue?.active_total ?? 0}/${s.queue?.max_concurrent ?? "?"} active)`);
		if (s.gpu && (s.gpu.vram_used_mib || s.gpu.power_w)) {
			lines.push(`  GPU:           ${s.gpu.util_pct ?? "?"}% util · ${s.gpu.vram_used_mib ?? "?"}/${s.gpu.vram_total_mib ?? "?"} MiB VRAM · ${s.gpu.temp_c ?? "?"}°C · ${s.gpu.power_w ?? "?"}W`);
		}

		const mac = s.mac;
		if (mac?.enabled) {
			const loadedStr = mac.loading
				? `loading ${mac.loading}`
				: mac.running?.length
					? mac.running.join(", ")
					: "standby (unloaded)";
			const homeAlias = (mac.home_model && mac.models?.[mac.home_model]?.alias) || mac.home_model || "Mistral-5-Nano";
			const qTotal = Object.values(mac.queue?.queued_by_model || {}).reduce((a, b) => a + b, 0);
			const activeSlots = Math.max(mac.queue?.active_total ?? 0, mac.splash?.active_requests ?? 0);
			lines.push(
				`Mac mini (M5):   ${mac.online ? "online" : "offline"} · loaded: ${loadedStr} · home: ${homeAlias}`,
			);
			lines.push(
				`  Slots/Queue:   ${activeSlots}/${mac.queue?.max_concurrent ?? 4} active${qTotal ? ` · ${qTotal} queued` : ""}`,
			);
			if (mac.splash) {
				const sp = mac.splash;
				const pc = sp.persistent_cache;
				const pcStr = pc?.enabled
					? ` · disk cache ${fmtGb(pc.used_bytes)} (${Math.round((pc.token_hit_rate ?? 0) * 100)}% tok hit)`
					: "";
				lines.push(
					`  Splash:        mem ${fmtGb(sp.memory_used_bytes)}/${fmtGb(sp.memory_budget_bytes)} · KV ${sp.kv_fill_pct ?? 0}% (${sp.kv_format ?? "bf16"})${pcStr} · ${sp.memory_pressure ?? "?"}/${sp.thermal_state ?? "?"}`,
				);
			}
			if (mac.metrics?.power_w) {
				const p = mac.metrics.power_w;
				const t = mac.metrics.temp_c;
				lines.push(
					`  Hardware:      ${Math.round(p.sys ?? 0)}W sys (GPU ${Math.round(p.gpu ?? 0)}W, RAM ${Math.round(p.ram ?? 0)}W) · ${Math.round(t?.gpu ?? t?.cpu ?? 0)}°C`,
				);
			}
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
		description: "Show dual-backend status, refresh models, switch RTX 5080 preset or Mac mini model (/basalt [status|refresh|mode <preset>|mac <model|unload|home <model>>])",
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

			if (sub === "mac") {
				const action = parts[1];
				if (!action) {
					const msg =
						"Usage:\n" +
						"  /basalt mac <Mistral-5-Nano|Muse-Glimmer-1.5-30B-HQ|mammoth-1>\n" +
						"  /basalt mac unload\n" +
						"  /basalt mac home <model>";
					if (ctx.hasUI) ctx.ui.notify(msg, "warning");
					else console.log(msg);
					return;
				}
				try {
					let endpoint = "/control/api/mac/model";
					let payload: Record<string, unknown> = { model: action, preload: true };
					let label = `loading ${action} on Mac mini`;
					if (action.toLowerCase() === "unload") {
						endpoint = "/control/api/mac/unload";
						payload = {};
						label = "unloading Mac mini GPU";
					} else if (action.toLowerCase() === "home") {
						const homeTarget = parts[2];
						if (!homeTarget) {
							const msg = "Usage: /basalt mac home <Mistral-5-Nano|Muse-Glimmer-1.5-30B-HQ|mammoth-1>";
							if (ctx.hasUI) ctx.ui.notify(msg, "warning");
							else console.log(msg);
							return;
						}
						endpoint = "/control/api/mac/home";
						payload = { model: homeTarget };
						label = `setting Mac mini home model to ${homeTarget}`;
					}
					const res = await fetch(`${conn.origin}${endpoint}`, {
						method: "POST",
						headers: { "Content-Type": "application/json", ...buildFetchHeaders(conn.remote, conn.cfHeaders) },
						body: JSON.stringify(payload),
					});
					const body = await res.text();
					if (!res.ok) {
						const errMsg = `Failed (${label}): HTTP ${res.status} ${body}`;
						if (ctx.hasUI) ctx.ui.notify(errMsg, "error");
						else console.error(errMsg);
						return;
					}
					conn = await discoverConnection(ctx.cwd || cwd);
					registerBasaltProvider(pi, conn);
					const okMsg = `Mac mini updated (${label}).\n${formatStatusReport(conn, ctx.getContextUsage(), getCompactRatio())}`;
					if (ctx.hasUI) ctx.ui.notify(okMsg, "info");
					else console.log(okMsg);
				} catch (err: any) {
					const errMsg = `Error controlling Mac mini: ${err?.message || String(err)}`;
					if (ctx.hasUI) ctx.ui.notify(errMsg, "error");
					else console.error(errMsg);
				}
				return;
			}

			// Default: status (fresh quick probe of status + models)
			const timeoutMs = conn.remote ? 2000 : 600;
			const [freshStatus, freshModels] = await Promise.all([
				probeStatus(conn.origin, timeoutMs, conn.remote, conn.cfHeaders),
				probeModels(conn.origin, conn.projectSlug, timeoutMs, conn.remote, conn.cfHeaders),
			]);
			if (freshStatus) {
				conn = {
					...conn,
					reachable: true,
					status: freshStatus,
					discoveredModels: freshModels.length ? freshModels : conn.discoveredModels,
				};
				registerBasaltProvider(pi, conn);
			}
			const report = formatStatusReport(conn, ctx.getContextUsage(), getCompactRatio());
			if (ctx.hasUI) ctx.ui.notify(report, conn.reachable ? "info" : "warning");
			else console.log(report);
		},
	});

	return { getConnection: () => conn };
}
