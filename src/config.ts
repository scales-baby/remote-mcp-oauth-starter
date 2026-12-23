// Reads the settings once, at startup, and refuses to start on a bad one.
import { CLIENT_REDIRECTS } from "./clients.ts";

export interface Config {
  origin: string; // https://mcp.example.com
  mcpUrl: string; // https://mcp.example.com/mcp
  local: boolean;
  appName: string;
  operator: string;
  supportEmail: string;
  account: { email: string; password: string };
  allowedOrigins: string[];
  redirects: string[]; // the only addresses people can be sent to after sign-in
  clientIpHeader: string | null;
}

export const isLoopback = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

// One exact address: https, or http on the person's own machine. It has to be written the way a
// browser would write it, because it is compared as text.
function isExactRedirect(text: string): boolean {
  if (/[*#]/.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  const safe = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
  return safe && (url.href === text || url.href === `${text}/`) && !url.username && !url.password;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  const need = (name: string) => {
    const value = env[name]?.trim() ?? "";
    if (!value) problems.push(`${name} is not set`);
    return value;
  };
  const appName = need("APP_NAME");
  const operator = need("OPERATOR_NAME");
  const supportEmail = need("SUPPORT_EMAIL");
  const account = { email: need("SIGN_IN_EMAIL").toLowerCase(), password: need("SIGN_IN_PASSWORD") };

  const address = need("PUBLIC_URL");
  const url = URL.canParse(address) ? new URL(address) : null;
  const local = url !== null && isLoopback(url.hostname);
  if (address && (!url || url.href !== `${url.origin}/` || !(url.protocol === "https:" || (local && url.protocol === "http:"))))
    problems.push("PUBLIC_URL must be an https address with no path, such as https://mcp.example.com");

  // The values in .env.example are public, so they only work where nobody else can reach the server.
  const live = !local || Boolean(env.VERCEL);
  const reachable = live || Boolean(env.HOST && !isLoopback(env.HOST));
  if (reachable && account.password && (account.password.length < 12 || account.password === "local-dev-password")) problems.push("SIGN_IN_PASSWORD must be your own, with at least 12 characters");
  if (live) {
    if (/@example\.com$/i.test(supportEmail)) problems.push("SUPPORT_EMAIL must be an address you read");
    if (/@example\.com$/i.test(account.email)) problems.push("SIGN_IN_EMAIL must be your own");
    if (operator === "Example Company") problems.push("OPERATOR_NAME must be your own, since the privacy policy names it");
  }

  const list = (name: string) => (env[name] ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const allowedOrigins = list("ALLOWED_ORIGINS");
  for (const o of allowedOrigins) if (!URL.canParse(o) || new URL(o).origin !== o) problems.push(`ALLOWED_ORIGINS has "${o}", which is not an origin such as https://app.example.com`);
  const moreRedirects = list("ALLOWED_REDIRECT_URIS");
  for (const r of moreRedirects) if (!isExactRedirect(r)) problems.push(`ALLOWED_REDIRECT_URIS has "${r}". Use the full https address, or http on localhost, with no wildcard`);

  if (problems.length) throw new Error(`Check your settings:\n- ${problems.join("\n- ")}`);
  const origin = url!.origin;
  return {
    origin,
    mcpUrl: `${origin}/mcp`,
    local,
    appName,
    operator,
    supportEmail,
    account,
    allowedOrigins: [origin, "https://claude.ai", "https://claude.com", ...allowedOrigins],
    redirects: [...Object.values(CLIENT_REDIRECTS).flat(), ...moreRedirects],
    clientIpHeader: env.CLIENT_IP_HEADER?.trim().toLowerCase() || null,
  };
}
