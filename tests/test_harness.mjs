import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	GLIMMER_HQ_MODEL_ID,
	GLIMMER_MODEL_ID,
	MISTRAL_NANO_MODEL_ID,
	VALID_PRESETS,
	buildModels,
	formatStatusReport,
	parseExplicitUrl,
	resolveProjectSlug,
	sanitizeProjectSlug,
} from "../extension/provider.ts";
import { MISTRAL_VIBE_GUIDANCE, buildSystemPrompt as systemPrompt, isMistralModel } from "../extension/oppi-prompt.ts";
import { getSoftCompactRatio, getSoftCompactTokenCap, searchBranchTurns } from "../extension/soft-compact-core.ts";

describe("provider helpers", () => {
	it("sanitizes project slugs to proxy constraints", () => {
		assert.equal(sanitizeProjectSlug("my repo / test!"), "my-repo-test");
		assert.equal(sanitizeProjectSlug("---leading"), "leading");
		assert.equal(sanitizeProjectSlug(""), "pi-oppi");
		assert.equal(sanitizeProjectSlug("a".repeat(100)).length, 64);
	});

	it("resolves project slug from env or cwd", () => {
		assert.equal(resolveProjectSlug("/tmp/foo", { BASALT_PROJECT: "custom-proj" }), "custom-proj");
		assert.equal(resolveProjectSlug("/home/robin/services/llm", {}), "pi-oppi-llm");
	});

	it("parses explicit URLs with or without /p/<project>/v1", () => {
		assert.deepEqual(parseExplicitUrl("http://127.0.0.1:8080/p/my-app/v1"), {
			origin: "http://127.0.0.1:8080",
			embeddedProject: "my-app",
		});
		assert.deepEqual(parseExplicitUrl("https://llm.scarpellini.me/v1/"), {
			origin: "https://llm.scarpellini.me",
		});
		assert.deepEqual(parseExplicitUrl("http://192.168.2.11:8080"), {
			origin: "http://192.168.2.11:8080",
		});
	});

	it("exposes all 5 maximized RTX 5080 Glimmer presets plus Mistral-5-Nano preset", () => {
		for (const preset of ["glimmer-1x1m", "glimmer-2x640k", "glimmer-3x512k", "glimmer-4x384k", "glimmer-5x192k", "mistral-1x200k"]) {
			assert.ok(VALID_PRESETS.has(preset), `missing preset ${preset}`);
		}
	});

	it("discovers Basalt-hosted Mistral-5-Nano on RTX 5080 without overwriting Glimmer context", () => {
		const status = {
			active_model: "mistral",
			mode: "mistral-1x200k",
			mode_info: { model: "mistral", max_context: 204800, max_running: 1 },
		};
		const discovered = [
			{ id: MISTRAL_NANO_MODEL_ID, owned_by: "basalt", context_length: 204800 },
			{ id: GLIMMER_MODEL_ID, owned_by: "basalt", context_length: 393216, status: { value: "standby" } },
		];
		const models = buildModels(status, discovered);
		const glimmer = models.find((m) => m.id === GLIMMER_MODEL_ID);
		const mistral = models.find((m) => m.id === MISTRAL_NANO_MODEL_ID);
		assert.equal(glimmer?.contextWindow, 393216);
		assert.equal(mistral?.contextWindow, 204800);
		assert.match(mistral?.name || "", /RTX 5080 · Basalt/);
		assert.equal(mistral?.thinkingLevelMap?.medium, "low");
		assert.equal(mistral?.thinkingLevelMap?.xhigh, "max");
	});

	it("discovers dual-backend chat models from /v1/models and excludes decision-only mammoth-1", () => {
		const status = {
			mode: "glimmer-2x640k",
			mode_info: { max_context: 655360, max_running: 2 },
			mac: {
				enabled: true,
				online: true,
				models: {
					mistral_nano: { alias: MISTRAL_NANO_MODEL_ID },
					glimmer_hq: { alias: GLIMMER_HQ_MODEL_ID },
					mammoth: { alias: "mammoth-1", is_decision: true },
				},
				modes: {
					"mac-mistral-4x512k": { max_context: 524288, max_running: 4 },
					"mac-glimmer-4x512k": { max_context: 524288, max_running: 4 },
				},
			},
		};
		const discovered = [
			{ id: GLIMMER_MODEL_ID, owned_by: "basalt", context_length: 655360 },
			{ id: MISTRAL_NANO_MODEL_ID, owned_by: "mac-mini", context_length: 524288 },
			{ id: GLIMMER_HQ_MODEL_ID, owned_by: "mac-mini", context_length: 524288 },
			{ id: "mammoth-1", owned_by: "mac-mini", context_length: 16384, meta: { is_decision: true } },
			{ id: "weave-8b-v0.1", owned_by: "mac-mini", context_length: 16384, meta: { is_decision: true, is_relational: true } },
			{ id: "chronos-2", owned_by: "win-desktop", context_length: 8192, meta: { is_forecast: true } },
			{ id: "Future-Chat-Model", owned_by: "mac-mini", context_length: 131072, architecture: { input_modalities: ["text", "image"] } },
		];
		const models = buildModels(status, discovered);
		assert.deepEqual(
			models.map((m) => m.id),
			[GLIMMER_MODEL_ID, MISTRAL_NANO_MODEL_ID, GLIMMER_HQ_MODEL_ID, "Future-Chat-Model"],
		);
		assert.equal(models[0].contextWindow, 655360);
		assert.equal(models[0].thinkingLevelMap?.high, "high");
		assert.equal(models[0].thinkingLevelMap?.xhigh, "xhigh");
		assert.equal(models[1].contextWindow, 524288);
		assert.equal(models[1].thinkingLevelMap?.low, "low");
		assert.equal(models[1].thinkingLevelMap?.medium, "low");
		assert.equal(models[1].thinkingLevelMap?.high, "high");
		assert.equal(models[1].thinkingLevelMap?.xhigh, "max");
		assert.equal(models[2].contextWindow, 524288);
		assert.equal(models[2].thinkingLevelMap?.high, "high");
		assert.equal(models[3].contextWindow, 131072);
		assert.deepEqual(models[3].input, ["text", "image"]);
	});

	it("applies Mistral-Vibe execution discipline only to Mistral models", () => {
		assert.equal(isMistralModel("Mistral-5-Nano"), true);
		assert.equal(isMistralModel("openai/Mistral-5-Nano"), true);
		assert.equal(isMistralModel("NemoChonk-Nano-95B"), true);
		assert.equal(isMistralModel("Muse-Glimmer-1.5-30B"), false);
		assert.equal(isMistralModel("Muse-Glimmer-1.5-30B-HQ"), false);

		const glimmerPrompt = systemPrompt("/app", [], "Muse-Glimmer-1.5-30B");
		const mistralPrompt = systemPrompt("/app", [], "Mistral-5-Nano");
		assert.ok(!glimmerPrompt.includes(MISTRAL_VIBE_GUIDANCE));
		assert.ok(mistralPrompt.includes(MISTRAL_VIBE_GUIDANCE));
		assert.match(mistralPrompt, /keep your reasoning short/i);
		assert.match(mistralPrompt, /parallel in one response/i);
	});

	it("formats dual-backend status report covering serv and Mac mini", () => {
		const report = formatStatusReport(
			{
				origin: "http://127.0.0.1:8080",
				label: "localhost",
				remote: false,
				projectSlug: "pi-oppi-llm",
				baseUrl: "http://127.0.0.1:8080/p/pi-oppi-llm/v1",
				reachable: true,
				hasCfAccess: false,
				cfAccessFromEnv: false,
				discoveredModels: [
					{ id: GLIMMER_MODEL_ID, context_length: 393216 },
					{ id: MISTRAL_NANO_MODEL_ID, context_length: 262144 },
					{ id: GLIMMER_HQ_MODEL_ID, context_length: 262144 },
				],
				status: {
					engine_state: "loaded",
					mode: "glimmer-4x384k",
					active_alias: GLIMMER_MODEL_ID,
					mode_info: { max_context: 393216, max_running: 4 },
					queue: { active_total: 1, max_concurrent: 4 },
					gpu: { util_pct: "42", vram_used_mib: "15390", vram_total_mib: "16303", temp_c: "58", power_w: "180" },
					mac: {
						enabled: true,
						online: true,
						running: [GLIMMER_HQ_MODEL_ID],
						home_model: "mistral_nano",
						models: {
							mistral_nano: { alias: MISTRAL_NANO_MODEL_ID },
							glimmer_hq: { alias: GLIMMER_HQ_MODEL_ID },
						},
						queue: { active_total: 1, max_concurrent: 4, queued_by_model: { glimmer_hq: 2 } },
						splash: {
							memory_used_bytes: 40 * 1024 ** 3,
							memory_budget_bytes: 54 * 1024 ** 3,
							kv_fill_pct: 17.3,
							kv_format: "bf16",
							memory_pressure: "normal",
							thermal_state: "nominal",
							persistent_cache: { enabled: true, used_bytes: 8 * 1024 ** 3, token_hit_rate: 0.63 },
						},
						metrics: {
							power_w: { sys: 58, gpu: 24, ram: 6 },
							temp_c: { gpu: 82 },
						},
					},
				},
			},
			{ tokens: 64000, contextWindow: 393216, percent: 16.3 },
			0.55,
		);
		assert.match(report, /RTX 5080 \(serv\): Muse-Glimmer-1\.5-30B/);
		assert.match(report, /Mac mini \(M5\):\s+online · loaded: Muse-Glimmer-1\.5-30B-HQ · home: Mistral-5-Nano/);
		assert.match(report, /KV 17\.3% \(bf16\)/);
		assert.match(report, /58W sys/);
		assert.match(report, /soft-compact @ 55%/);
	});
});

