# `harness`

Unified [Pi](https://pi.dev) coding-agent harness and `local-llm` skill repository (`RobinScarpellini/harness`).

## Contents

- **`extension/`** — Pi extension package:
  - Oppi core (`oppi-core.ts`): reworked `bash`, `read`, `edit`, `write` tools and lean system prompt (adapted from [`@huggingface/oppi`](https://github.com/huggingface/oppi), works with any Pi provider), plus Mistral-only execution discipline adapted from [`mistralai/mistral-vibe`](https://github.com/mistralai/mistral-vibe) (the canonical reference harness for Mistral models — check Vibe releases for Mistral prompt/effort/tool updates).
  - Long-session runtime (`soft-compact.ts`): adaptive ~55% soft compaction, lossless `search_session_history` tool over raw verbatim branch turns, and hot-cache auto-continue on max-token truncation.
  - Local server auto-connection (`provider.ts`): registers the `local-llm` provider (auto-detecting localhost → LAN → remote HTTPS with Cloudflare Access env/fallback headers, `/p/<project>/v1` tagging, unified `/v1/models` discovery of chat models such as `Muse-Glimmer-1.5-30B` and `Mistral-5-Nano` on the RTX 5080, live `context_length`, and `/basalt` dual-backend status + control commands) without restricting Oppi to any single backend.
- **`skills/local-llm/`** — Cross-client `local-llm` skill (`SKILL.md`) for Pi, Antigravity, Claude Code, OpenCode, Codex, and other agents.

## Install

### 1. Pi extension
```bash
# Remove older separate oppi package if installed:
pi remove git:github.com/RobinScarpellini/basalt-oppi 2>/dev/null || true
pi remove git:github.com/huggingface/oppi 2>/dev/null || true

# Install unified harness:
pi install git:github.com/RobinScarpellini/harness
```

### 2. Cross-client `local-llm` skill
```bash
npx skills add RobinScarpellini/harness -g -y
```

### Update
```bash
pi update --extensions
npx skills update -g -y
```

## License

Apache-2.0. Oppi tool definitions and system prompt adapted from [`@huggingface/oppi`](https://github.com/huggingface/oppi) (Apache-2.0).
