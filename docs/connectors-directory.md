# Getting ready for the Connectors Directory

What Anthropic asks of a connector, what this starter already does about it, and what is left for you. It follows Anthropic's [review criteria](https://claude.com/docs/connectors/building/review-criteria) and [submission guide](https://claude.com/docs/connectors/building/submission) as they were in December 2026. Those pages change, so read them before you submit.

This guide is not from Anthropic, and following it is not an approval. Anthropic decides.

## Sign-in

| What is asked | In this starter | Left for you |
| --- | --- | --- |
| A remote server on `https://` | Refuses to start on a public address without https | [Deploy it](../README.md#deploy) |
| OAuth 2.0 when tools act on a person's account | OAuth 2.1 with PKCE S256 and refresh tokens | Connect [`src/account.ts`](../src/account.ts) to your users |
| Claude's redirect address, `https://claude.ai/api/mcp/auth_callback` | On the list in [`src/clients.ts`](../src/clients.ts) | Nothing |
| Claude Code's address on the person's machine, on any port | `http://localhost/callback` and `http://127.0.0.1/callback` | Nothing |
| Signed-out calls get a 401 that points to the metadata | Yes, on every method | Nothing |
| A privacy policy and documentation | The metadata links to `/privacy` and `/docs` on your `PUBLIC_URL` | Make both pages true for your service, in [`src/pages.ts`](../src/pages.ts) |

Source: [Authentication for connectors](https://claude.com/docs/connectors/building/authentication).

## Tools

| What is asked | In this starter | Left for you |
| --- | --- | --- |
| Every tool has a `title`, and `readOnlyHint: true` or `destructiveHint: true` where it applies | All three tools set a title and all four hints | The same for your tools |
| Reading and writing are separate tools. A catch-all tool with a `method` parameter is rejected | One tool to search, one to save, one to delete | Split yours by action |
| Names have at most 64 characters | Yes | Keep them short |
| The description says what the tool does and when to use it, and matches what it really does | Yes | Rewrite it when the tool changes |
| No instructions to Claude in descriptions, such as calling other tools or promoting a product | None | Describe the tool, and stop there |
| Valid input works, and errors say what to fix | Yes, with tests | Add your tools to [`test/cases.json`](../test/cases.json) |
| Answers have a sensible size | Search returns at most 20 notes and the total | Set a limit on yours |

### Read-only has to mean read-only

Claude can run a tool marked `readOnlyHint: true` without asking the person first. So it must not change anything, and small side effects are easy to miss:

- closing or cleaning up old records while listing them
- saving a "last viewed" time or a search history
- creating a default record the first time someone looks
- marking messages as read

This starter makes that hard to get wrong, in two steps:

1. Read-only tools are registered in `addReadTools` in [`src/tools.ts`](../src/tools.ts). They get a `Reader` from [`src/store.ts`](../src/store.ts), which has no way to write. TypeScript stops you if you try.
2. [`test/read-only.test.ts`](../test/read-only.test.ts) finds every tool marked read-only, calls it, and compares the whole database before and after. It also fails if the tool calls anything on the store that writes.

If a read has to clean something up, work the answer out in memory and leave the saved data alone, or do the cleanup in a write tool or a scheduled job. The test watches this server's own store. If your tools call another API, check that those calls only read too.

## What the server does

- **Your own API.** The server has to call APIs you own, or have permission to pass on. Its domain should match your service.
- **Only what the tool needs.** Do not collect conversations, or ask for Claude's memory, chat history or files.
- **Not accepted:** moving money or other financial assets, and making images, video or audio with AI models. Diagrams, charts and interface mockups are fine.

## Before you open the portal

- [ ] `npm test` passes, with your own tools in `test/cases.json`
- [ ] The live address passes the [web checker](https://nest.scales.baby/mcp-checker/)
- [ ] `--directory-check` on the live address says `READY`, with 0 warnings ([command](../README.md#check-it)). This is our own check. Anthropic does not require it, and [some listed servers do not pass it](../README.md#why-this-starter-passes-55-oauth-discovery-checks)
- [ ] The full [mcp-connector-certifier](https://github.com/scales-baby/mcp-connector-certifier) run on the live address says `READY` ([command](../README.md#check-it))
- [ ] You used every tool once in Claude, as a [custom connector](https://claude.com/docs/connectors/building/testing), and once in [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector). To sign in from Inspector, add its address to [`ALLOWED_REDIRECT_URIS`](../README.md#which-apps-can-sign-in)
- [ ] `/docs` explains your setup and tools, and `/privacy` says what you really store, share and delete
- [ ] You have an icon, a support contact, and the words for your listing
- [ ] You have a paid Claude plan, which the portal requires
- [ ] You read the [directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) and [terms](https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms)

Then open the [developer portal](https://claude.ai/directory/manage), select **Submit new** and choose **MCP connector**. Do not put a password in the portal. If a reviewer needs a test account, they email you.
