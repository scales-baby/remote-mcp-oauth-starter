// The whole server as one function from a web Request to a Response.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { oneAccount, type SignIn } from "./account.ts";
import { isLoopback, type Config } from "./config.ts";
import { json, networkOf } from "./http.ts";
import { createOAuth } from "./oauth.ts";
import { docsPage, messagePage, privacyPage, supportPage } from "./pages.ts";
import type { Store } from "./store.ts";
import { createTools } from "./tools.ts";

export type App = (request: Request, socketAddress?: string) => Promise<Response>;

export function createApp(config: Config, store: Store, signIn: SignIn = oneAccount(config)): App {
  const oauth = createOAuth(config, store, signIn);
  // Speaks both the 2025-11-25 protocol and the newer 2026-07-28 one. It keeps no sessions, so any instance can answer.
  const mcp = createMcpHandler((ctx) => createTools(config, store, String(ctx.authInfo!.extra!.user)), {
    maxRequestBodySize: 262_144,
    onerror: (error) => console.error("mcp:", error.message),
  });

  // Browsers always send Origin. Turn away sites that are not on the list, as the MCP spec asks.
  const originAllowed = (origin: string) => config.allowedOrigins.includes(origin) || (config.local && URL.canParse(origin) && isLoopback(new URL(origin).hostname));

  async function serveMcp(request: Request): Promise<Response> {
    const auth = await oauth.verify(request);
    return auth instanceof Response ? auth : mcp.fetch(request, { authInfo: auth });
  }

  const pages: Record<string, () => Response> = { "/docs": () => docsPage(config), "/privacy": () => privacyPage(config), "/support": () => supportPage(config) };
  type Route = { methods: string[]; run: (request: Request, ip: string) => Response | Promise<Response>; cors?: boolean };
  const routes: Record<string, Route> = {
    "/mcp": { methods: ["GET", "POST", "DELETE"], run: serveMcp, cors: true },
    "/.well-known/oauth-protected-resource": { methods: ["GET"], run: oauth.protectedResource, cors: true },
    "/.well-known/oauth-protected-resource/mcp": { methods: ["GET"], run: oauth.protectedResource, cors: true },
    "/.well-known/oauth-authorization-server": { methods: ["GET"], run: oauth.authorizationServer, cors: true },
    "/oauth/register": { methods: ["POST"], run: oauth.register, cors: true },
    "/oauth/token": { methods: ["POST"], run: oauth.token, cors: true },
    "/oauth/revoke": { methods: ["POST"], run: oauth.revoke, cors: true },
    "/oauth/authorize": { methods: ["GET", "POST"], run: oauth.authorize },
    "/health": { methods: ["GET"], run: () => json({ ok: true }) },
    "/": { methods: ["GET"], run: () => new Response(null, { status: 302, headers: { location: "/docs" } }) },
    ...Object.fromEntries(Object.entries(pages).map(([path, run]) => [path, { methods: ["GET"], run }])),
  };

  async function answer(request: Request, ip: string): Promise<Response> {
    const { pathname } = new URL(request.url);
    const route = routes[pathname];
    if (!route) return messagePage(config, "Nothing here", "Check the address, or start from the documentation.", 404);
    const origin = request.headers.get("origin");
    if (pathname === "/mcp" && origin !== null && !originAllowed(origin)) return json({ error: "forbidden", error_description: "This site may not call the server. Add it to ALLOWED_ORIGINS." }, 403);
    const method = request.method === "HEAD" ? "GET" : request.method;
    if (route.cors && method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: { "access-control-allow-methods": route.methods.join(", "), "access-control-allow-headers": request.headers.get("access-control-request-headers") ?? "", "access-control-max-age": "86400" },
      });
    if (!route.methods.includes(method)) return json({ error: "method_not_allowed", error_description: `Use ${route.methods.join(" or ")}` }, 405, { allow: route.methods.join(", ") });
    return route.run(request, ip);
  }

  return async (request, socketAddress = "unknown") => {
    let response: Response;
    try {
      const ip = (config.clientIpHeader && request.headers.get(config.clientIpHeader)) || socketAddress;
      response = await answer(request, networkOf(ip.trim()));
    } catch (error) {
      // The details go to your logs, never to the caller.
      console.error(error);
      response = json({ error: "server_error", error_description: "The server could not finish this request. Try again in a minute." }, 500);
    }
    const headers = new Headers(response.headers);
    if (routes[new URL(request.url).pathname]?.cors) {
      // Safe because nothing here uses cookies. /mcp has already turned away sites that are not allowed.
      headers.set("access-control-allow-origin", "*");
      headers.set("access-control-expose-headers", "WWW-Authenticate, Mcp-Session-Id");
      headers.append("vary", "Access-Control-Request-Headers");
    }
    headers.set("x-content-type-options", "nosniff");
    if (!config.local) headers.set("strict-transport-security", "max-age=31536000");
    return new Response(response.body, { status: response.status, headers });
  };
}
