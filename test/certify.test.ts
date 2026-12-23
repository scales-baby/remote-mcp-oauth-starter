import assert from "node:assert/strict";
import { before, test } from "node:test";
import { certifyStarter } from "./certify.ts";

let run: Awaited<ReturnType<typeof certifyStarter>>;
before(async () => void (run = await certifyStarter()));

test("passes all 57 mcp-connector-certifier checks over https, with no warnings", () => {
  assert.deepEqual(run.report.results.filter((r) => r.status !== "pass"), []);
  assert.equal(run.report.results.length, 57);
  assert.equal(run.report.verdict, "ready");
});
test("passes all 5 signed-out OAuth discovery checks from the MCP leaderboard", () => {
  const pass = "pass";
  assert.deepEqual(run.discovery.checks, { challenge: pass, resourceMetadata: pass, issuerMetadata: pass, pkce: pass, publicRegistrationAdvertised: true });
  assert.equal(run.discovery.score, 5);
});
test("passes all 8 --directory-check checks over https, with no failures or warnings", () => {
  const { checks, ...totals } = run.directory.directoryCheck;
  assert.deepEqual(checks.filter((c) => c.status !== "pass"), []);
  assert.deepEqual(totals, { ready: true, passed: 8, failed: 0, warnings: 0, blocked: 0, notApplicable: 0 });
});