describe("soft-compact helpers", () => {
	it("computes default and overridden soft-compaction thresholds", () => {
		assert.equal(getSoftCompactRatio({}), 0.55);
		assert.equal(getSoftCompactRatio({ BASALT_COMPACT_RATIO: "0" }), 0);
		assert.equal(getSoftCompactTokenCap(524288, {}), Math.floor(524288 * 0.55));
		assert.equal(getSoftCompactTokenCap(524288, { BASALT_COMPACT_TOKENS: "120000" }), 120000);
		assert.equal(getSoftCompactTokenCap(524288, { BASALT_COMPACT_RATIO: "0" }), null);
	});

	it("searches pre-compaction verbatim turns and skips compaction / recursive tool results", () => {
		const branch = [
			{ type: "message", id: "1", message: { role: "user", content: "Use header X-BILLING-REV-7742-K9 and cap 37%." } },
			{ type: "message", id: "2", message: { role: "assistant", content: [{ type: "text", text: "Understood." }] } },
			{ type: "compaction", id: "c1", summary: "Compacted earlier turns." },
			{ type: "message", id: "3", message: { role: "toolResult", toolName: "search_session_history", content: [{ type: "text", text: "X-BILLING-REV-7742-K9" }] } },
			{ type: "message", id: "4", message: { role: "user", content: "Now implement the header." } },
		];
		const res = searchBranchTurns(branch, "X-BILLING-REV-7742-K9", 0, 5);
		assert.equal(res.matches, 1);
		assert.match(res.text, /X-BILLING-REV-7742-K9/);
		assert.match(res.text, /Turn #1 \| user/);
	});
});
