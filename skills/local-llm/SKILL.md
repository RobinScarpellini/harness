---
name: local-llm
description: Call the self-hosted Basalt LLM server (llm.scarpellini.me / llm-serv RTX 5080, local model / local inference / local GPU) correctly — endpoints by network location, mandatory project tagging (/p/<project>/v1), model ID, maximized reserved context presets, benchmarked reasoning-effort selection, and proven agent harness & Workflow 1 handoff patterns. Use whenever configuring or running an agent, workflow, script, or tool (basalt-oppi/Pi, OpenCode, Claude Code, Hermes, Python/OpenAI SDK, curl) against the local LLM stack.
---

# Local LLM Stack (`llm.scarpellini.me` / Basalt)

Self-hosted **`Muse-Glimmer-1.5-30B`** inference server backed by **Basalt** (`DFlash-2 --spec 16`, INT8 KV, Vision) behind a per-user fair-queue proxy (`:8080`) with Control UI and project telemetry. *(Qwen4 has been retired and removed from the server.)*

## 1. Endpoints & Required Rules

Pick the base URL for where your client runs, and **always include a project tag** (`/p/<project>/v1`):

| Client Location | OpenAI-Compatible Base URL | Anthropic Base URL | Auth |
| --- | --- | --- | --- |
| **On `llm-serv` (localhost)** | `http://127.0.0.1:8080/p/<project>/v1` | `http://127.0.0.1:8080/p/<project>` | `apiKey: "local"` (any non-empty string) |
| **Same LAN (`192.168.2.0/24`) / Docker containers** | `http://192.168.2.11:8080/p/<project>/v1` | `http://192.168.2.11:8080/p/<project>` | `apiKey: "local"` |
| **External (Internet / Remote)** | `https://llm.scarpellini.me/p/<project>/v1` | `https://llm.scarpellini.me/p/<project>` | `CF-Access-Client-Id` + `CF-Access-Client-Secret` headers |

**Mandatory rules:**
1. **Never bypass the proxy (`:8080`).** Never send requests directly to `:8081` — all traffic (including scripts, workflows, and benchmarks) must go through `:8080` so per-user fair queueing, live activity, and telemetry work.
2. **Always tag every caller with a stable `<project>` slug** (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, e.g. `marigold-night`, `t3-pi-oppi`, `hermes`, `opencode`, `my-workflow`):
   - **Preferred (works in every SDK/CLI):** embed it in the base URL as `/p/<project>/v1` (the proxy strips `/p/<project>` before forwarding `/v1/...`).
   - **Alternative (headers):** send `X-Project: <project>` (or `X-Agent-Id: <project>`).
   - Unlabeled requests receive an `X-LLM-Warning` header (and return HTTP 400 when `FAIRQUEUE_REQUIRE_PROJECT=strict`).
3. **Never hardcode Cloudflare Access secrets** in code, prompts, or git repos. Load `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` from environment variables or your secret manager.
4. **Control UI:** `http://127.0.0.1:8080/control` (localhost), `http://192.168.2.11:8080/control` (LAN), or `https://llm.scarpellini.me/control` (external, Google SSO).

Supported API endpoints: `/v1/models`, `/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages`.

---

## 2. Model & Maximized Reserved-Context Presets

Exact model ID to pass in `"model"`: **`Muse-Glimmer-1.5-30B`** (`text` + `image` vision, Dense STQ 3.0bpw + DFlash-2 `--spec 16`, INT8 KV).

| Preset | Max Context / Slot | Concurrent Slots | Best For |
| --- | ---: | ---: | --- |
| `glimmer-1x1m` | `1,048,576` (1M) | 1 | Single ultra-long-context session |
| `glimmer-2x640k` *(default)* | `655,360` (640K) | 2 | Everyday interactive coding & research |
| `glimmer-3x448k` | `458,752` (448K) | 3 | Moderate parallel subagents |
| `glimmer-4x320k` | `327,680` (320K) | 4 | 4-wide parallel coding, benchmarks, batch deep research (~383 t/s agg) |
| `glimmer-5x160k` | `163,840` (160K) | 5 | 5-wide parallel subagents / batch fan-out |

- **Reserved context (`--kv-pool full`):** Every slot's context is guaranteed upfront — one long chat cannot starve another, and prompts exceeding the active slot context return HTTP 400.
- **Switching presets:** Choose on Control (`/control`) or `POST /control/api/mode` (`{"mode": "<preset>"}`), or `/basalt mode <preset>` inside Pi. Always check `GET /control/api/status` first (`active_total == 0` and `wolf.active == false`).

---

## 3. Recommended `reasoning_effort` (3 Levels — Skip `high`)

**Always set `reasoning_effort` explicitly** (omitting it defaults to `xhigh`). Based on TrueTok v0.2.0 evals on this hardware:

| Effort | Best For | Measured Intelligence & Behavior |
| --- | --- | --- |
| **`low`** | Everyday chat, summaries, classification, strict formatting/JSON (IFEval), fast tool calls | **Highest Everyday score (`81.1%`: `92%` IFEval)** + **`95%` BFCL** @ 642 t/s. Less overthinking improves literal constraint following. |
| **`medium`** *(default)* | Coding, SWE debugging, STEM/math reasoning, multi-source writing & fact-checking | **Peak SWE (`80%`), Reasoning (`80%`, `86.7%` GPQA), BFCL (`95%`)** in half the thinking tokens and half the wall time of `xhigh`. |
| **`xhigh`** | Hardest single-shot problems, deep verification, editorial judgment | Ties `medium` on SWE (`80%`, **0% tool-schema errors**) and Reasoning (`80%`) at ~2× wall time. |

