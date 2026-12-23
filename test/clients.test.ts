// Which apps can sign in. Every address in src/clients.ts works from start to finish, and
// anything that only looks like one gets a 400 and sends nobody anywhere.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { CLIENT_REDIRECTS } from "../src/clients.ts";
import { readConfig } from "../src/config.ts";
import { authorizeParams, form, LIVE, pkce, register, rpc, start, type Running } from "./helpers.ts";

let server: Running;
let at: string;
// Live settings, since a local server must not be the only one that is strict.
before(async () => ((server = await start({ env: LIVE, signIn: async () => "ana" })), (at = server.origin)));
after(() => server.close());

const link = (id: string, redirect_uri: string, challenge = pkce().challenge) => `${at}/oauth/authorize?${new URLSearchParams(authorizeParams(id, challenge, { redirect_uri }))}`;
async function refused(id: string, uri: string) {
  const res = await fetch(link(id, uri), { redirect: "manual" });
  assert.equal(res.status, 400, `sign-in accepted ${uri}`);
  assert.equal(res.headers.get("location"), null, uri);
}
async function signsIn(id: string, uri: string) {
  const { verifier, challenge } = pkce();
  // The live server's own address is not reachable in a test, so send its form without an Origin.
  assert.equal((await fetch(link(id, uri, challenge))).status, 200, uri);
  const res = await form(`${at}/oauth/authorize`, { ...authorizeParams(id, challenge, { redirect_uri: uri }), email: "ana", password: "any", decision: "allow" });
  const back = new URL(res.headers.get("location")!);
  const code = back.searchParams.get("code")!;
  assert.equal(back.searchParams.get("iss"), LIVE.PUBLIC_URL);
  for (const added of ["code", "state", "iss"]) back.searchParams.delete(added);
  assert.equal(back.href, uri);
  const token = await form(`${at}/oauth/token`, { grant_type: "authorization_code", client_id: id, code, code_verifier: verifier, redirect_uri: uri });
  assert.equal(token.status, 200, uri);
  const { access_token } = (await token.json()) as { access_token: string };
  assert.equal((await rpc(at, access_token, "tools/list")).status, 200, uri);
}

// Addresses that a loose check, such as a prefix, a host or a wildcard match, would let through.
function nearMatches(uri: string): string[] {
  const [, scheme, host, rest] = uri.match(/^([\w.]+:\/\/)([^/?]+)(.*)$/) as unknown as [string, string, string, string];
  const evil = "evil.example";
  return [
    `${uri}/`,
    `${uri}x`,
    `${uri}/../${evil}`,
    `${uri}#x`,
    `${uri}${uri.includes("?") ? "&" : "?"}next=https://${evil}`,
    `${uri} `,
    ` ${uri}`,
    `${uri}\n`,
    `${uri}*`,
    `${scheme}*${rest}`,
    `${scheme}${host}`,
    `${scheme}${host}/*`,
    `${scheme}${host}/${evil}${rest}`,
    `${scheme}${host}/x/..${rest || "/"}`,
    `${scheme}${host}\\${rest}`,
    `${scheme}${host}.${evil}${rest}`,
    `${scheme}${evil}${rest}`,
    `${scheme}sub.${host}${rest}`,
    `${scheme}${host}@${evil}${rest}`,
    `${scheme}user@${host}${rest}`,
    `${scheme}${host.toUpperCase()}${rest}`,
    `${scheme.toUpperCase()}${host}${rest}`,
    `https://${evil}/?u=${uri}`,
    `//${host}${rest}`,
    ...(scheme === "https://" ? [`http://${host}${rest}`, `https://${host}:444${rest}`, `https://${host}:443${rest}`] : []),
    ...(scheme === "http://" ? [`https://${host}${rest}`, `http://10.0.0.1${rest}`, `http://0.0.0.0${rest}`, `http://127.1${rest}`] : []),
    ...(rest.includes("?") ? [`${scheme}${host}${rest.split("?")[0]}`, uri.replace("Extension", "extension"), uri.replace("=", "%3D")] : []),
  ].filter((near) => near !== uri);
}

for (const [app, uris] of Object.entries(CLIENT_REDIRECTS) as [string, readonly string[]][])
  describe(app, () => {
    test("registers all of its addresses at once, and signs in with each", async () => {
      const { status, body } = await register(at, uris);
      assert.equal(status, 201);
      assert.deepEqual(body.redirect_uris, uris);
      for (const uri of uris) await signsIn(body.client_id, uri);
    });
    for (const uri of uris)
      test(`refuses everything that only looks like ${uri}`, async () => {
        const { body } = await register(at, [uri]);
        for (const near of nearMatches(uri)) {
          const attempt = await register(at, [uri, near]);
          assert.equal(attempt.status, 400, `registered ${JSON.stringify(near)}`);
          assert.equal(attempt.body.error, "invalid_redirect_uri");
          assert.match(attempt.body.error_description, /redirect_uris\[1\]/);
          await refused(body.client_id, near);
        }
      });
  });

