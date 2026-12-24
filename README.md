# remote-mcp-oauth-starter

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-scales-baby-remote-mcp-oauth-starter-bc6bf8f0/badge.svg)](https://www.tensorblock.co/mcp/servers/github-scales-baby-remote-mcp-oauth-starter-bc6bf8f0)

[![CI](https://github.com/scales-baby/remote-mcp-oauth-starter/actions/workflows/ci.yml/badge.svg)](https://github.com/scales-baby/remote-mcp-oauth-starter/actions/workflows/ci.yml)
[![MCP certify](https://github.com/scales-baby/remote-mcp-oauth-starter/actions/workflows/mcp-certify.yml/badge.svg)](https://github.com/scales-baby/remote-mcp-oauth-starter/actions/workflows/mcp-certify.yml)
[![Release](https://img.shields.io/github/v/release/scales-baby/remote-mcp-oauth-starter)](https://github.com/scales-baby/remote-mcp-oauth-starter/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A small TypeScript template for a remote MCP server that people sign in to from Claude, Cursor, ChatGPT or Raycast. The OAuth part is done, so you can start with your tools.

It passes all 57 checks in [mcp-connector-certifier](https://github.com/scales-baby/mcp-connector-certifier) v1.2.0, all 8 in its `--directory-check`, and all 5 signed-out checks behind the [MCP OAuth leaderboard](https://nest.scales.baby/mcp-leaderboard/). CI runs them on every push, in your copy too.

## See it in production

We make [Nest](https://nest.scales.baby), and this starter comes from what we learned building it. Nest is live in the Claude Connectors Directory as a [Community connector](https://claude.com/docs/connectors/verification#community). It keeps your weekly goals, focus and promises where your AI apps can use them.

- **Connect to it.** The address is `https://nest.scales.baby/mcp`. It accepts sign-in from Claude, Cursor, ChatGPT and Raycast, like this starter.
- **Compare OAuth readiness.** The [leaderboard](https://nest.scales.baby/mcp-leaderboard/) shows how 30 public servers did, Nest included, with a link to re-test each one live.
- **Move a task between apps.** [nest-cli v1.2.1](https://github.com/scales-baby/nest-cli) has [`nest handoff`](https://github.com/scales-baby/nest-cli#hand-a-task-to-another-app), which writes the prompts to carry a task between Claude, Cursor, Codex and ChatGPT.

## Try it

You need Node 22.18 or later. Click **Use this template** on GitHub, or:

```sh
npx degit scales-baby/remote-mcp-oauth-starter my-mcp-server
cd my-mcp-server
npm install
npm run dev
```

Then connect Claude Code to it:

```sh
claude mcp add --transport http notes http://localhost:3000/mcp
```

Run `/mcp` in Claude Code to sign in with `demo@example.com` and `local-dev-password`. Ask it to save a note.

The Claude apps connect from Anthropic's servers, and ChatGPT from OpenAI's, so they need a [public address](#deploy).

## Which apps can sign in

An app can only send people back to an address on your list. These are on it from the start, in [`src/clients.ts`](src/clients.ts):

| App | Redirect addresses | Source |
| --- | --- | --- |
| **Claude** (web, desktop, mobile) | `https://claude.ai/api/mcp/auth_callback` | [Anthropic](https://claude.com/docs/connectors/building/authentication) |
| **Claude Code** | `http://localhost/callback`, `http://127.0.0.1/callback` | [Anthropic](https://claude.com/docs/connectors/building/authentication) |
| **Cursor** | `https://www.cursor.com/agents/mcp/oauth/callback`, `http://localhost:8787/callback`, `cursor://anysphere.cursor-mcp/oauth/callback` | [Cursor docs](https://cursor.com/docs/mcp), [Cursor forum](https://forum.cursor.com/t/171867) |
| **ChatGPT** | `https://chatgpt.com/connector_platform_oauth_redirect` | [OpenAI](https://developers.openai.com/apps-sdk/build/auth) |
| **Raycast** | `https://raycast.com/redirect?packageName=Extension` for extensions, `raycast://mcp-oauth-callback` and `http://127.0.0.1/callback` for its MCP client | [Raycast docs](https://developers.raycast.com/api-reference/oauth), [Raycast metadata](https://www.raycast.com/.well-known/oauth-client-metadata/raycast.json) |

Addresses have to match character by character, and there are no wildcards. Anything else gets a 400 and nobody is redirected. The one exception is the port on a person's own machine, which can differ because [apps there may get a new one each time](https://www.rfc-editor.org/rfc/rfc8252#section-7.3).

To let another app in, add its exact address to `ALLOWED_REDIRECT_URIS`, separated by commas. [`.env.example`](.env.example) has the ones for MCP Inspector and VS Code. To keep an app out, delete it from `src/clients.ts`.

[`test/clients.test.ts`](test/clients.test.ts) signs in with every address on the list, and tries dozens of near matches for each one. It tests the addresses each company publishes, not the apps themselves, so connect from the apps you care about once before you launch.

## Check it

```sh
npm test         # types, tests and the certifier
npm run certify  # prints the certifier report
```

```
OAuth and discovery
  PASS    Signed-out calls get a 401 that points to the sign-in metadata
  PASS    Protected resource metadata names this exact URL
  PASS    Sign-in works with PKCE S256 and refuses anything weaker
  PASS    Refreshing works and rotates the refresh token
  ...
57 passed, 0 failed, 0 warnings, 0 blocked, 0 not applicable

Signed-out OAuth discovery: 5/5

Claude Connectors Directory readiness, signed out: ...
  ...
8 passed, 0 failed, 0 warnings, 0 blocked, 0 not applicable
```

The tests need Node 22.19, 24.5 or later. They put the server behind HTTPS with a certificate made for that run, and use live settings. When you deploy, HTTPS comes from your host, so check the live address too. Paste it into the [free web checker](https://nest.scales.baby/mcp-checker/), or run every check, sign-in included:

```sh
npx --allow-remote=all https://github.com/scales-baby/mcp-connector-certifier/releases/download/v1.2.0/mcp-connector-certifier-1.2.0.tgz --url https://mcp.example.com/mcp --login --cases test/cases.json --allow-writes
```

For a quick answer on the [Connectors Directory](docs/connectors-directory.md) with no sign-in, replace everything after the address with `--directory-check`. It needs your public https address, so on `localhost` the HTTPS check always fails.

npm 12 needs `--allow-remote=all` to install from a web address.

### In GitHub Actions

Your copy comes with two workflows, and both work without any setup:

- [`ci.yml`](.github/workflows/ci.yml) runs `npm test`, which signs in and calls every tool.
- [`mcp-certify.yml`](.github/workflows/mcp-certify.yml) starts the server and checks it from the outside with [mcp-certify-action](https://github.com/scales-baby/mcp-certify-action) v1.2.0, so a change that breaks OAuth discovery fails the pull request. Its **Directory readiness** section never fails the job, and says "Not ready" for the copy it starts on `localhost`.

To check your staging or production server as well, add a repository variable named `MCP_URL`, such as `https://staging.example.com/mcp`. That run also tells you if the live address is ready for the directory. The workflow file also shows how to check preview deployments.

## Why this starter passes 5/5 OAuth discovery checks

An app starts with only your URL and has to work out how to sign in. We asked 30 public MCP servers the same way. Of the 26 that asked for sign-in, [15 passed all 5 checks](https://nest.scales.baby/mcp-leaderboard/).

| Check | What this starter does |
| --- | --- |
| The signed-out 401 points to the sign-in metadata | `/mcp` answers 401 with `resource_metadata` in `WWW-Authenticate` |
| The resource metadata names the exact URL | `resource` is always `PUBLIC_URL` plus `/mcp`, whatever the request headers say |
| The sign-in metadata is complete | It lists public clients (`none`) and the `refresh_token` grant |
| PKCE is S256 only | `S256` is listed and the weaker `plain` is not. The sign-in screen refuses anything else |
| Apps can set themselves up | Dynamic Client Registration is on, at `/oauth/register` |

`npm test` checks all five. They cover discovery only, so a 5/5 does not prove that sign-in works. The other tests do that part. This starter is not one of the 30 servers.

We also ran the certifier's `--directory-check` on all 30, on 24 December 2026, and 21 came back ready. Passing it is not required for a directory listing: Asana, Box, ClickUp and Slack came back not ready, and the directory already listed them. Use it to find problems, not to predict the outcome.

- [Leaderboard](https://nest.scales.baby/mcp-leaderboard/): how the 30 servers did
- [Benchmark data and method](https://github.com/scales-baby/mcp-oauth-benchmark), v1.1.0: every result, and how to repeat it
- [Web checker](https://nest.scales.baby/mcp-checker/): test your own server

Once your server is live, you can show its score in your README:

[![Checked with Nest MCP Checker](https://nest.scales.baby/api/mcp-badge?score=100)](https://nest.scales.baby/mcp-checker/)

```markdown
[![Checked with Nest MCP Checker](https://nest.scales.baby/api/mcp-badge?score=100)](https://nest.scales.baby/mcp-checker/)
```

Replace `100` with the score you got. The badge shows the number you give it and does not run the check.

## What is inside

| Path | What it does |
| --- | --- |
| `/mcp` | Streamable HTTP. Speaks the 2025-11-25 and 2026-07-28 protocols, through the official SDK |
| `/.well-known/oauth-protected-resource` | Tells Claude where to sign in ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)) |
| `/.well-known/oauth-authorization-server` | Lists the OAuth endpoints ([RFC 8414](https://www.rfc-editor.org/rfc/rfc8414)) |
| `/oauth/register` | Dynamic Client Registration ([RFC 7591](https://www.rfc-editor.org/rfc/rfc7591)) |
| `/oauth/authorize` | The sign-in screen. PKCE with S256 is required |
| `/oauth/token`, `/oauth/revoke` | Tokens, refresh and sign-out ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009)) |
| `/docs`, `/privacy`, `/support` | The public pages the directory asks for |

There are two runtime dependencies: the [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [zod](https://zod.dev). Node runs the TypeScript as it is, so there is no build step.

## Make it yours

1. **Tools:** replace the three in [`src/tools.ts`](src/tools.ts). They show a read, a write and a delete, each with a `title` and all four hints. Read-only tools go in `addReadTools`, where they [cannot write](#read-only-tools-cannot-write). Then update [`test/tools.test.ts`](test/tools.test.ts), and [`test/cases.json`](test/cases.json) so the certifier can call yours.
2. **Users:** the starter has one account, set in `.env`. Put your own user lookup in [`src/account.ts`](src/account.ts). Every tool gets the id it returns.
3. **Data:** notes and tokens are in SQLite, or in Upstash Redis on hosts with no disk. Both are in [`src/store.ts`](src/store.ts).
4. **Words:** edit the docs and the privacy policy in [`src/pages.ts`](src/pages.ts). The policy describes what this starter stores, so it has to change when your server does. The sign-in screen also says what your tools can do.

### Read-only tools cannot write

Apps may run a tool marked `readOnlyHint: true` without asking first, so it must not change anything, not even a "last viewed" time. Two things hold you to that:

- Read-only tools get a `Reader` in place of the store. It has no way to write, and TypeScript stops you if you try.
- [`test/read-only.test.ts`](test/read-only.test.ts) finds every tool marked read-only, calls it, and fails if anything in the database changed. It keeps working when you replace the tools.

## Deploy

Set these wherever you deploy. The server does not start on a public address if one is missing, or if the company, email addresses or password are still the examples.

| Setting | Example |
| --- | --- |
| `PUBLIC_URL` | `https://mcp.example.com`, with no path |
| `APP_NAME`, `OPERATOR_NAME` | Your product and your company |
| `SUPPORT_EMAIL` | An address you read |
| `SIGN_IN_EMAIL`, `SIGN_IN_PASSWORD` | Your account. The password needs 12 characters |

[`.env.example`](.env.example) lists the optional ones. Then open [Connectors](https://claude.ai/customize/connectors) in Claude, choose **Add**, then **Add custom connector**, and paste `https://mcp.example.com/mcp`.

**Fly.io.** Change the app name in [`fly.toml`](fly.toml), then:

```sh
fly apps create my-mcp-server
fly volumes create data --region iad --size 1
fly secrets set PUBLIC_URL=https://my-mcp-server.fly.dev APP_NAME="My Notes" OPERATOR_NAME="My Company" \
  SUPPORT_EMAIL=help@example.org SIGN_IN_EMAIL=me@example.org SIGN_IN_PASSWORD="$(openssl rand -base64 18 | tee /dev/tty)"
fly deploy --ha=false
```

**Railway.** Create a project from your repository. Railway finds the [`Dockerfile`](Dockerfile). Add a volume at `/data`, make a public domain, and set the settings above plus `CLIENT_IP_HEADER=x-real-ip`.

**Vercel.** Import your repository and add Upstash Redis from the Marketplace, which sets its own variables. Then set the settings above plus `CLIENT_IP_HEADER=x-real-ip`. Use your production domain for `PUBLIC_URL`, since preview addresses change.

**Anywhere with Docker.**

```sh
docker build -t my-mcp-server .
docker run -p 3000:3000 -v mcp-data:/data --env-file .env -e DATA_FILE=/data/app.db my-mcp-server
```

Put HTTPS in front of it. With SQLite, run one copy of the server.

## How sign-in stays safe

- Codes last two minutes and work once. Access tokens last an hour, and refresh tokens change on every use.
- Using an old code or refresh token again ends that connection, because it may have been stolen.
- Only hashes of codes and tokens are stored.
- People are only sent to an [exact address on your list](#which-apps-can-sign-in) that the app also registered. Both are checked again at sign-in.
- The sign-in screen shows where the person will be sent, because an app can call itself anything. Nobody is redirected before they press a button.
- Browsers can only call `/mcp` from Claude, your own site and the sites in `ALLOWED_ORIGINS`.
- Sign-in attempts and registrations are limited per network address. Behind a proxy that needs `CLIENT_IP_HEADER`, or everyone shares one limit.

It leaves out sign-up, password reset, two-factor sign-in and Client ID Metadata Documents. If you already have an identity provider, point `authorization_servers` at it, and replace `verify` in [`src/oauth.ts`](src/oauth.ts) with a check that its tokens are valid and were issued for this server.

Found a security problem? Please [report it privately](https://github.com/scales-baby/remote-mcp-oauth-starter/security/advisories/new).

## Before you submit to the directory

The [Connectors Directory guide](docs/connectors-directory.md) goes through what Anthropic asks for, what this starter already does and what is left for you. In short:

- [Add your server as a custom connector](https://claude.com/docs/connectors/building/testing) and use every tool once.
- Read Anthropic's [review criteria](https://claude.com/docs/connectors/building/review-criteria). A certifier pass is not an approval. Anthropic decides.

## License

[MIT](LICENSE). This is an independent project, not made or endorsed by Anthropic.