*(Avoid `high`: empirically dominated — burns more thinking tokens than `xhigh` with lower accuracy.)*

---

## 4. Benchmarked Harness & Workflow Playbook (RTX 5080 Empirical Data)

Directly benchmarked on this RTX 5080 against **Terminal-Bench 2.1**, **`ibragim-badertdinov/hard12`** (TB 4.0 + DeepSWE 1.1), and **`Spec2App-Local`**:

1. **Always use `basalt-oppi` (Pi) over Claude Code or FreeHand for local coding:**
   - On `hard8_code` (`Muse-Glimmer-1.5-30B`, 16 trials/arm): **`basalt-oppi` scored `81.2%` (13/16)** vs **`claude-code` `62.5%` (10/16)** (`+18.7 pp`, faster, 12.4% fewer input tokens).
   - `FreeHand` regressed to `75%` vs `100%` and ran `2.3×` slower with frequent timeouts on a 30B model.
2. **Protect Basalt's KV prefix cache — never mutate earlier conversation history mid-session:**
   - Immutable-prefix sessions achieve **88.6%–97.6% KV-cache hit rates** on Basalt.
   - Mid-session observation masking (even step-aligned `M=10, step=10`) broke KV prefix caching (`88.6% → 75.6%`), spiked real new prefill compute **`+60%`**, and crashed accuracy **`-31.2 pp` (`81.2% → 50.0%`)**.
   - Keep `basalt-oppi`'s default **55% soft compaction + lossless `search_session_history`** (triggers only on very long sessions).
3. **Frontier-to-Local App/Web Handoff (`RPG-ZeroRepo` Interface-First Pattern):**
   - When a frontier model plans an app/website for local `Muse-Glimmer-1.5-30B` to implement, hand off a **3-file RPG bundle** instead of a flat prose spec:
     1. `ARCHITECTURE_RPG.md`: 2-level capability tree + explicit file dependency DAG + critical data-flow invariants.
     2. `src/contracts.ts` (or typed interfaces): shared types, error codes, and exported signatures (**zero implementation**).
     3. Topological `TODO.md`: bottom-up layer build order with deterministic `typecheck` / test checkpoints after each layer.
   - Measured gain on `Spec2App-Local` (`k=5` re-graded / `k=8` pooled): **`80.0%` vs `60.0%` (`+20 pp`)** full-pass rate (`87.5%` vs `50.0%` pooled) and **`-18% to -25%` faster** build wall time.

---

## 5. Client Configuration Snippets

### Pi / Oppi (`RobinScarpellini/harness` — recommended)
Install the unified Pi harness (`RobinScarpellini/harness`), which auto-detects `127.0.0.1:8080` → `192.168.2.11:8080` → `https://llm.scarpellini.me`, registers `local-llm/Muse-Glimmer-1.5-30B` automatically (no `models.json` needed) with `/p/<project>/v1` tagging and live slot `context_length`, bundles Oppi's lean 5-tool prompt + 55% soft compaction + lossless `search_session_history` + truncation auto-continue, and adds `/basalt [status|refresh|mode <preset>]`:
```bash
pi remove git:github.com/RobinScarpellini/basalt-oppi 2>/dev/null || true
pi remove git:github.com/huggingface/oppi 2>/dev/null || true
pi install git:github.com/RobinScarpellini/harness
```
- **Remote machines (outside LAN):** export `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` in your shell profile (or keep them in `~/.pi/agent/models.json` — `basalt-oppi` v0.1.1+ reads both without storing secrets).
- **Optional env vars:** `BASALT_PROJECT` (default `pi-oppi-<dirname>`), `BASALT_URL` (override endpoint), `BASALT_COMPACT_RATIO` (default `0.55`, `0` to disable).

### Python (`openai` SDK)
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

resp = client.chat.completions.create(
    model="Muse-Glimmer-1.5-30B",
    reasoning_effort="medium",  # "low" for everyday/formatting, "medium" default, "xhigh" for hardest single-shot
    messages=[{"role": "user", "content": "Hello"}],
)
```

### Anthropic API / Claude Code *(note: `basalt-oppi` outperforms Claude Code by +18.7 pp on Glimmer)*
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
      "name": "Local Basalt (RTX 5080)",
      "options": {
        "baseURL": "http://127.0.0.1:8080/p/opencode/v1",
        "apiKey": "local"
      },
      "models": {
        "Muse-Glimmer-1.5-30B": { "name": "Muse Glimmer 1.5 (30B)", "limit": { "context": 655360, "output": 32768 } }
      }
    }
  },
  "model": "local-llm/Muse-Glimmer-1.5-30B"
}
```

### `curl` Quick Test
```bash
curl -s http://127.0.0.1:8080/p/cli-test/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "Muse-Glimmer-1.5-30B",
    "reasoning_effort": "low",
    "messages": [{"role": "user", "content": "Reply with OK"}]
  }'
```
