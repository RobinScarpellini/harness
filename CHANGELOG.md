# Changelog

## [0.2.2] - 2027-01-01

- Added `Mistral-5-Nano` on the RTX 5080 (Basalt): `mistral-1x200k` preset, 204,800 context, and Mistral effort mapping for any discovered Mistral model.
- Kept relational and forecasting models (`weave-8b-v0.1`, `chronos-2`, `timesfm-2.5`) out of chat selection.
- Updated the `local-llm` skill for the current stack (the Mac mini is gone; a Windows RTX 4070 Ti SUPER node serves System-1 and forecasting models).
- This repository replaces `basalt-oppi` and `local-llm-skill`.

## [0.2.1] - 2026-12-30

- Improved `Mistral-5-Nano` support based on Mistral's reference harness (`mistralai/mistral-vibe` v3.2.10):
  - Fixed `Mistral-5-Nano` `thinkingLevelMap` to match Mistral 5's native `low`/`high`/`max` levels (`off`/`minimal`/`low`/`medium` → `low`, `high` → `high`, `xhigh`/`max` → `max`), aligning default effort with Vibe's lowest-effort default for always-thinking models.
  - Added Mistral-only execution discipline (`oppi-prompt.ts`) adapted from Vibe (`cli_ml4_2026-10_v2.md` / `cli_2026-08_v3.md`) — concise reasoning, parallel read/search tool batching, loop recovery, and stop-on-pass — leaving Glimmer's prompt untouched.
- Fixed `thinkingLevelMap` on `Muse-Glimmer-1.5-30B` and `Muse-Glimmer-1.5-30B-HQ` to map `high` → `high` (instead of `xhigh`), matching the 3-effort Thinkingless `hard8_code` sweep where `high` (`56.2%`, `1,000s`) outperformed `xhigh` (`50.0%`, `1,310s`) on multi-turn SWE loops.
- Updated Mac mini default fallback context windows (`Mistral-5-Nano`, `Muse-Glimmer-1.5-30B-HQ`) from `256K` to `4×512K` (`524,288`), aligning Oppi's 55% soft-compaction ceiling (`~282K/agent × 4 = 1.13M`) with Splash's `1.10M–1.27M` hot BF16 KV pool.
- Updated `skills/local-llm/SKILL.md` with Mac mini TrueTok `core` (`Mistral-5-Nano`), Harbor `hard8_code` Oppi vs. Claude Code (`Mistral-5-Nano` `+18.7 pp` lift + Thinkingless 3-effort sweep), Splash `--lora` Thinkingless support, and `weave-8b-v0.1` INT8 quantization results.

## [0.2.0] - 2026-12-29

- Auto-discover the unified `/v1/models` lineup across both backends: `Muse-Glimmer-1.5-30B` (RTX 5080 Basalt) plus `Mistral-5-Nano` and `Muse-Glimmer-1.5-30B-HQ` (Mac mini M5 Pro Splash), excluding decision-only models (`mammoth-1`) from chat selection.
- Updated `VALID_PRESETS` to the 5 maximized RTX 5080 presets (`glimmer-1x1m`, `glimmer-2x640k`, `glimmer-3x448k`, `glimmer-4x320k`, `glimmer-5x160k`).
- Expanded `/basalt` status output to cover both RTX 5080 and Mac mini M5 Pro (loaded model, home model, slots/queue, Splash memory & KV cache fill, persistent cache hit rate, Mac power/thermals) and added `/basalt mac <model|unload|home <model>>`.
- Updated bundled `skills/local-llm/SKILL.md` for dual-backend models, `/v1/systemone`, Wolf failover, and Pi/Oppi workflow.

## [0.1.0] - 2026-12-29

- Initial unified `harness` repository merging the Oppi-based Pi extension and the `local-llm` skill (`skills/local-llm/SKILL.md`).
- Decoupled harness naming from any single inference server; works with any Pi provider while auto-registering `local-llm` (`Muse-Glimmer-1.5-30B`).
- Preserves third-party `systemPromptOptions.sections` alongside Oppi's lean system prompt.
