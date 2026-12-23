// The OAuth 2.1 side: discovery, client registration, sign-in with PKCE, and
// tokens. Tokens are random strings. The store keeps only their hashes.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { SignIn } from "./account.ts";
import type { Config } from "./config.ts";
import { json, oauthError, readBody, repeated } from "./http.ts";
import { messagePage, signInPage } from "./pages.ts";
import type { Store } from "./store.ts";

const MINUTE = 60;
const DAY = 86_400;
const CODE_SECONDS = 2 * MINUTE;
const ACCESS_SECONDS = 60 * MINUTE;
// A connection that is not used for this long has to sign in again.
const REFRESH_SECONDS = 30 * DAY;
// Claude registers a new client for each connection, so the ones nobody signs in with go quickly.
const UNUSED_CLIENT_SECONDS = DAY;
const CLIENT_SECONDS = REFRESH_SECONDS + DAY;
// Many people share Claude's own addresses, so keep the registration limit high.
const REGISTRATIONS_PER_HOUR = 1_000;
const MAX_REDIRECTS = 10;
const SIGN_INS_PER_15_MINUTES = 20;

export const SCOPE = "mcp";

interface Client {
  id: string;
  name: string;
  redirects: string[];
}
interface Code {
  client: string;
  redirect: string;
  challenge: string;
}
// One person's approval of one client. Every token hangs off it, so deleting it ends them all.
interface Grant {
  client: string;
  user: string;
  resource: string;
}

const hash = (text: string) => createHash("sha256").update(text).digest("base64url");
// Codes and tokens start with the id of their grant. A used one can then still name the grant to end.
const secretFor = (grant: string) => `${grant}.${randomBytes(32).toString("base64url")}`;
const grantOf = (secret: string) => secret.split(".")[0]!;
const parse = <T>(text: string | null) => (text === null ? null : (JSON.parse(text) as T));

// Apps on a person's machine may get a new port each time, so there, and only there, the port is left out.
const withoutLocalPort = (uri: string) => uri.replace(/^(http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])):[1-9]\d{0,4}(?=[/?]|$)/, "$1");
// The same text, character by character.
const sameRedirect = (known: string, asked: string) => URL.canParse(asked) && withoutLocalPort(known) === withoutLocalPort(asked);

