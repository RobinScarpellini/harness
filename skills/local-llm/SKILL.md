---
name: local-llm
description: Call the self-hosted dual-backend LLM stack (llm.scarpellini.me — llm-serv RTX 5080 Basalt + Mac mini M5 Pro 64 GB Splash/mlx-decision) correctly — endpoints by network location, mandatory project tagging (/p/<project>/v1), exact model IDs (Muse-Glimmer-1.5-30B, Mistral-5-Nano, Muse-Glimmer-1.5-30B-HQ, mammoth-1), /v1/systemone Decision API, Wolf gaming failover, maximized reserved context presets, benchmarked reasoning-effort selection, and proven Pi/Oppi harness & Workflow 1 handoff patterns. Use whenever configuring or running an agent, workflow, script, or tool against the local LLM stack.
---

# Local LLM Stack (`llm.scarpellini.me` — RTX 5080 + Mac mini M5 Pro)

Self-hosted **dual-backend** inference stack behind `llm-serv`'s single fair-queue proxy (`:8080` / `https://llm.scarpellini.me`) with unified `/v1/models`, Control UI, per-project telemetry, and Hydro-Sherbrooke energy accounting:

- **`llm-serv` (RTX 5080 16 GB VRAM · Basalt):** **`Muse-Glimmer-1.5-30B`** (Dense STQ 3.0bpw + **Thinkingless rank-1 PEFT LoRA** + DFlash-2 `--spec 16`, INT8 KV, Vision; default effort **`xhigh`**).
- **`mac-mini` (Apple M5 Pro 64 GB unified memory · `llama-swap` + Splash 1.9.3 / `mlx-decision`):** exclusive GPU swapping between **`Mistral-5-Nano`** *(Mac home/default)*, **`Muse-Glimmer-1.5-30B-HQ`** (Q8_0 + BF16 KV), and **`mammoth-1`** (`/v1/systemone` calibrated Decision API).

*(Qwen4 has been retired and removed from the server.)*

## 1. Endpoints & Required Rules

Pick the base URL for where your client runs, and **always include a project tag** (`/p/<project>/v1`):

| Client Location | OpenAI-Compatible Base URL | Anthropic Base URL | Auth |
| --- | --- | --- | --- |
| **On `llm-serv` (localhost)** | `http://127.0.0.1:8080/p/<project>/v1` | `http://127.0.0.1:8080/p/<project>` | `apiKey: "local"` (any non-empty string) |
| **Same LAN (`192.168.2.0/24`) / Docker / Mac mini** | `http://192.168.2.11:8080/p/<project>/v1` | `http://192.168.2.11:8080/p/<project>` | `apiKey: "local"` |
| **External (Internet / Remote)** | `https://llm.scarpellini.me/p/<project>/v1` | `https://llm.scarpellini.me/p/<project>` | `CF-Access-Client-Id` + `CF-Access-Client-Secret` headers |

**Mandatory rules:**
1. **Never bypass the proxy (`:8080`).** Never send requests directly to `:8081` (Basalt) or `192.168.2.74:8000` (Mac `llama-swap`) — all traffic (agents, scripts, workflows, benchmarks) must go through `:8080` so fair queueing, safe exclusive GPU swapping, Wolf failover, live activity, and telemetry work.
2. **Always tag every caller with a stable `<project>` slug** (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, e.g. `marigold-night`, `pi-oppi-myapp`, `hermes`, `opencode`, `my-workflow`):
   - **Preferred (works in every SDK/CLI):** embed it in the base URL as `/p/<project>/v1` (the proxy strips `/p/<project>` before forwarding `/v1/...`).
   - **Alternative (headers):** send `X-Project: <project>` (or `X-Agent-Id: <project>`).
   - Unlabeled requests receive an `X-LLM-Warning` header (and HTTP 400 when `FAIRQUEUE_REQUIRE_PROJECT=strict`).
3. **Never hardcode secrets** (Cloudflare Access credentials or Mac API keys) in code, prompts, or git repos. Load `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` from environment variables or your secret manager; `serv` strips client auth headers and injects the Mac Bearer token server-side.
4. **Control UI:** `http://127.0.0.1:8080/control` (localhost), `http://192.168.2.11:8080/control` (LAN), or `https://llm.scarpellini.me/control` (external, Google SSO).

