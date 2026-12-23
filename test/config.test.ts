import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { oneAccount } from "../src/account.ts";
import { readConfig } from "../src/config.ts";
import { networkOf } from "../src/http.ts";
import { ENV, LIVE } from "./helpers.ts";

test(".env.example works as it is, on this machine", () => {
  const config = readConfig(parseEnv(readFileSync(new URL("../.env.example", import.meta.url), "utf8")));
  assert.equal(config.mcpUrl, "http://localhost:3000/mcp");
  assert.equal(config.local, true);
});
test("accepts live settings", () => assert.equal(readConfig(LIVE).mcpUrl, "https://mcp.example.org/mcp"));
test("lists every missing setting at once", () => {
  for (const name of Object.keys(ENV)) assert.throws(() => readConfig({}), new RegExp(`${name} is not set`));
});
for (const PUBLIC_URL of ["http://mcp.example.org", "https://mcp.example.org/mcp", "https://mcp.example.org/?a=1", "https://u:p@mcp.example.org", "mcp.example.org", "ftp://localhost"])
  test(`refuses PUBLIC_URL ${PUBLIC_URL}`, () => assert.throws(() => readConfig({ ...LIVE, PUBLIC_URL }), /PUBLIC_URL/));
test("refuses the example or a short password wherever others can reach the server", () => {
  for (const SIGN_IN_PASSWORD of ["local-dev-password", "short"]) {
    assert.throws(() => readConfig({ ...LIVE, SIGN_IN_PASSWORD }), /SIGN_IN_PASSWORD/);
    assert.throws(() => readConfig({ ...ENV, HOST: "0.0.0.0", SIGN_IN_PASSWORD }), /SIGN_IN_PASSWORD/);
    assert.throws(() => readConfig({ ...ENV, VERCEL: "1", SIGN_IN_PASSWORD }), /SIGN_IN_PASSWORD/);
  }
});
for (const name of ["OPERATOR_NAME", "SUPPORT_EMAIL", "SIGN_IN_EMAIL"] as const) test(`refuses the example ${name} on a live server`, () => assert.throws(() => readConfig({ ...LIVE, [name]: ENV[name] }), new RegExp(name)));
test("the other example values are fine for trying the Docker image on this machine", () => assert.equal(readConfig({ ...ENV, HOST: "0.0.0.0", SIGN_IN_PASSWORD: LIVE.SIGN_IN_PASSWORD }).local, true));
test("refuses an allowed origin that is not an origin", () => {
  for (const ALLOWED_ORIGINS of ["*", "app.example.org", "https://app.example.org/"]) assert.throws(() => readConfig({ ...LIVE, ALLOWED_ORIGINS }), /ALLOWED_ORIGINS/);
});
test("the one account needs both the right email and the right password", async () => {
  const signIn = oneAccount(readConfig(LIVE));
  assert.equal(await signIn(" Me@Example.org ", LIVE.SIGN_IN_PASSWORD), "owner");
  assert.equal(await signIn("me@example.org", "wrong"), null);
  assert.equal(await signIn("other@example.com", LIVE.SIGN_IN_PASSWORD), null);
  assert.equal(await signIn("", ""), null);
});
test("limits count IPv6 by network and IPv4 by address", () => {
  const cases = { "1.2.3.4": "1.2.3.4", "::ffff:1.2.3.4": "1.2.3.4", "2001:db8:1:2:3:4:5:6": "2001:db8:1:2", "2001:0DB8:1:2::9": "2001:db8:1:2", "2001:db8::9": "2001:db8:0:0", "::1": "0:0:0:0", "fe80::1%en0": "fe80:0:0:0", unknown: "unknown" };
  for (const [ip, network] of Object.entries(cases)) assert.equal(networkOf(ip), network, ip);
});
