# Changelog

## [0.1.0] - 2026-12-29

- Initial unified `harness` repository merging the Oppi-based Pi extension and the `local-llm` skill (`skills/local-llm/SKILL.md`).
- Decoupled harness naming from any single inference server; works with any Pi provider while auto-registering `local-llm` (`Muse-Glimmer-1.5-30B`).
- Preserves third-party `systemPromptOptions.sections` alongside Oppi's lean system prompt.