Supported API endpoints: `/v1/models`, `/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages`, plus Decision API `/v1/systemone`, `/v1/decisions`, `/v1/decide`.

---

## 2. Unified Model Lineup, Presets & Failover

Model resolution is **exact-match only** — Mac models never silently downgrade to `serv` (they return HTTP `503` if the Mac mini is offline).

| Exact Model ID | Backend | Engine & Quant | Modalities | Context / Slots | Best For |
| --- | --- | --- | --- | --- | --- |
| **`Muse-Glimmer-1.5-30B`** *(serv default)* | `llm-serv` RTX 5080 | Basalt · STQ 3.0bpw + Thinkingless r1 LoRA + DFlash-2 (`--spec 16`, INT8 KV) | Text + Image | Preset-controlled (`1×1M` to `5×192K`, default `2×640K`) | Fastest local interactive coding, parallel subagents, daily work (default `xhigh`) |
| **`Mistral-5-Nano`** *(Mac home/default)* | `mac-mini` M5 Pro 64 GB | Splash 1.9.3 · NemoChonk-Nano-95B-A7B GSQ-RCO `IQ3_S` + DFlash-2 (`bf16` KV, 100G disk cache) | Text + Image | `4×512K` (`1.10M` hot BF16 KV pool, up to `1M` single-slot) | High-speed Mac default (`105–145 t/s` solo, `208 t/s` C=4, `1,880 t/s` pp, `275 ms` warm), Wolf failover target |
| **`Muse-Glimmer-1.5-30B-HQ`** | `mac-mini` M5 Pro 64 GB | Splash 1.9.3 · `Q8_0` + INT4 assistant + BF16 vision (`bf16` KV, 100G disk cache) | Text + Image | `4×512K` (`1.27M` hot BF16 KV pool, up to `1M` single-slot) | Near-lossless Q8_0 Glimmer when maximum precision matters (`--lora` Thinkingless adapter also verified) |
| **`mammoth-1`** | `mac-mini` M5 Pro 64 GB | `mlx-decision` 1.5.1 · `mammoth-1-8bit` (27B) | Multimodal Decision | `1×16K` (`/v1/systemone`) | Calibrated decision probabilities (`noul` / scoring) via `/v1/systemone`, `/v1/decisions`, `/v1/decide` |

### RTX 5080 (`serv`) Reserved-Context Presets (`--kv-pool full`)
Every slot's context is guaranteed upfront — one long chat cannot starve another, and prompts exceeding the active slot context return HTTP 400:

| Preset | Max Context / Slot | Concurrent Slots | Best For |
| --- | ---: | ---: | --- |
| `glimmer-1x1m` | `1,048,576` (1M) | 1 | Single ultra-long-context session |
| `glimmer-2x640k` *(default)* | `655,360` (640K) | 2 | Everyday interactive coding & research |
| `glimmer-3x512k` | `524,288` (512K) | 3 | Moderate parallel subagents (~293 t/s agg) |
| `glimmer-4x384k` | `393,216` (384K) | 4 | 4-wide parallel coding, benchmarks, batch deep research (~408 t/s agg) |
| `glimmer-5x192k` | `196,608` (192K) | 5 | 5-wide parallel subagents / batch fan-out (~452 t/s agg) |

### Mac mini Exclusive Swapping, Maintenance Mode & Wolf Gaming Failover
- **RTX 5080 Maintenance Mode (`HTTP 503`):** During Basalt updates/benchmarks, `Muse-Glimmer-1.5-30B` returns `HTTP 503` with `Retry-After: <sec>`, `X-LLM-Maintenance: true`, `X-LLM-Fallback-Models: Mistral-5-Nano, Muse-Glimmer-1.5-30B-HQ`, and a JSON `error.code == "maintenance"` (`retry_after_sec`, `eta_iso`, `fallback_models`). Calling agents should either wait `Retry-After` seconds or switch to the listed Mac mini models (which stay online).
- **Mac auto-swap:** `mac_scheduler` runs `auto` policy with 15 s dwell and 5 min return-to-home (`Mistral-5-Nano` by default). Requesting `Muse-Glimmer-1.5-30B-HQ` or `/v1/systemone` (`mammoth-1`) automatically drains, unloads, and swaps on `llama-swap`.
- **Wolf gaming failover:** When Wolf game streaming is active on `serv` (freeing the RTX 5080), `Muse-Glimmer-1.5-30B` requests transparently fail over to the Mac mini's chat home model (`Mistral-5-Nano`) with response headers `X-LLM-Failover: wolf-gaming` and `X-LLM-Served-Model: Mistral-5-Nano`.
- **Switching via Control or API:**
  - RTX 5080 preset: `POST /control/api/mode` (`{"mode": "<preset>"}`) or `/basalt mode <preset>` in Pi. Check `GET /control/api/status` first (`queue.active_total == 0` and `wolf.active == false`).
  - Mac mini model: `POST /control/api/mac/model` (`{"model": "Mistral-5-Nano"}`), `POST /control/api/mac/unload`, `POST /control/api/mac/home` (`{"model": "..."}`), or `/basalt mac <model|unload|home <model>>` in Pi.

