import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sqliteStore } from "../src/store.ts";
import { approve, authorizeParams, CLAUDE, form, LIVE, pkce, register, rpc, signedIn, start, type Running } from "./helpers.ts";

let server: Running;
let at: string;
before(async () => ((server = await start()), (at = server.origin)));
after(() => server.close());

const json = async (res: Response) => (await res.json()) as Record<string, any>;
const works = async (token: string) => (await rpc(at, token, "tools/list")).status === 200;
const authorize = (params: Record<string, string> | [string, string][]) => fetch(`${at}/oauth/authorize?${new URLSearchParams(params)}`, { redirect: "manual" });
const newClient = async (redirects?: unknown) => (await register(at, redirects)).body.client_id as string;
// A fresh code that nobody has used yet.
async function newCode() {
  const clientId = await newClient();
  const { verifier, challenge } = pkce();
  const back = await approve(`${at}/oauth/authorize?${new URLSearchParams(authorizeParams(clientId, challenge))}`);
  return { clientId, verifier, code: back.searchParams.get("code")!, back };
}
const exchange = (body: Record<string, string>) => form(`${at}/oauth/token`, { grant_type: "authorization_code", redirect_uri: CLAUDE, ...body });
const refreshWith = (clientId: string, refresh: string) => form(`${at}/oauth/token`, { grant_type: "refresh_token", client_id: clientId, refresh_token: refresh });

describe("discovery", () => {
  test("protected resource metadata names the exact MCP address, at both well-known paths", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const res = await fetch(at + path);
      const doc = await json(res);
      assert.equal(res.headers.get("access-control-allow-origin"), "*");
      assert.equal(doc.resource, `${at}/mcp`);
      assert.deepEqual(doc.authorization_servers, [at]);
      assert.deepEqual(doc.bearer_methods_supported, ["header"]);
    }
  });
  test("both metadata documents link to the privacy policy and docs, and the pages open", async () => {
    const resource = await json(await fetch(`${at}/.well-known/oauth-protected-resource/mcp`));
    const server = await json(await fetch(`${at}/.well-known/oauth-authorization-server`));
    assert.equal(resource.resource_policy_uri, `${at}/privacy`);
    assert.equal(resource.resource_documentation, `${at}/docs`);
    assert.equal(server.op_policy_uri, `${at}/privacy`);
    assert.equal(server.service_documentation, `${at}/docs`);
    for (const link of [resource.resource_policy_uri, resource.resource_documentation]) assert.equal((await fetch(link)).status, 200, link);
  });
  test("authorization server metadata offers S256 only, and public clients", async () => {
    const doc = await json(await fetch(`${at}/.well-known/oauth-authorization-server`));
    assert.equal(doc.issuer, at);
    assert.deepEqual(doc.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(doc.token_endpoint_auth_methods_supported, ["none"]);
    assert.deepEqual(doc.grant_types_supported, ["authorization_code", "refresh_token"]);
    for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"]) assert.ok(doc[key].startsWith(`${at}/oauth/`), key);
  });
  test("a Host header cannot change the addresses in the metadata", async () => {
    const app = await start({ env: LIVE });
    const res = await fetch(`${app.origin}/.well-known/oauth-protected-resource`, { headers: { "x-forwarded-host": "evil.example" } });
    assert.equal((await json(res)).resource, "https://mcp.example.org/mcp");
    assert.match(res.headers.get("strict-transport-security") ?? "", /max-age/);
    await app.close();
  });
});

