/**
 * harness: Complete Oppi coding-agent harness + auto-connecting local-llm provider
 * (RTX 5080 Basalt + Mac mini M5 Pro Splash/llama-swap behind fairqueue_proxy) +
 * benchmarked long-session upgrades (55% soft compaction, lossless session history search,
 * and hot-cache truncation auto-continue).
 *
 * Install:
 *   pi install git:github.com/RobinScarpellini/harness
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerOppiCore } from "./oppi-core.ts";
import { setupBasaltConnection } from "./provider.ts";
import { getSoftCompactRatio, registerSoftCompactUpgrades } from "./soft-compact.ts";

export default async function basaltOppi(pi: ExtensionAPI) {
	const cwd = process.cwd();

	// 1. Register auto-detected `local-llm` provider (localhost -> LAN -> llm.scarpellini.me) + `/basalt` command
	await setupBasaltConnection(pi, cwd, () => getSoftCompactRatio());

	// 2. Register Oppi's reworked bash/read/edit/write tools + lean system prompt
	registerOppiCore(pi, cwd);

	// 3. Register lossless `search_session_history` + adaptive 55% soft compaction + truncation auto-continue
	registerSoftCompactUpgrades(pi);
}