---

## 3. Recommended `reasoning_effort` & Model Intelligence (Benchmarked)

> **Reporting rule for model comparisons:** Robin is a personal local user, not a commercial provider. Focus strictly on **intelligence / task-solving scores** (SWE pass rates, reasoning, tool calling, real failure modes) and keep comparisons concise (no walls of tables or metric dumps). If speed is mentioned at all, limit it to **1 line per model** (`model: XX tok/s (normal), XX tok/s (full context)`).

`Muse-Glimmer-1.5-30B` on `llm-serv` runs permanently with the **`Ash-Eriga/Muse-Glimmer-1.5-30B-Thinkingless`** rank-1 PEFT LoRA (`0.2 MiB` VRAM, DFlash-2 ON), which cuts single-shot `xhigh` thinking tokens by **-30% to -36%** while setting a new TrueTok intelligence high (**`71.8%`** 5-track avg, **`15/15` GPQA Diamond**, **`92%` IFEval**, **`93.3%` BFCL**, **`80%` SWE / 0 schema errors**).

| Model / Effort | Best For | Measured Intelligence & Behavior |
| --- | --- | --- |
| **Glimmer Thinkingless `xhigh`** *(serv default)* | Single-shot STEM/GPQA reasoning, deep verification, short-horizon coding | **Best TrueTok single-shot (`71.8%`):** `100%` GPQA (`15/15`), `92%` IFEval, `93.3%` BFCL, `80%` SWE (`-32%` SWE / `-30%` Reasoning tokens vs Base `xhigh`). On long 30–70 turn `hard8_code` SWE loops, `xhigh` averages `43K` out tok / `1,310s` (`8/16 = 50.0%`, 4 TO). |
| **Glimmer Thinkingless `high`** | Multi-turn coding agents (`harness` / Pi) on Thinkingless | **Best Thinkingless effort on `hard8_code` (`9/16 = 56.2%`, `1,000s`, 2 TO, `97.8%` cache hit)** — beats `xhigh` (`50.0%`) in pass rate and speed, and avoids Thinkingless `medium`'s hard-code regressions (`8/16 = 50.0%`, `394s`, 0 TO). *(Note: pre-Thinkingless Base `medium` reached `13/16 = 81.2%` / `570s` on `hard8_code`.)* |
| **Glimmer Thinkingless `low`** | Trivial chat, fast extraction/classification, simple summaries | Fastest latency (`~5.7s` SWE wall); avoid for hard coding (Thinkingless is tuned for `high`/`xhigh`). |
| **`Mistral-5-Nano`** *(Mac mini default)* | High-speed Mac inference, Wolf failover | TrueTok `core`: **`67.0%`** 6-track (`60.4%` 5-track: `100%` RULER, `88.3%` BFCL, `86.7%` GPQA, `72%` MATH, `60%` SWE, `23.3%` HumanEval+). Native `reasoning_effort` is **`low` / `high` / `max`** (always thinks — no `off`; pass `max_tokens >= 4096`). **Reference harness:** track [`mistralai/mistral-vibe`](https://github.com/mistralai/mistral-vibe) (checked at `v3.2.10`) for Mistral-specific prompt/effort/tool optimizations; `RobinScarpellini/harness` maps `medium → low` and appends Vibe's short-reasoning & parallel-tool-batching discipline for Mistral models only. |
| **`Muse-Glimmer-1.5-30B-HQ`** *(Mac mini Q8_0)* | Maximum weight precision (`Q8_0` + `BF16` KV) | `1.27M` hot BF16 KV (`313 t/s` 128K pp, `398 ms` warm, `49 t/s` decode, `84 t/s` C=4). Splash `--lora` verified with renamed Thinkingless adapter (`~/services/llm/adapters/muse-glimmer-1.5-30b-thinkingless-splash`). |

## 4. Benchmarked Harness & Workflow Playbook

Directly benchmarked on this stack against **Terminal-Bench 2.1**, **`ibragim-badertdinov/hard12`** (`hard8_code`, 8 repos × `k=2` = 16 trials), and **`Spec2App-Local`**:

1. **Always use `RobinScarpellini/harness` (Pi + Oppi) over Claude Code or FreeHand — proven `+18.7 pp` lift on BOTH Glimmer AND Mistral:**
   - On `hard8_code` (`Muse-Glimmer-1.5-30B` Base `medium`, 16 trials/arm): **`harness` (Oppi) scored `81.2%` (`13/16`, `570s`)** vs **`claude-code` `62.5%` (`10/16`, `591s`)** (**`+18.7 pp`**).
   - On `hard8_code` (`Mistral-5-Nano` on Mac mini, 16 trials/arm): **`harness` (Oppi) scored `31.2%` (`5/16`, `F2P 0.246`, `1,447s`, `98.7%` cache hit, 0 crashes)** vs **`claude-code` `12.5%` (`2/16`, `F2P 0.062`, `1,841s`, 3 crashes)** (**`+18.7 pp`**, **`2.5×` pass rate**, **`4×` F2P**, 35 min faster).
   - `FreeHand` regressed to `75%` vs `100%` and ran `2.3×` slower with frequent timeouts on a 30B model.
2. **Protect KV prefix caches on both Basalt & Splash — never mutate earlier conversation history mid-session:**
   - Immutable-prefix sessions achieve **88.6%–97.8% KV-cache hit rates** on Basalt and **97.9%–98.7%** on Splash (with persistent 100 GiB disk-backed prefix cache).
   - Mid-session observation masking (even step-aligned `M=10, step=10`) broke KV prefix caching (`88.6% → 75.6%`), spiked real new prefill compute **`+60%`**, and crashed accuracy **`-31.2 pp` (`81.2% → 50.0%`)**.
   - Keep `harness`'s default **55% soft compaction + lossless `search_session_history`**. On Mac mini's **`4×512K`** default (`524,288` context), 55% soft compaction caps each agent at `~282K`, so even 4 concurrent agents stay inside Splash's `1.10M–1.27M` hot BF16 KV pool without SSD paging.
3. **Frontier-to-Local App/Web Handoff (`RPG-ZeroRepo` Interface-First Pattern):**
   - When a frontier model plans an app/website for local models to implement, hand off a **3-file RPG bundle** instead of a flat prose spec:
     1. `ARCHITECTURE_RPG.md`: 2-level capability tree + explicit file dependency DAG + critical data-flow invariants.
     2. `src/contracts.ts` (or typed interfaces): shared types, error codes, and exported signatures (**zero implementation**).
     3. Topological `TODO.md`: bottom-up layer build order with deterministic `typecheck` / test checkpoints after each layer.
   - Measured gain on `Spec2App-Local` (`k=5` re-graded / `k=8` pooled): **`80.0%` vs `60.0%` (`+20 pp`)** full-pass rate (`87.5%` vs `50.0%` pooled) and **`-18% to -25%` faster** build wall time.
4. **System 1 Relational Model (`eltokh7/weave-8b-v0.1`) on Mac mini:**
   - `torchao` **`Int8WeightOnlyConfig`** on backbone linear layers (keeping `weave_head` + norms in BF16) cuts MPS memory from `14.23 → 7.76 GiB` (`15.36 → 9.27 GiB` driver peak, **`-6.1 GiB`**) with **`0.00%` edge flips** across all 5 verbs (`same`, `link`, `order`, `stance`, `edge` fast+deep; `MAE 0.0001–0.0029`, `r = 0.993–1.000`, `0.22–0.36s`), enabling co-residency with `mammoth-1` or `Muse-Glimmer-1.5-30B-HQ` on 64 GB. *(Avoid `Int4` via `IntxWeightOnlyConfig` on MPS: no driver RAM savings, 2× slower, up to `5.33%` edge flips.)*

---

## 5. Client Configuration Snippets

### Pi / Oppi (`RobinScarpellini/harness` v0.2+ — recommended)
Install the unified Pi harness (`RobinScarpellini/harness`), which auto-detects `127.0.0.1:8080` → `192.168.2.11:8080` → `https://llm.scarpellini.me`, auto-discovers the full unified `/v1/models` chat lineup (`Muse-Glimmer-1.5-30B` on RTX 5080 plus `Mistral-5-Nano` and `Muse-Glimmer-1.5-30B-HQ` on Mac mini, excluding decision-only `mammoth-1`) with `/p/<project>/v1` tagging and live `context_length`, bundles Oppi's lean 5-tool prompt + 55% soft compaction + lossless `search_session_history` + truncation auto-continue, and provides `/basalt [status|refresh|mode <preset>|mac <model|unload|home <model>>]`:
```bash
pi remove git:github.com/RobinScarpellini/basalt-oppi 2>/dev/null || true
pi remove git:github.com/huggingface/oppi 2>/dev/null || true
pi install git:github.com/RobinScarpellini/harness
```
- **Remote machines (outside LAN):** export `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` in your shell profile (or keep them in `~/.pi/agent/models.json`).
- **Optional env vars:** `BASALT_PROJECT` (default `pi-oppi-<dirname>`), `BASALT_URL` (override endpoint), `BASALT_COMPACT_RATIO` (default `0.55`, `0` to disable).

### Python (`openai` SDK — Chat & Vision on Either Backend)
```python
import os
from openai import OpenAI

headers = {}
if os.environ.get("CF_ACCESS_CLIENT_ID"):
    headers["CF-Access-Client-Id"] = os.environ["CF_ACCESS_CLIENT_ID"]
    headers["CF-Access-Client-Secret"] = os.environ["CF_ACCESS_CLIENT_SECRET"]

client = OpenAI(
    base_url="http://127.0.0.1:8080/p/my-project/v1",  # or 192.168.2.11:8080 / https://llm.scarpellini.me
    api_key="local",
    default_headers=headers,
)

# Pick: "Muse-Glimmer-1.5-30B" (RTX 5080, default xhigh), "Mistral-5-Nano" (Mac mini), or "Muse-Glimmer-1.5-30B-HQ" (Mac mini)
resp = client.chat.completions.create(
    model="Muse-Glimmer-1.5-30B",
    reasoning_effort="xhigh",
    messages=[{"role": "user", "content": "Hello"}],
)
```

### Decision API (`/v1/systemone` — `mammoth-1` on Mac mini)
```bash
curl -s http://127.0.0.1:8080/p/decision-app/v1/systemone \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "mammoth-1",
    "state": "Deploy passed all unit and integration tests with zero regressions.",
    "questions": {
      "safe_to_ship": "Is this change safe to ship?"
    }
  }'
```
*(Requests to `/v1/systemone`, `/v1/decisions`, or `/v1/decide` default to `mammoth-1` even if `model` is omitted, and automatically swap the Mac mini GPU to `mlx-decision`.)*

### Anthropic API / Claude Code *(note: Pi `harness` outperforms Claude Code by +18.7 pp on Glimmer)*
```bash
export ANTHROPIC_BASE_URL="http://127.0.0.1:8080/p/claude-code"
export ANTHROPIC_API_KEY="local"
export ANTHROPIC_MODEL="Muse-Glimmer-1.5-30B"  # or Mistral-5-Nano / Muse-Glimmer-1.5-30B-HQ
claude --model "$ANTHROPIC_MODEL"
```

### OpenCode (`~/.config/opencode/opencode.json`)
```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "local-llm": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Local LLM (RTX 5080 + Mac mini)",
      "options": {
        "baseURL": "http://127.0.0.1:8080/p/opencode/v1",
        "apiKey": "local"
      },
      "models": {
        "Muse-Glimmer-1.5-30B": { "name": "Muse Glimmer 1.5 (30B · RTX 5080)", "limit": { "context": 655360, "output": 32768 } },
        "Mistral-5-Nano": { "name": "Mistral 5 Nano (95B-A7B · Mac mini)", "limit": { "context": 524288, "output": 32768 } },
        "Muse-Glimmer-1.5-30B-HQ": { "name": "Muse Glimmer 1.5 HQ (30B Q8 · Mac mini)", "limit": { "context": 524288, "output": 32768 } }
      }
    }
  },
  "model": "local-llm/Muse-Glimmer-1.5-30B"
}
```