describe("the list", () => {
  test("is https, http on this machine, or one of two known app links, with no wildcard", () => {
    for (const uri of Object.values(CLIENT_REDIRECTS).flat()) {
      assert.doesNotMatch(uri, /[*#\s\\]/);
      assert.match(uri, /^(https:\/\/[a-z.]+\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/|cursor:\/\/anysphere\.cursor-mcp\/|raycast:\/\/mcp-oauth-callback$)/);
    }
  });
  test("an app cannot use an address that another app registered", async () => {
    const { body } = await register(at, [...CLIENT_REDIRECTS.claude]);
    for (const uri of [...CLIENT_REDIRECTS.chatgpt, "cursor://anysphere.cursor-mcp/oauth/callback", "raycast://mcp-oauth-callback"]) await refused(body.client_id, uri);
  });
  test("the port only varies on this machine", async () => {
    const { body } = await register(at, [...CLIENT_REDIRECTS.claude]);
    for (const uri of ["http://localhost:43118/callback", "http://127.0.0.1:9/callback"]) await signsIn(body.client_id, uri);
    for (const uri of ["http://localhost:043118/callback", "http://localhost:99999/callback", "http://localhost:/callback", "http://localhost:43118/other", "http://localhost:43118@evil.example/callback", "http://localhost.evil.example:43118/callback", "http://[::1]:43118/callback"]) await refused(body.client_id, uri);
  });
  test("the sign-in screen says when an app link opens an app on this computer", async () => {
    const { body } = await register(at, [...CLIENT_REDIRECTS.cursor]);
    const page = await (await fetch(link(body.client_id, "cursor://anysphere.cursor-mcp/oauth/callback"))).text();
    assert.match(page, /an app on <strong>this computer<\/strong> \(cursor:\/\/\)/);
  });
  test("an app that registered before its address came off the list can no longer sign in", async () => {
    await server.store.set("client:old", JSON.stringify({ id: "old", name: "Old", redirects: ["https://old.example/cb"] }), 60);
    await refused("old", "https://old.example/cb");
  });
});

describe("ALLOWED_REDIRECT_URIS", () => {
  test("adds exact addresses, and nothing near them", async () => {
    const perConnection = "https://chatgpt.com/connector/oauth/abc123";
    const inspector = "http://localhost:6274/oauth/callback";
    const app = await start({ env: { ...LIVE, ALLOWED_REDIRECT_URIS: ` ${perConnection}, ${inspector},` } });
    assert.equal((await register(app.origin, [perConnection, inspector])).status, 201);
    for (const uri of ["https://chatgpt.com/connector/oauth/abc124", "https://chatgpt.com/connector/oauth/", "http://localhost:6274/oauth/other"]) assert.equal((await register(app.origin, [uri])).status, 400, uri);
    await app.close();
    assert.equal((await register(at, [perConnection])).status, 400);
  });
  test("takes addresses with no path, with and without the last slash", async () => {
    const app = await start({ env: { ...LIVE, ALLOWED_REDIRECT_URIS: "https://vscode.dev/redirect,http://127.0.0.1,http://127.0.0.1/" } });
    assert.equal((await register(app.origin, ["https://vscode.dev/redirect", "http://127.0.0.1:33418", "http://127.0.0.1:33418/"])).status, 201);
    for (const uri of ["http://127.0.0.1:33418@evil.example", "http://127.0.0.1.evil.example", "http://127.0.0.1:33418/other"]) assert.equal((await register(app.origin, [uri])).status, 400, uri);
    await app.close();
  });
  for (const uri of ["*", "https://*.example.org/cb", "https://app.example.org/*", "https://app.example.org//../cb", "https://App.example.org/cb", "https://app.example.org/a/../cb", "https://app.example.org/cb#x", "https://u:p@app.example.org/cb", "http://app.example.org/cb", "javascript:alert(1)", "data:text/html,x", "myapp://cb", "app.example.org/cb"])
    test(`the server does not start with ${uri}`, () => assert.throws(() => readConfig({ ...LIVE, ALLOWED_REDIRECT_URIS: uri }), /ALLOWED_REDIRECT_URIS/));
});