export function createOAuth(config: Config, store: Store, signIn: SignIn) {
  const { origin, mcpUrl } = config;
  const listed = (uri: unknown): uri is string => typeof uri === "string" && config.redirects.some((known) => sameRedirect(known, uri));
  const client = async (id: string | null) => (id ? parse<Client>(await store.get(`client:${id}`)) : null);

  // ----- discovery -----

  // RFC 9728. `resource` has to be the exact address people type into Claude.
  const protectedResource = () =>
    json({
      resource: mcpUrl,
      authorization_servers: [origin],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: config.appName,
      resource_documentation: `${origin}/docs`,
      resource_policy_uri: `${origin}/privacy`,
    });

  // RFC 8414.
  const authorizationServer = () =>
    json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [SCOPE],
      service_documentation: `${origin}/docs`,
      op_policy_uri: `${origin}/privacy`,
    });

  // ----- registration, RFC 7591 -----

  async function register(request: Request, ip: string): Promise<Response> {
    if ((await store.count(`limit:register:${hash(ip)}`, 60 * MINUTE)) > REGISTRATIONS_PER_HOUR) return oauthError("temporarily_unavailable", "Too many registrations. Try again in an hour.", 429);
    const body = await readBody(request, "application/json");
    if (body instanceof Response) return body;
    let asked: { redirect_uris?: unknown; client_name?: unknown } | null;
    try {
      asked = JSON.parse(body);
    } catch {
      return oauthError("invalid_client_metadata", "The body is not valid JSON");
    }
    const uris = asked?.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > MAX_REDIRECTS) return oauthError("invalid_redirect_uri", `redirect_uris must list 1 to ${MAX_REDIRECTS} addresses`);
    // One bad address refuses them all, so an app never ends up with fewer than it asked for.
    if (!uris.every(listed)) return oauthError("invalid_redirect_uri", `redirect_uris[${uris.findIndex((uri) => !listed(uri))}] is not an address this server allows. Its owner can add it to ALLOWED_REDIRECT_URIS.`);
    // The name is shown on the sign-in screen, so drop characters that could disguise it.
    const name = typeof asked?.client_name === "string" ? asked.client_name.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 80) : "";
    const made: Client = { id: randomUUID(), name: name || "An app", redirects: uris };
    await store.set(`client:${made.id}`, JSON.stringify(made), UNUSED_CLIENT_SECONDS);
    return json(
      {
        client_id: made.id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: made.name,
        redirect_uris: uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: SCOPE,
      },
      201,
    );
  }

  // ----- sign-in -----

  // GET shows the sign-in screen. POST is that screen's form, which carries the same parameters.
  async function authorize(request: Request, ip: string): Promise<Response> {
    let params = new URL(request.url).searchParams;
    const submitted = request.method === "POST";
    if (submitted) {
      const from = request.headers.get("origin");
      if (from !== null && from !== origin) return messagePage(config, "This form was sent from another site", "Go back to the app you came from and connect again.", 403);
      const body = await readBody(request, "application/x-www-form-urlencoded");
      if (body instanceof Response) return body;
      params = new URLSearchParams(body);
    }

    // Show problems here, and only redirect after a person clicks a button. Anyone can register an
    // app, so redirecting on a bad link would let your domain forward people to any site.
    const invalid = (why: string) => messagePage(config, "This link is not valid", why, 400);
    const twice = repeated(params);
    if (twice) return invalid(`It has more than one "${twice}".`);
    const app = await client(params.get("client_id"));
    if (!app) return messagePage(config, "This app is not registered", "The link may be old. Remove the connection in your app and add it again.", 400);
    const asked = params.get("redirect_uri") ?? "";
    if (!app.redirects.some((known) => sameRedirect(known, asked))) return invalid("It would send you to an address the app did not register.");
    // Checked again here, so taking an address off the list also stops the apps that registered it before.
    if (!listed(asked)) return invalid("It would send you to an address this server does not allow.");
    const redirect = new URL(asked);

    const challenge = params.get("code_challenge") ?? "";
    if (params.get("response_type") !== "code") return invalid("response_type must be code.");
    if (params.get("code_challenge_method") !== "S256" || !/^[\w-]{43}$/.test(challenge)) return invalid("PKCE with S256 is required.");
    if ((params.get("resource") ?? mcpUrl) !== mcpUrl) return invalid(`resource must be ${mcpUrl}.`);

    const back = (answer: Record<string, string>) => {
      const to = new URL(redirect);
      const state = params.get("state");
      for (const [key, value] of Object.entries({ ...answer, ...(state === null ? {} : { state }), iss: origin })) to.searchParams.set(key, value);
      return new Response(null, { status: 303, headers: { location: to.href, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    };
    const show = (problem?: string, status = 200) => {
      const fields = ["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "resource"];
      const hidden = fields.flatMap((name) => (params.has(name) ? [[name, params.get(name)!] as const] : []));
      return signInPage(config, { app: app.name, redirect, hidden, email: params.get("email") ?? "", problem }, status);
    };
    if (!submitted) return show();
    if (params.get("decision") !== "allow") return back({ error: "access_denied", error_description: "The person said no" });
    if ((await store.count(`limit:sign-in:${hash(ip)}`, 15 * MINUTE)) > SIGN_INS_PER_15_MINUTES) return show("Too many attempts. Wait 15 minutes and try again.", 429);
    const user = await signIn(params.get("email") ?? "", params.get("password") ?? "");
    if (user === null) return show("That email and password do not match.", 400);

    const code = secretFor(randomUUID());
    const grant: Grant = { client: app.id, user, resource: mcpUrl };
    const record: Code = { client: app.id, redirect: asked, challenge };
    // The grant comes first, so a replay always has something to end, even in the middle of an exchange.
    await store.set(`grant:${grantOf(code)}`, JSON.stringify(grant), CODE_SECONDS + MINUTE);
    await store.set(`code:${hash(code)}`, JSON.stringify(record), CODE_SECONDS);
    return back({ code });
  }

  // ----- tokens -----

  async function issue(grant: string, clientId: string): Promise<Response> {
    const access = secretFor(grant);
    const refresh = secretFor(grant);
    const expires = Math.floor(Date.now() / 1000) + ACCESS_SECONDS;
    await store.set(`access:${hash(access)}`, String(expires), ACCESS_SECONDS);
    await store.set(`refresh:${hash(refresh)}`, clientId, REFRESH_SECONDS);
    return json({ access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: SCOPE });
  }

  async function readForm(request: Request): Promise<{ form: URLSearchParams; app: Client } | Response> {
    const body = await readBody(request, "application/x-www-form-urlencoded");
    if (body instanceof Response) return body;
    const form = new URLSearchParams(body);
    const twice = repeated(form);
    if (twice) return oauthError("invalid_request", `${twice} appears more than once`);
    const app = await client(form.get("client_id"));
    return app ? { form, app } : oauthError("invalid_client", "This client is not registered. Register again.", 401);
  }

  async function token(request: Request): Promise<Response> {
    const read = await readForm(request);
    if (read instanceof Response) return read;
    const { form, app } = read;
    if ((form.get("resource") ?? mcpUrl) !== mcpUrl) return oauthError("invalid_target", `resource must be ${mcpUrl}`);
    // A code or refresh token that was already used may be stolen, so end the whole connection.
    const refuse = async (secret: string, description: string) => {
      await store.remove(`grant:${grantOf(secret)}`);
      return oauthError("invalid_grant", description);
    };

    if (form.get("grant_type") === "authorization_code") {
      const code = form.get("code") ?? "";
      const verifier = form.get("code_verifier") ?? "";
      const known = parse<Code>(await store.take(`code:${hash(code)}`));
      if (!known || known.client !== app.id) return refuse(code, "The code is wrong, expired or already used");
      const redirect = form.get("redirect_uri");
      if (redirect !== null && redirect !== known.redirect) return refuse(code, "redirect_uri does not match the one used to sign in");
      if (!/^[\w.~-]{43,128}$/.test(verifier) || hash(verifier) !== known.challenge) return refuse(code, "code_verifier does not match");
      // `extend` never brings back a grant that was ended a moment ago.
      if (!(await store.extend(`grant:${grantOf(code)}`, REFRESH_SECONDS))) return refuse(code, "This sign-in was ended");
      await store.extend(`client:${app.id}`, CLIENT_SECONDS);
      return issue(grantOf(code), app.id);
    }

    if (form.get("grant_type") === "refresh_token") {
      const refresh = form.get("refresh_token") ?? "";
      const owner = await store.take(`refresh:${hash(refresh)}`);
      if (owner !== app.id) return refuse(refresh, "The refresh token is wrong, expired or already used");
      if (!(await store.extend(`grant:${grantOf(refresh)}`, REFRESH_SECONDS))) return refuse(refresh, "This connection was ended");
      await store.extend(`client:${app.id}`, CLIENT_SECONDS);
      return issue(grantOf(refresh), app.id);
    }
    return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
  }

  // RFC 7009. Ending either token ends the connection. The answer is 200 even for an unknown token.
  async function revoke(request: Request): Promise<Response> {
    const read = await readForm(request);
    if (read instanceof Response) return read;
    const secret = read.form.get("token") ?? "";
    const real = (await store.get(`access:${hash(secret)}`)) ?? (await store.get(`refresh:${hash(secret)}`));
    const grant = real === null ? null : parse<Grant>(await store.get(`grant:${grantOf(secret)}`));
    if (grant?.client === read.app.id) await store.remove(`grant:${grantOf(secret)}`);
    return json({});
  }

  // ----- checking a token on /mcp -----

  async function verify(request: Request): Promise<AuthInfo | Response> {
    const bearer = request.headers.get("authorization")?.match(/^Bearer +([\w.~+/=-]{1,512})$/i)?.[1];
    if (bearer) {
      const expires = await store.get(`access:${hash(bearer)}`);
      const grant = expires === null ? null : parse<Grant>(await store.get(`grant:${grantOf(bearer)}`));
      if (grant?.resource === mcpUrl) return { token: bearer, clientId: grant.client, scopes: [SCOPE], expiresAt: Number(expires), resource: new URL(mcpUrl), extra: { user: grant.user } };
    }
    // This header is what makes Claude show its sign-in button. A 200 would hide it.
    const parts = [`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`, `scope="${SCOPE}"`];
    if (bearer) parts.unshift(`error="invalid_token"`, `error_description="The access token is wrong or expired"`);
    return json({ error: "invalid_token", error_description: bearer ? "The access token is wrong or expired" : "Sign in to use this server" }, 401, { "www-authenticate": `Bearer ${parts.join(", ")}` });
  }

  return { protectedResource, authorizationServer, register, authorize, token, revoke, verify };
}