describe("registration", () => {
  test("registers a public client", async () => {
    const { status, body } = await register(at);
    assert.equal(status, 201);
    assert.deepEqual(body.redirect_uris, [CLAUDE]);
    assert.equal(body.token_endpoint_auth_method, "none");
    assert.equal(body.client_secret, undefined);
  });
  for (const uri of ["javascript:alert(1)", "data:text/html,hi", "http://evil.example/cb", "http://localhost.evil.example/cb", "https://user:pw@evil.example/cb", "https://a.example/cb#x", "//a.example", "myapp://cb", "https://a.example/cb", "", 7])
    test(`refuses the redirect address ${JSON.stringify(uri)}`, async () => {
      const { status, body } = await register(at, [CLAUDE, uri]);
      assert.equal(status, 400);
      assert.equal(body.error, "invalid_redirect_uri");
    });
  test("refuses an empty, missing or oversized list", async () => {
    for (const list of [[], undefined, "https://a.example/cb", Array(11).fill(CLAUDE), Array(3).fill(`${CLAUDE}?${"x".repeat(1_500)}`)]) assert.equal((await register(at, list === undefined ? null : list)).status, 400);
  });
  test("refuses broken JSON, JSON null, the wrong type and a huge body", async () => {
    const send = (body: string, type = "application/json") => fetch(`${at}/oauth/register`, { method: "POST", headers: { "content-type": type }, body });
    assert.equal((await json(await send("{"))).error, "invalid_client_metadata");
    assert.equal((await send("null")).status, 400);
    assert.equal((await send("{}", "text/plain")).status, 400);
    assert.equal((await send(JSON.stringify({ redirect_uris: [CLAUDE], client_name: "x".repeat(40_000) }))).status, 413);
  });
  test("limits registrations per address", async () => {
    const store = sqliteStore(":memory:");
    const app = await start({ store: { ...store, count: async () => 1_001 } });
    assert.equal((await register(app.origin)).status, 429);
    await app.close();
  });
});

