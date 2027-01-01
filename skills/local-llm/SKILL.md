---
name: local-llm
description: Call the self-hosted dual-backend LLM stack (llm.scarpellini.me — llm-serv RTX 5080 Basalt + remote Windows 11 RTX 4070 Ti SUPER System-1 & Time-Series CUDA node) correctly — endpoints by network location, mandatory project tagging (/p/<project>/v1), exact model IDs (Muse-Glimmer-1.5-30B, Mistral-5-Nano, weave-8b-v0.1, chronos-2, timesfm-2.5, mammoth-1), API paths (/v1/chat/completions, /v1/weave/*, /v1/forecast, /v1/systemone), Windows gaming guard, maximized reserved context presets, benchmarked reasoning-effort selection, and proven Pi/Oppi harness & Workflow 1 handoff patterns. Use whenever configuring or running an agent, workflow, script, or tool against the local LLM stack.
---

# Local LLM Stack (`llm.scarpellini.me` — RTX 5080 + RTX 4070 Ti SUPER)

Self-hosted **dual-backend** inference stack behind `llm-serv`'s single fair-queue proxy (`:8080` / `https://llm.scarpellini.me`) with unified `/v1/models`, Control UI, per-project telemetry, and Hydro-Sherbrooke energy accounting:

- **`llm-serv` (RTX 5080 16 GB VRAM · Basalt):** long-context chat & coding — **`Muse-Glimmer-1.5-30B`** *(default; Dense STQ 3.0bpw + **Thinkingless rank-1 PEFT LoRA** + DFlash-2 `--spec 16`, INT8 KV, Vision; default effort **`xhigh`**)* and standby **`Mistral-5-Nano`** (`mistral-1x200k`).
- **`win` (Windows 11 · RTX 4070 Ti SUPER 16 GB VRAM `sm_89` / 16 GB DDR5 · `llama-swap v287`):** dedicated **System-1 & Time-Series Forecasting CUDA node** over Cloudflare Tunnel `win-desktop`:
  - **Always-hot co-resident (`~9.2–11.5 GiB` VRAM):** **`weave-8b-v0.1`** (`torchao` INT8, `/v1/weave/*`) + persistent **`forecast-ts`** (**`chronos-2`** + **`timesfm-2.5`**, `1.31 GiB` VRAM, `/v1/forecast`).
  - **Swappable on-demand:** **`mammoth-1`** (native Windows CUDA 13.5 `llama-decide.exe` `Q4_K_M`, `-ngl 52`, `/v1/systemone`) — swaps with `weave-8b-v0.1` while `forecast-ts` stays resident.

## 1. Endpoints & Required Rules

Pick the base URL for where your client runs, and **always include a project tag** (`/p/<project>/v1`):

| Client Location | OpenAI-Compatible Base URL | Anthropic Base URL | Auth |
| --- | --- | --- | --- |
| **On `llm-serv` (localhost)** | `http://127.0.0.1:8080/p/<project>/v1` | `http://127.0.0.1:8080/p/<project>` | `apiKey: "local"` (any non-empty string) |
| **Same LAN (`192.168.2.0/24`) / Docker** | `http://192.168.2.11:8080/p/<project>/v1` | `http://192.168.2.11:8080/p/<project>` | `apiKey: "local"` |
| **External (Internet / Remote)** | `https://llm.scarpellini.me/p/<project>/v1` | `https://llm.scarpellini.me/p/<project>` | `CF-Access-Client-Id` + `CF-Access-Client-Secret` headers |

**Mandatory rules:**
1. **Never bypass the proxy (`:8080`).** Never send requests directly to `:8081` (Basalt) or `win-llm.scarpellini.me` — all traffic (agents, scripts, workflows, benchmarks) must go through `:8080` so fair queueing, safe GPU swapping, Wolf failover, Windows gaming guard, live activity, and telemetry work.
2. **Always tag every caller with a stable `<project>` slug** (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, e.g. `marigold-night`, `pi-oppi-myapp`, `hermes`, `opencode`, `my-workflow`):
   - **Preferred (works in every SDK/CLI):** embed it in the base URL as `/p/<project>/v1` (the proxy strips `/p/<project>` before forwarding `/v1/...`).
   - **Alternative (headers):** send `X-Project: <project>` (or `X-Agent-Id: <project>`).
   - Unlabeled requests receive an `X-LLM-Warning` header (and HTTP 400 when `FAIRQUEUE_REQUIRE_PROJECT=strict`).
3. **Never hardcode secrets** (Cloudflare Access credentials or `win-api.key`) in code, prompts, or git repos. Load `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` from environment variables or your secret manager; `serv` strips client auth headers and injects Windows upstream auth server-side.
4. **Control UI:** `http://127.0.0.1:8080/control` (localhost), `http://192.168.2.11:8080/control` (LAN), or `https://llm.scarpellini.me/control` (external, Google SSO).

Supported API endpoints: `/v1/models`, `/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages` (`serv`); `/v1/weave`, `/v1/weave/{same,link,order,edge,stance}`, `/v1/forecast`, `/v1/systemone`, `/v1/decisions`, `/v1/decide` (`win`).

---

## 2. Unified Model Lineup, Presets & Routing

Model resolution is **exact-match only** — Windows models never silently cross-route to `serv` (they return HTTP `503` if offline or gaming).

| Exact Model ID | Backend | Engine & Precision | API Path | Context / Co-residency | Best For |
| --- | --- | --- | --- | --- | --- |
| **`Muse-Glimmer-1.5-30B`** *(serv default)* | `llm-serv` RTX 5080 | Basalt · STQ 3.0bpw + Thinkingless r1 LoRA + DFlash-2 (`--spec 16`, INT8 KV) | `/v1/chat/completions`, `/v1/messages` | `1×1M` to `5×192K` (default `2×640K`) | Fastest local interactive coding, parallel subagents, long context, vision (default `xhigh`) |
| **`Mistral-5-Nano`** *(serv standby)* | `llm-serv` RTX 5080 | Basalt · MoE GSQ-RCO IQ3_XXS + MTP, INT8 KV | `/v1/chat/completions`, `/v1/messages` | `1×200K` (`mistral-1x200k`) | Standby RTX 5080 chat/vision model |
| **`weave-8b-v0.1`** *(win home)* | `win` RTX 4070 Ti SUPER | PyTorch `cu128` + `torchao` INT8 (`fast_dense`, `7.73 GiB`) | `/v1/weave/{same,link,order,edge,stance}` | Co-resident with `forecast-ts` (`2` slots, `16K`) | Fast pairwise clustering, 1:1 schema linking, ranking, causal edges, debate stance |
| **`chronos-2`** *(win persistent)* | `win` RTX 4070 Ti SUPER | PyTorch `cu128` BF16 (`0.45 GiB`) | `/v1/forecast` | Persistent co-resident (`4` slots, `8K`) | Zero-shot multivariate time-series forecasting with future covariates & quantiles |
| **`timesfm-2.5`** *(win persistent)* | `win` RTX 4070 Ti SUPER | PyTorch `cu128` (`0.86 GiB`) | `/v1/forecast` | Persistent co-resident (`4` slots, up to `15.3K` + `1K`) | Zero-shot long-context univariate forecasting with continuous quantile head |
| **`mammoth-1`** *(win swappable)* | `win` RTX 4070 Ti SUPER | Native CUDA 13.5 `llama-decide.exe` (`Q4_K_M`, `-ngl 52`, `block_bidirectional`) | `/v1/systemone`, `/v1/decisions`, `/v1/decide` | Swaps with `weave-8b-v0.1`; `forecast-ts` stays resident (`1` slot) | Calibrated System-1 `noul`/`choice`/`score` probability decisions (`22/22` exact vs 5080) |

### RTX 5080 (`serv`) Reserved-Context Presets (`--kv-pool full`)
Every slot's context is guaranteed upfront — one long chat cannot starve another, and prompts exceeding the active slot context return HTTP 400:

| Preset | Max Context / Slot | Concurrent Slots | Best For |
| --- | ---: | ---: | --- |
| `glimmer-1x1m` | `1,048,576` (1M) | 1 | Single ultra-long-context session |
| `glimmer-2x640k` *(default)* | `655,360` (640K) | 2 | Everyday interactive coding & research |
| `glimmer-3x512k` | `524,288` (512K) | 3 | Moderate parallel subagents |
| `glimmer-4x384k` | `393,216` (384K) | 4 | 4-wide parallel coding, benchmarks, batch deep research |
| `glimmer-5x192k` | `196,608` (192K) | 5 | 5-wide parallel subagents / batch fan-out |
| `mistral-1x200k` | `204,800` (200K) | 1 | Mistral 5 Nano standby preset |

### Maintenance Mode, Wolf Gaming Mode & Windows Gaming Guard
- **Maintenance Mode (`HTTP 503`):** During updates/benchmarks on either host (`POST /control/api/maintenance` or `POST /control/api/win/maintenance`), non-allowlisted requests return `HTTP 503` with `Retry-After: <sec>`, `X-LLM-Maintenance: true`, and JSON `error.code == "maintenance"`.
- **Windows co-residency & auto-swap:** `forecast-ts` (`chronos-2` + `timesfm-2.5`) stays loaded in its own persistent `llama-swap` group (`1.31 GiB` VRAM) with its own 4-slot scheduler (`win_forecast_scheduler`). `win_scheduler` manages `weave-8b-v0.1` ↔ `mammoth-1` (`auto` policy, 15 s dwell, 5 min idle return to `weave-8b-v0.1`); cold loads (~47–55 s) are handled cleanly via Cloudflare 524-safe `/running` polling.
- **Wolf gaming mode (`serv`):** When Wolf game streaming is active on `serv` (freeing the RTX 5080), chat requests return `HTTP 503` (`gaming_mode_active`) without cross-routing to the non-chat Windows models; Windows System-1 & forecasting endpoints stay online.
- **Windows gaming guard:** `win_metrics_exporter.py` monitors active 3D GPU processes on Windows (`gaming_procs`). While a game runs on Windows, Windows requests return `HTTP 503` (`win_gaming_active`) so gaming performance is untouched.
- **Switching via Control or API:**
  - RTX 5080 preset: `POST /control/api/mode` (`{"mode": "<preset>"}`).
  - RTX 4070 Ti SUPER model: `POST /control/api/win/model` (`{"model": "weave-8b-v0.1" | "chronos-2" | "mammoth-1"}`), `POST /control/api/win/unload`, `POST /control/api/win/home` (`{"model": "weave-8b-v0.1" | "mammoth-1"}`).

---

## 3. Recommended `reasoning_effort` & Model Intelligence (Benchmarked)

> **Reporting rule for model comparisons:** Robin is a personal local user, not a commercial provider. Focus strictly on **intelligence / task-solving scores** (SWE pass rates, reasoning, tool calling, calibration, real failure modes) and keep comparisons concise (no walls of tables or metric dumps). If speed is mentioned at all, limit it to **1 line per model**.

| Model / Effort | Best For | Measured Intelligence & Calibration |
| --- | --- | --- |
| **`Muse-Glimmer-1.5-30B` Thinkingless `xhigh`** *(serv default)* | Single-shot STEM/GPQA reasoning, deep verification, short-horizon coding | **Best TrueTok single-shot (`71.8%`):** `100%` GPQA (`15/15`), `92%` IFEval, `93.3%` BFCL, `80%` SWE (`-32%` SWE / `-30%` Reasoning tokens vs Base `xhigh`). |
| **`Muse-Glimmer-1.5-30B` Thinkingless `high`** | Multi-turn coding agents (`harness` / Pi) | Best Thinkingless effort on `hard8_code` (`9/16 = 56.2%`, `97.8%` cache hit). |
| **`Mistral-5-Nano`** *(serv standby)* | Coding/tools at `low`; hard STEM/math at `high` | `reasoning_effort` is `low` / `high` / `max` (always thinks, no `off`; pass `max_tokens >= 4096`). The harness maps `medium` to `low` and adds Mistral Vibe guidance for Mistral models only. Deployed IQ3_XXS pack vs BF16: `91.1%` top-1 agreement, mean KLD `0.073`. |
| **`weave-8b-v0.1`** *(win home, INT8 CUDA)* | Pairwise grouping, 1:1 schema linking, ranking, debate stance | **`link_schema` 8/8 (100%)**, **`order_fomc` 100%**, **`stance_debate` 100%**, `same_reason` F1 `0.789`, `same_sentiment` F1 `0.772` (`0.22–0.42 s` warm). |
| **`chronos-2` & `timesfm-2.5`** *(win persistent)* | Zero-shot time-series forecasting (multivariate + covariates / 15K univariate) | Chronos-2 MAE `0.446` (`0.316` w/ future covariate, `42.5 ms`); TimesFM 2.5 MAE `0.667` (`1.43 s`); both 100% 80%-PI coverage (`1.31 GiB` combined). |
| **`mammoth-1`** *(win swappable, Q4_K_M `-ngl 52`)* | Calibrated System-1 `noul`/`choice`/`score` probabilities | **22/22 exact top-answer match** across all 8 published requests (max prob diff `0.0198` vs RTX 5080, `block_bidirectional`, `~1.0 s/req`). |

## 4. Benchmarked Harness & Workflow Playbook

1. **Always use `RobinScarpellini/harness` (Pi + Oppi) over Claude Code or FreeHand** (`+18.7 pp` proven lift on `hard8_code`).
2. **Protect KV prefix caches — never mutate earlier conversation history mid-session** (`88.6%–97.8%` KV-cache hit rates; keep `harness`'s default 55% soft compaction + lossless `search_session_history`).
3. **Frontier-to-Local App/Web Handoff (`RPG-ZeroRepo` Interface-First Pattern):** hand off `ARCHITECTURE_RPG.md` + `src/contracts.ts` (zero implementation) + topological `TODO.md` (`+20 pp` full-pass rate on `Spec2App-Local`).

---

## 5. Client Configuration Snippets

### Pi / Oppi (`RobinScarpellini/harness`, recommended)
```bash
pi remove git:github.com/RobinScarpellini/basalt-oppi 2>/dev/null || true
pi remove git:github.com/huggingface/oppi 2>/dev/null || true
pi install git:github.com/RobinScarpellini/harness
```
- Finds the server (localhost, LAN, then remote) and lists its chat models. `/basalt [status|refresh|mode <preset>]` shows or changes the RTX 5080 preset.
- **Remote machines:** export `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` (or keep them in `~/.pi/agent/models.json`).
- **Optional:** `BASALT_PROJECT`, `BASALT_URL`, `BASALT_COMPACT_RATIO` (default `0.55`, `0` disables).

### Python (`openai` SDK — RTX 5080 Chat + Windows System-1 / Forecast HTTP)
```python
import os, requests
from openai import OpenAI

headers = {}
if os.environ.get("CF_ACCESS_CLIENT_ID"):
    headers["CF-Access-Client-Id"] = os.environ["CF_ACCESS_CLIENT_ID"]
    headers["CF-Access-Client-Secret"] = os.environ["CF_ACCESS_CLIENT_SECRET"]

BASE = "http://127.0.0.1:8080/p/my-project/v1"  # or 192.168.2.11:8080 / https://llm.scarpellini.me
client = OpenAI(base_url=BASE, api_key="local", default_headers=headers)

# Chat / Coding on RTX 5080: "Muse-Glimmer-1.5-30B" (default) or "Mistral-5-Nano"
resp = client.chat.completions.create(
    model="Muse-Glimmer-1.5-30B", reasoning_effort="xhigh",
    messages=[{"role": "user", "content": "Hello"}],
)

# Windows RTX 4070 Ti SUPER System-1 & Forecasting (same proxy, same auth/project tag)
weave = requests.post(f"{BASE}/weave/same", headers=headers, json={"data": [...], "criterion": "..."}).json()
fc = requests.post(f"{BASE}/forecast", headers=headers, json={"model": "chronos-2", "series": [[1, 2, 3, 4]], "horizon": 3}).json()
dec = requests.post(f"{BASE}/systemone", headers=headers, json={"state": "...", "questions": {...}}).json()
```

### Anthropic API / Claude Code
```bash
export ANTHROPIC_BASE_URL="http://127.0.0.1:8080/p/claude-code"
export ANTHROPIC_API_KEY="local"
export ANTHROPIC_MODEL="Muse-Glimmer-1.5-30B"
claude --model "$ANTHROPIC_MODEL"
```

### OpenCode (`~/.config/opencode/opencode.json`)
```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "local-llm": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Local LLM (RTX 5080)",
      "options": {
        "baseURL": "http://127.0.0.1:8080/p/opencode/v1",
        "apiKey": "local"
      },
      "models": {
        "Muse-Glimmer-1.5-30B": { "name": "Muse Glimmer 1.5 (30B · RTX 5080)", "limit": { "context": 655360, "output": 32768 } },
        "Mistral-5-Nano": { "name": "Mistral 5 Nano (95B-A7B · RTX 5080)", "limit": { "context": 204800, "output": 32768 } }
      }
    }
  },
  "model": "local-llm/Muse-Glimmer-1.5-30B"
}
```
