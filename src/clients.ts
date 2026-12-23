// Where people may be sent after they sign in, one list for each app. A new app can only
// register an address that is here or in ALLOWED_REDIRECT_URIS.
//
// Addresses are compared character by character. There are no wildcards, and a prefix or
// another path on the same site is not enough. The one exception is the port of an http
// address on the person's own machine, because apps there may get a new port each time:
// https://www.rfc-editor.org/rfc/rfc8252#section-7.3
//
// Delete the apps you do not want to support. Checked against each source in December 2026.
export const CLIENT_REDIRECTS = {
  // https://claude.com/docs/connectors/building/authentication
  claude: [
    "https://claude.ai/api/mcp/auth_callback", // web, desktop and mobile
    "http://localhost/callback", // Claude Code
    "http://127.0.0.1/callback",
  ],
  // https://cursor.com/docs/mcp and https://forum.cursor.com/t/171867
  // Cursor registers all three at once, so removing one refuses the whole registration.
  cursor: [
    "https://www.cursor.com/agents/mcp/oauth/callback", // web and cloud agents
    "http://localhost:8787/callback", // desktop
    "cursor://anysphere.cursor-mcp/oauth/callback", // desktop, as a fallback
  ],
  // https://developers.openai.com/apps-sdk/build/auth
  // ChatGPT uses this address with servers that name themselves (`iss`) in every sign-in
  // answer, as this one does. With other servers it makes a new address for each connection.
  chatgpt: ["https://chatgpt.com/connector_platform_oauth_redirect"],
  raycast: [
    // Extensions. https://developers.raycast.com/api-reference/oauth
    "https://raycast.com/redirect?packageName=Extension",
    // Raycast's own MCP client. https://www.raycast.com/.well-known/oauth-client-metadata/raycast.json
    "raycast://mcp-oauth-callback",
    "http://127.0.0.1/callback",
  ],
} as const satisfies Record<string, readonly string[]>;