describe("sign-in screen", () => {
  test("names the app and where it goes, and cannot be framed", async () => {
    const res = await authorize(authorizeParams(await newClient(), pkce().challenge));
    const page = await res.text();
    assert.equal(res.status, 200);
    assert.match(page, /Claude wants to use Notes Starter/);
    assert.match(page, /<strong>claude\.ai<\/strong>/);
    const policy = res.headers.get("content-security-policy") ?? "";
    assert.match(policy, /frame-ancestors 'none'/);
    // Browsers apply form-action to the redirect too, so it would break the return to Claude.
    assert.doesNotMatch(policy, /form-action/);
    // no-referrer would make the browser send "Origin: null", which the form check refuses.
    assert.equal(res.headers.get("referrer-policy"), "same-origin");
    assert.equal(res.headers.get("cache-control"), "no-store");
  });
  test("warns when the app is on this computer", async () => {
    const id = await newClient(["http://localhost/callback"]);
    const page = await (await authorize(authorizeParams(id, pkce().challenge, { redirect_uri: "http://localhost:5123/callback" }))).text();
    assert.match(page, /an app on <strong>this computer<\/strong>/);
  });
  test("escapes everything an app or link can put on the page", async () => {
    const { body } = await register(at, [CLAUDE], { client_name: `<script>alert("x")</script>` });
    const page = await (await authorize(authorizeParams(body.client_id, pkce().challenge, { state: `"><img src=x onerror=alert(1)>` }))).text();
    assert.doesNotMatch(page, /<script|<img/);
    assert.match(page, /&lt;script&gt;/);
  });
  test("drops control and direction-changing characters from app names", async () => {
    const { body } = await register(at, [CLAUDE], { client_name: "Cla‮ude\u0000\n x" });
    assert.equal(body.client_name, "Cla ude x");
  });
  test("shows an error here, and never redirects, for an unknown client or address", async () => {
    const id = await newClient();
    const { challenge } = pkce();
    for (const params of [
      authorizeParams("nobody", challenge),
      authorizeParams(id, challenge, { redirect_uri: "https://evil.example/cb" }),
      authorizeParams(id, challenge, { redirect_uri: `${CLAUDE}/../evil` }),
      authorizeParams(id, challenge, { redirect_uri: `${CLAUDE}?x=1` }),
      authorizeParams(id, challenge, { redirect_uri: "javascript:alert(1)" }),
    ]) {
      const res = await authorize(params);
      assert.equal(res.status, 400);
      assert.equal(res.headers.get("location"), null);
    }
    const twice = await authorize([...Object.entries(authorizeParams(id, challenge)), ["redirect_uri", "https://evil.example/cb"]]);
    assert.equal(twice.status, 400);
    assert.equal(twice.headers.get("location"), null);
  });
  test("a bad link never forwards anyone, even to an address the app registered", async () => {
    const id = await newClient();
    for (const [more, says] of [
      [{ code_challenge: "" }, /PKCE/],
      [{ code_challenge_method: "plain" }, /PKCE/],
      [{ code_challenge_method: "" }, /PKCE/],
      [{ code_challenge: "short" }, /PKCE/],
      [{ response_type: "token" }, /response_type/],
      [{ resource: "https://other.example/mcp" }, /resource/],
    ] as const) {
      const res = await authorize(authorizeParams(id, pkce().challenge, more));
      assert.equal(res.status, 400);
      assert.equal(res.headers.get("location"), null);
      assert.match(await res.text(), says);
    }
  });
  test("matches loopback addresses on any port, but not on another path or host", async () => {
    const id = await newClient(["http://localhost/callback", "http://127.0.0.1/callback"]);
    const status = async (redirect_uri: string) => (await authorize(authorizeParams(id, pkce().challenge, { redirect_uri }))).status;
    for (const ok of ["http://localhost:43118/callback", "http://127.0.0.1:9/callback", "http://localhost/callback"]) assert.equal(await status(ok), 200, ok);
    for (const bad of ["http://localhost:43118/other", "http://[::1]:43118/callback", "https://localhost:43118/callback"]) assert.equal(await status(bad), 400, bad);
    const hosted = await newClient();
    assert.equal((await authorize(authorizeParams(hosted, pkce().challenge, { redirect_uri: "https://claude.ai:444/api/mcp/auth_callback" }))).status, 400);
  });
  test("a wrong password gets no code, and Cancel tells the app", async () => {
    const params = authorizeParams(await newClient(), pkce().challenge);
    const wrong = await form(`${at}/oauth/authorize`, { ...params, email: "ana@example.com", password: "wrong", decision: "allow" });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.headers.get("location"), null);
    assert.match(await wrong.text(), /do not match/);
    const no = await form(`${at}/oauth/authorize`, { ...params, decision: "deny" });
    const to = new URL(no.headers.get("location")!);
    assert.equal(to.origin + to.pathname, CLAUDE);
    assert.deepEqual([to.searchParams.get("error"), to.searchParams.get("state"), to.searchParams.get("iss")], ["access_denied", "s1", at]);
  });
  test("refuses a form sent from another site", async () => {
    const params = authorizeParams(await newClient(), pkce().challenge);
    const body = { ...params, email: "ana@example.com", password: "right", decision: "allow" };
    for (const origin of ["https://evil.example", "null"]) assert.equal((await form(`${at}/oauth/authorize`, body, { origin })).status, 403);
  });
  test("checks the form's parameters again, since anyone can edit them", async () => {
    const params = authorizeParams(await newClient(), pkce().challenge, { redirect_uri: "https://evil.example/cb" });
    const res = await form(`${at}/oauth/authorize`, { ...params, email: "ana@example.com", password: "right", decision: "allow" });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("location"), null);
  });
  test("limits attempts per address, and only trusts the address header it was told to", async () => {
    const app = await start({ env: { CLIENT_IP_HEADER: "x-real-ip" } });
    const { body } = await register(app.origin);
    const attempt = (ip: string, password = "wrong") => form(`${app.origin}/oauth/authorize`, { ...authorizeParams(body.client_id, pkce().challenge), email: "ana@example.com", password, decision: "allow" }, { "x-real-ip": ip, "x-forwarded-for": String(Math.random()) });
    for (let i = 0; i < 20; i++) assert.equal((await attempt("1.1.1.1")).status, 400);
    assert.equal((await attempt("1.1.1.1", "right")).status, 429);
    assert.equal((await attempt("2.2.2.2", "right")).status, 303);
    // New addresses in one IPv6 network share a limit. The network next to it does not.
    for (let i = 0; i < 20; i++) assert.equal((await attempt(`2001:db8:0:1::${i}`)).status, 400);
    assert.equal((await attempt("2001:db8:0:1:ffff::1", "right")).status, 429);
    assert.equal((await attempt("2001:db8:0:2::1", "right")).status, 303);
    await app.close();
  });
});

