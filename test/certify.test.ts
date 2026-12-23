import assert from "node:assert/strict";
import { test } from "node:test";
import { certifyStarter } from "./certify.ts";

test("passes every mcp-connector-certifier check that applies, with no warnings", async () => {
  const { results } = await certifyStarter();
  assert.deepEqual(results.filter((r) => r.status !== "pass" && r.status !== "na"), []);
  // The only check that cannot run here is HTTPS, since this server is on your own machine.
  assert.deepEqual(results.filter((r) => r.status === "na").map((r) => r.id), ["transport.https"]);
});
