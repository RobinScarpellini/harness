# Changelog

## [0.2.0] - 2026-12-29

- Auto-discover the unified `/v1/models` lineup across both backends: `Muse-Glimmer-1.5-30B` (RTX 5080 Basalt) plus `Mistral-5-Nano` and `Muse-Glimmer-1.5-30B-HQ` (Mac mini M5 Pro Splash), excluding decision-only models (`mammoth-1`) from chat selection.
- Updated `VALID_PRESETS` to the 5 maximized RTX 5080 presets (`glimmer-1x1m`, `glimmer-2x640k`, `glimmer-3x448k`, `glimmer-4x320k`, `glimmer-5x160k`).
- Expanded `/basalt` status output to cover both RTX 5080 and Mac mini M5 Pro (loaded model, home model, slots/queue, Splash memory & KV cache fill, persistent cache hit rate, Mac power/thermals) and added `/basalt mac <model|unload|home <model>>`.
- Updated bundled `skills/local-llm/SKILL.md` for dual-backend models, `/v1/systemone`, Wolf failover, and Pi/Oppi workflow.

## [0.1.0] - 2026-12-29

- Initial unified `harness` repository merging the Oppi-based Pi extension and the `local-llm` skill (`skills/local-llm/SKILL.md`).
- Decoupled harness naming from any single inference server; works with any Pi provider while auto-registering `local-llm` (`Muse-Glimmer-1.5-30B`).
- Preserves third-party `systemPromptOptions.sections` alongside Oppi's lean system prompt.