describe("tokens", () => {
  test("a code becomes a bearer token that works", async () => {
    const { clientId, verifier, code, back } = await newCode();
    assert.equal(back.searchParams.get("state"), "s1");
    assert.equal(back.searchParams.get("iss"), at);
    const res = await exchange({ client_id: clientId, code, code_verifier: verifier, resource: `${at}/mcp` });
    const body = await json(res);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(body.token_type, "Bearer");
    assert.equal(body.expires_in, 3600);
    assert.ok(await works(body.access_token));
  });
  test("a wrong verifier spends the code, so the right one cannot be tried next", async () => {
    const { clientId, verifier, code } = await newCode();
    for (const v of [pkce().verifier, verifier]) assert.equal((await json(await exchange({ client_id: clientId, code, code_verifier: v }))).error, "invalid_grant");
  });
  test("a missing verifier, wrong redirect or another client gets nothing", async () => {
    const other = await newClient();
    for (const change of [{ code_verifier: "" }, { redirect_uri: "https://claude.ai/other" }, { client_id: other }] as Record<string, string>[]) {
      const { clientId, verifier, code } = await newCode();
      const res = await exchange({ client_id: clientId, code, code_verifier: verifier, ...change });
      assert.equal(res.status, 400);
      assert.equal((await json(res)).error, "invalid_grant");
    }
  });
  test("using a code twice ends the connection it made", async () => {
    const s = await signedIn(at);
    assert.ok(await works(s.access));
    assert.equal((await exchange({ client_id: s.clientId, code: s.code, code_verifier: s.verifier })).status, 400);
    assert.equal(await works(s.access), false);
  });
  test("only one of many exchanges at once gets a token", async () => {
    const { clientId, verifier, code } = await newCode();
    const all = await Promise.all(Array.from({ length: 8 }, () => exchange({ client_id: clientId, code, code_verifier: verifier })));
    assert.equal(all.filter((r) => r.status === 200).length, 1);
  });
  test("refreshing gives new tokens, and an old refresh token ends the connection", async () => {
    const s = await signedIn(at);
    const next = await json(await refreshWith(s.clientId, s.refresh));
    assert.notEqual(next.refresh_token, s.refresh);
    assert.ok(await works(next.access_token));
    const replay = await refreshWith(s.clientId, s.refresh);
    assert.equal(replay.status, 400);
    assert.equal((await json(replay)).error, "invalid_grant");
    assert.equal(await works(next.access_token), false);
    assert.equal((await refreshWith(s.clientId, next.refresh_token)).status, 400);
  });
  test("a refresh token only works for the client it was given to", async () => {
    const s = await signedIn(at);
    assert.equal((await refreshWith(await newClient(), s.refresh)).status, 400);
  });
  test("revoking either token ends the connection, but only for its own client", async () => {
    for (const kind of ["access", "refresh"] as const) {
      const s = await signedIn(at);
      const revoke = (client_id: string, token: string) => form(`${at}/oauth/revoke`, { client_id, token });
      assert.equal((await revoke(await newClient(), s[kind])).status, 200);
      assert.equal((await revoke(s.clientId, `${s.access.split(".")[0]}.made-up`)).status, 200);
      assert.ok(await works(s.access));
      assert.equal((await revoke(s.clientId, s[kind])).status, 200);
      assert.equal(await works(s.access), false);
      assert.equal((await refreshWith(s.clientId, s.refresh)).status, 400);
    }
  });
  test("uses the standard error codes", async () => {
    const id = await newClient();
    const error = async (body: Record<string, string> | [string, string][]) => {
      const res = await form(`${at}/oauth/token`, new URLSearchParams(body));
      return [res.status, (await json(res)).error];
    };
    assert.deepEqual(await error({ grant_type: "refresh_token", client_id: "nobody", refresh_token: "x" }), [401, "invalid_client"]);
    assert.deepEqual(await error({ grant_type: "refresh_token", client_id: id, refresh_token: "x" }), [400, "invalid_grant"]);
    assert.deepEqual(await error({ grant_type: "password", client_id: id }), [400, "unsupported_grant_type"]);
    assert.deepEqual(await error({ grant_type: "refresh_token", client_id: id, resource: "https://other.example" }), [400, "invalid_target"]);
    assert.deepEqual(await error([["client_id", id], ["client_id", id]]), [400, "invalid_request"]);
  });
  test("a replay in the middle of an exchange still ends the connection", async () => {
    const store = sqliteStore(":memory:");
    let replay = async () => {};
    const app = await start({
      store: {
        ...store,
        // Runs the replay right after the first request has taken the code.
        take: async (key) => {
          const value = await store.take(key);
          const now = replay;
          replay = async () => {};
          if (value !== null) await now();
          return value;
        },
      },
    });
    const { body } = await register(app.origin);
    const { verifier, challenge } = pkce();
    const code = (await approve(`${app.origin}/oauth/authorize?${new URLSearchParams(authorizeParams(body.client_id, challenge))}`)).searchParams.get("code")!;
    const send = () => form(`${app.origin}/oauth/token`, { grant_type: "authorization_code", client_id: body.client_id, code, code_verifier: verifier });
    replay = async () => assert.equal((await send()).status, 400);
    assert.equal((await send()).status, 400);
    await app.close();
  });
  test("a token for another address of this server is refused", async () => {
    const store = sqliteStore(":memory:");
    const [one, two] = [await start({ store }), await start({ store })];
    const { access } = await signedIn(one.origin);
    assert.equal((await rpc(one.origin, access, "tools/list")).status, 200);
    assert.equal((await rpc(two.origin, access, "tools/list")).status, 401);
    await one.close();
    await two.close();
  });
  test("stores no working secret or plain address, and keeps each thing as long as the docs say", async () => {
    const kept: Record<string, number> = {};
    const seen: string[] = [];
    const store = sqliteStore(":memory:");
    const note = (key: string, seconds: number) => (seen.push(key), (kept[key.split(":")[0]!] = seconds));
    const app = await start({
      store: {
        ...store,
        set: (key, value, seconds) => (note(key, seconds), seen.push(value), store.set(key, value, seconds)),
        extend: (key, seconds) => (note(key, seconds), store.extend(key, seconds)),
        count: (key, seconds) => (note(key, seconds), store.count(key, seconds)),
      },
    });
    const day = 86_400;
    const lasting = { access: 3_600, refresh: 30 * day, grant: 30 * day, client: 31 * day };
    await register(app.origin);
    assert.equal(kept.client, day);
    const s = await signedIn(app.origin);
    assert.deepEqual({ ...kept }, { ...lasting, code: 120, limit: 900 });
    for (const key of Object.keys(kept)) delete kept[key];
    assert.equal((await form(`${app.origin}/oauth/token`, { grant_type: "refresh_token", client_id: s.clientId, refresh_token: s.refresh })).status, 200);
    assert.deepEqual({ ...kept }, lasting);
    for (const secret of [s.code, s.access, s.refresh, "127.0.0.1", "0:0:0:0"]) assert.ok(!seen.some((text) => text.includes(secret)), secret);
    await app.close();
  });
});
