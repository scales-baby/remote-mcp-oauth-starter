# Changelog

## 1.2.1 (2026-12-24)

### Added

- `npm test` and `npm run certify` also run the certifier's `--directory-check` over HTTPS. All 8 checks pass, with 0 failures and 0 warnings.
- A test that the metadata links to your privacy policy (`resource_policy_uri`) and docs, and that both pages open. The links themselves were already there in 1.2.0.

### Changed

- mcp-connector-certifier 1.2.0, up from 1.1.0.
- `mcp-certify.yml` sets `directory-check: true`, which adds a **Directory readiness** section to the job summary. It never fails the job. For the copy started on `localhost` it says "Not ready", because the directory needs a public https address. Set `MCP_URL` to check your live server.

Nothing in `src` changed, so there is nothing to redeploy.

## 1.2.0 (2026-12-23)

### Added

- **Sign-in for Claude, Cursor, ChatGPT and Raycast.** Their redirect addresses are in `src/clients.ts`, each with its source. Tests sign in with every one from start to finish.
- `ALLOWED_REDIRECT_URIS`, for the exact addresses of other apps.
- `test/clients.test.ts`, which tries dozens of near matches for each address: other paths, hosts, ports, letter case, encodings, wildcards and names hidden in the address. All of them get a 400 and send nobody anywhere.
- `test/read-only.test.ts`, which calls every tool marked `readOnlyHint: true` and fails if anything in the database changed.
- [A guide to the Connectors Directory](docs/connectors-directory.md): what Anthropic asks for, what the starter does, and what is left for you.

### Changed

- **Only listed redirect addresses are accepted. This can break other apps.** Before, an app could register any https address, or any address on the person's own machine. Now it has to be in `src/clients.ts` or `ALLOWED_REDIRECT_URIS`, and match character by character. Only the port can differ, and only on the person's own machine.
- The list is checked at sign-in as well as at registration, so it also covers apps that registered before the upgrade.
- Read-only tools get a `Reader`, which cannot write, in place of the whole store.
- The docs and privacy pages mention the other apps.

### Upgrading from 1.1.0

1. If people connect from an app other than these four, add its redirect address to `ALLOWED_REDIRECT_URIS` first. [`.env.example`](.env.example) has the ones for MCP Inspector and VS Code.
2. Copy `src/clients.ts`, and the changes to `src/config.ts`, `src/oauth.ts` and `src/pages.ts`.
3. For the read-only pattern, copy the `Reader` part of `src/store.ts`, and register your read-only tools with it as `src/tools.ts` does.
4. Copy `test/clients.test.ts` and `test/read-only.test.ts`.

People who are already connected stay connected.

## 1.1.0 (2026-12-23)

- Passes all 57 checks in mcp-connector-certifier, over HTTPS and with live settings.
- Passes all 5 signed-out OAuth discovery checks behind the MCP OAuth leaderboard.
- Adds the `mcp-certify.yml` workflow.

## 1.0.0 (2026-12-23)

- First release.
