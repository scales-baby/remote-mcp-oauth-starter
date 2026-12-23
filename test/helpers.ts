// Runs the real server on a free port, and signs in the way an app would.
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import type { SignIn } from "../src/account.ts";
import { readConfig } from "../src/config.ts";
import { serve } from "../src/node.ts";
import { sqliteStore, type Store } from "../src/store.ts";

export const ENV = {
  PUBLIC_URL: "http://localhost:3000",
  APP_NAME: "Notes Starter",
  OPERATOR_NAME: "Example Company",
  SUPPORT_EMAIL: "support@example.com",
  SIGN_IN_EMAIL: "demo@example.com",
  SIGN_IN_PASSWORD: "local-dev-password",
};
// Settings that pass the checks for a server other people can reach.
export const LIVE = { ...ENV, PUBLIC_URL: "https://mcp.example.org", OPERATOR_NAME: "Real Company", SUPPORT_EMAIL: "help@example.org", SIGN_IN_EMAIL: "me@example.org", SIGN_IN_PASSWORD: "a-long-password-1" };
// Two people, so tests can prove they never see each other's data.
const twoPeople: SignIn = async (email, password) => (password === "right" && ["ana@example.com", "ben@example.com"].includes(email) ? email : null);

export interface Running {
  origin: string;
  store: Store;
  close(): Promise<void>;
}
export async function start({ env = {}, signIn = twoPeople, store = sqliteStore(":memory:") }: { env?: Record<string, string>; signIn?: SignIn | null; store?: Store } = {}): Promise<Running> {
  let app: ReturnType<typeof createApp>;
  const server = serve((request, ip) => app(request, ip), "http://localhost");
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  // A failed test may never reach close(). Do not let its server keep the run alive.
  server.unref();
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  app = createApp(readConfig({ ...ENV, PUBLIC_URL: origin, ...env }), store, signIn ?? undefined);
  return {
    origin,
    store,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
export const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
export const form = (url: string, body: Record<string, string> | URLSearchParams, headers: Record<string, string> = {}) => fetch(url, { method: "POST", body: new URLSearchParams(body), headers, redirect: "manual" });

export async function register(origin: string, redirects: unknown = [CLAUDE], more: object = {}) {
  const res = await fetch(`${origin}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: redirects, ...more }) });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

export const authorizeParams = (clientId: string, challenge: string, more: Record<string, string> = {}): Record<string, string> => ({ response_type: "code", client_id: clientId, redirect_uri: CLAUDE, state: "s1", code_challenge: challenge, code_challenge_method: "S256", ...more });

// Opens a sign-in link, fills in the form on the page, and returns where it sends the browser.
export async function approve(link: string, email = "ana@example.com", password = "right"): Promise<URL> {
  const page = await (await fetch(link)).text();
  const unescape = (text: string) => text.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  const hidden = [...page.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map((m): [string, string] => [m[1]!, unescape(m[2]!)]);
  const { origin } = new URL(link);
  const res = await form(`${origin}/oauth/authorize`, new URLSearchParams([...hidden, ["email", email], ["password", password], ["decision", "allow"]]), { origin });
  const location = res.headers.get("location");
  if (!location) throw new Error(`No redirect after sign-in: HTTP ${res.status}`);
  return new URL(location);
}

export interface Session {
  clientId: string;
  code: string;
  verifier: string;
  access: string;
  refresh: string;
}
export async function signedIn(origin: string, email?: string): Promise<Session> {
  const { body: client } = await register(origin);
  const { verifier, challenge } = pkce();
  const back = await approve(`${origin}/oauth/authorize?${new URLSearchParams(authorizeParams(client.client_id, challenge))}`, email);
  const code = back.searchParams.get("code")!;
  const res = await form(`${origin}/oauth/token`, { grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: verifier, redirect_uri: CLAUDE });
  const tokens = (await res.json()) as Record<string, string>;
  return { clientId: client.client_id, code, verifier, access: tokens.access_token!, refresh: tokens.refresh_token! };
}

export const rpc = (origin: string, token: string | null, method: string, params: object = {}, headers: Record<string, string> = {}) =>
  fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
// The JSON-RPC message in a plain or event-stream answer.
export async function message(res: Response): Promise<any> {
  const text = await res.text();
  return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: {"))!.slice(6));
}
export const call = async (origin: string, token: string, name: string, args: object) => (await message(await rpc(origin, token, "tools/call", { name, arguments: args }))).result;
