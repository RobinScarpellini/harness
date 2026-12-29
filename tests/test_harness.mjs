import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseExplicitUrl, resolveProjectSlug, sanitizeProjectSlug } from "../extension/provider.ts";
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
