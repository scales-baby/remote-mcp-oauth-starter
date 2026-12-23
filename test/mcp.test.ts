import assert from "node:assert/strict";
import { request as rawRequest } from "node:http";
import { after, before, describe, test } from "node:test";
import { sqliteStore } from "../src/store.ts";
import { LIVE, message, rpc, signedIn, start, type Running } from "./helpers.ts";

let server: Running;
let at: string;
let ana: string;
before(async () => {
  server = await start();
  at = server.origin;
  ana = (await signedIn(at, "ana@example.com")).access;
});
after(() => server.close());

describe("signed out", () => {
  test("every method gets a 401 that points to the metadata", async () => {
    for (const method of ["GET", "POST", "DELETE"]) {
      const res = await fetch(`${at}/mcp`, { method });
      assert.equal(res.status, 401);
      const header = res.headers.get("www-authenticate") ?? "";
      const pointer = header.match(/^Bearer .*resource_metadata="([^"]+)"/)?.[1];
      assert.equal(((await (await fetch(pointer!)).json()) as { resource: string }).resource, `${at}/mcp`);
      assert.doesNotMatch(header, /error=/);
    }
  });
  test("a made-up, malformed or refresh token gets a 401 with invalid_token", async () => {
    const { refresh } = await signedIn(at);
    for (const token of ["nope", `${ana.split(".")[0]}.made-up`, ana.slice(0, -1), refresh]) {
      const res = await rpc(at, token, "tools/list");
      assert.equal(res.status, 401);
      assert.match(res.headers.get("www-authenticate") ?? "", /error="invalid_token"/);
    }
  });
  test("a token in the address is ignored", async () => {
    const res = await fetch(`${at}/mcp?access_token=${ana}`, { method: "POST" });
    assert.equal(res.status, 401);
  });
});

describe("browsers", () => {
  test("Claude can call from the browser and read the sign-in header", async () => {
    const headers = { origin: "https://claude.ai", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type,mcp-protocol-version" };
    const preflight = await fetch(`${at}/mcp`, { method: "OPTIONS", headers });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-headers"), headers["access-control-request-headers"]);
    assert.match(preflight.headers.get("access-control-allow-methods") ?? "", /POST/);
    const res = await rpc(at, null, "tools/list", {}, { origin: "https://claude.ai" });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.match(res.headers.get("access-control-expose-headers") ?? "", /WWW-Authenticate/);
  });
  test("other sites are refused, even with a good token", async () => {
    for (const origin of ["https://evil.example", "https://claude.ai.evil.example", "null"]) assert.equal((await rpc(at, ana, "tools/list", {}, { origin })).status, 403);
  });
  test("sites in ALLOWED_ORIGINS are let in, and localhost only when the server is local", async () => {
    const app = await start({ env: { ...LIVE, ALLOWED_ORIGINS: "https://app.example.org" } });
    const status = async (origin: string) => (await rpc(app.origin, null, "tools/list", {}, { origin })).status;
    assert.equal(await status("https://app.example.org"), 401);
    assert.equal(await status("http://localhost:6274"), 403);
    await app.close();
    assert.equal((await rpc(at, ana, "tools/list", {}, { origin: "http://localhost:6274" })).status, 200);
  });
});

describe("protocol", () => {
  test("answers the 2025-11-25 handshake without a session", async () => {
    const res = await rpc(at, ana, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(res.headers.get("mcp-session-id"), null);
    const { result } = await message(res);
    assert.equal(result.protocolVersion, "2025-11-25");
    assert.equal(result.serverInfo.name, "Notes Starter");
  });
  test("answers the 2026-07-28 protocol, which has no handshake", async () => {
    const modern = (method: string) =>
      rpc(at, ana, method, { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } }, { "mcp-protocol-version": "2026-07-28", "mcp-method": method });
    assert.ok((await message(await modern("server/discover"))).result.capabilities.tools);
    assert.equal((await message(await modern("tools/list"))).result.tools.length > 0, true);
  });
  test("refuses a body over the limit, and the connection still works after it", async () => {
    for (const size of [300_000, 3_000_000]) {
      assert.equal((await rpc(at, ana, "tools/call", { name: "any", arguments: { text: "x".repeat(size) } })).status, 413);
      assert.equal((await rpc(at, ana, "tools/list")).status, 200);
    }
  });
});

describe("the rest of the server", () => {
  test("pages are public, have no template text and set safe headers", async () => {
    for (const path of ["/docs", "/privacy", "/support"]) {
      const res = await fetch(at + path);
      const text = await res.text();
      assert.equal(res.status, 200);
      assert.match(text, /support@example\.com/);
      assert.doesNotMatch(text, /undefined|\[object|lorem|TODO/i);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    }
  });
  test("unknown paths get a 404 and wrong methods a 405", async () => {
    for (const path of ["/nope", "/constructor", "/__proto__", "//evil.example"]) assert.equal((await fetch(at + path)).status, 404, path);
    const res = await fetch(`${at}/oauth/token`);
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "POST");
    assert.equal((await fetch(`${at}/docs`, { method: "HEAD" })).status, 200);
  });
  test("a broken store gives a plain 500 with no details", async (t) => {
    const log = t.mock.method(console, "error", () => {});
    const app = await start({ store: { ...sqliteStore(":memory:"), get: async () => Promise.reject(new Error("secret host name")) } });
    const res = await rpc(app.origin, "some-token", "tools/list");
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /secret/);
    assert.equal(log.mock.callCount(), 1);
    await app.close();
  });
  test("a request that cannot be read gets a 400", async (t) => {
    t.mock.method(console, "error", () => {});
    const status = await new Promise((resolve, reject) => rawRequest(`${at}/docs`, { method: "TRACE" }, (res) => resolve(res.resume().statusCode)).on("error", reject).end());
    assert.equal(status, 400);
  });
  test("survives a client that hangs up in the middle of a request", async () => {
    await new Promise<void>((resolve) => {
      const req = rawRequest(`${at}/oauth/register`, { method: "POST", headers: { "content-type": "application/json", "content-length": "5000" } });
      req.on("error", () => resolve());
      req.write("{", () => setTimeout(() => req.destroy(new Error("gone")), 50));
    });
    assert.equal((await fetch(`${at}/health`)).status, 200);
  });
});
