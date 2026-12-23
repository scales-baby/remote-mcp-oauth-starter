// Small helpers for requests and responses.
import { isIPv6 } from "node:net";
import { readRequestBody } from "@modelcontextprotocol/server";

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

// The error shape OAuth asks for. https://www.rfc-editor.org/rfc/rfc6749#section-5.2
export const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);

const MAX_BODY = 32_768;
export async function readBody(request: Request, type: string): Promise<string | Response> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== type) return oauthError("invalid_request", `Send the body as ${type}`);
  const body = await readRequestBody(request, MAX_BODY);
  return body.tooLarge ? oauthError("invalid_request", "The body is too large", 413) : body.text;
}

// OAuth does not allow a parameter to appear twice, since readers may disagree on which one counts.
export function repeated(params: URLSearchParams): string | null {
  const seen = new Set<string>();
  for (const name of params.keys()) {
    if (seen.has(name)) return name;
    seen.add(name);
  }
  return null;
}

// What rate limits count by. One IPv6 customer gets at least a /64, so an address there means its first 64 bits.
export function networkOf(ip: string): string {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped || !isIPv6(ip)) return mapped ?? ip;
  const [head = "", tail] = ip.split("%")[0]!.split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
}
