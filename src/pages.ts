// The sign-in screen and the public pages. Edit the words in docsPage and
// privacyPage to match what your server does before you go live.
import { createHash } from "node:crypto";
import { isLoopback, type Config } from "./config.ts";

const STYLE = `
:root { color-scheme: light dark; --ink: #1d1c1a; --soft: #5f5b54; --page: #f7f5f0; --card: #fff; --line: #8d877c; --rule: #ddd8cd; --accent: #1f5c4d; --on: #fff; --bad: #a3271b }
@media (prefers-color-scheme: dark) { :root { --ink: #f1eee7; --soft: #b5afa3; --page: #181715; --card: #23211e; --line: #7d776c; --rule: #3a3732; --accent: #8fd0bd; --on: #10231d; --bad: #ff9d8f } }
* { box-sizing: border-box }
body { margin: 0; background: var(--page); color: var(--ink); font: 1rem/1.6 system-ui, sans-serif }
main { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem }
main.narrow { max-width: 27rem }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 1rem; text-wrap: balance }
h2 { font-size: 1.15rem; margin: 2rem 0 .5rem }
p, ul, ol, blockquote { margin: 0 0 1rem }
blockquote { padding-left: 1rem; border-left: 3px solid var(--accent) }
a { color: var(--accent) }
code { overflow-wrap: anywhere }
nav { margin-top: 3rem; padding-top: 1rem; border-top: 1px solid var(--rule); display: flex; gap: 1.25rem }
form { background: var(--card); border: 1px solid var(--rule); border-radius: 12px; padding: 1.25rem }
label { display: block; font-weight: 600; margin-bottom: 1rem }
input { display: block; width: 100%; margin-top: .25rem; padding: .65rem .75rem; font: inherit; color: inherit; background: var(--page); border: 1px solid var(--line); border-radius: 8px }
.buttons { display: flex; flex-direction: row-reverse; gap: .75rem }
button { flex: 1; min-height: 2.75rem; font: inherit; font-weight: 600; border-radius: 8px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer }
button.main { background: var(--accent); border-color: var(--accent); color: var(--on) }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px }
.soft { color: var(--soft) }
.bad { color: var(--bad); font-weight: 600 }
`;
// There is no form-action rule here on purpose. Browsers apply it to the redirect after the
// form too, which would block the way back to Claude.
const POLICY = `default-src 'none'; style-src 'sha256-${createHash("sha256").update(STYLE).digest("base64")}'; base-uri 'none'; frame-ancestors 'none'`;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]!);
// Escapes every value put into the template. Wrap trusted markup in `raw`.
class Raw {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const html = (parts: TemplateStringsArray, ...values: (string | Raw)[]) => new Raw(String.raw({ raw: parts }, ...values.map((v) => (v instanceof Raw ? v.text : escape(v)))));

function page(title: string, body: Raw, { status = 200, narrow = false, cache = "no-store" } = {}): Response {
  const text = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${new Raw(STYLE)}</style>
</head>
<body>
<main${new Raw(narrow ? ' class="narrow"' : "")}>
${body}
</main>
</body>
</html>`.text;
  // same-origin, because no-referrer would make the browser send "Origin: null" with the form.
  return new Response(text, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": cache, "content-security-policy": POLICY, "referrer-policy": "same-origin" } });
}

const PUBLIC = { cache: "public, max-age=300" };
const links = html`<nav><a href="/docs">Docs</a><a href="/privacy">Privacy</a><a href="/support">Support</a></nav>`;
const mail = (config: Config) => html`<a href="mailto:${config.supportEmail}">${config.supportEmail}</a>`;

export const messagePage = (config: Config, title: string, text: string, status: number) =>
  page(`${title} | ${config.appName}`, html`<h1>${title}</h1><p>${text}</p>${links}`, { status, narrow: true });

export interface SignInView {
  app: string;
  redirect: URL;
  hidden: (readonly [name: string, value: string])[];
  email: string;
  problem?: string;
}
export function signInPage(config: Config, view: SignInView, status = 200): Response {
  // The app picks its own name, so the address is what a person can check.
  const { protocol, hostname } = view.redirect;
  const where = protocol !== "https:"
    ? html`<p>You will go back to an app on <strong>this computer</strong> (${isLoopback(hostname) ? hostname : `${protocol}//`}). Continue only if you started this yourself, just now.</p>`
    : html`<p>You will go back to <strong>${hostname}</strong>. Continue only if you came from there.</p>`;
  const body = html`<h1>${view.app} wants to use ${config.appName}</h1>
<p>It will be able to read, save and delete your notes.</p>
${where}
<form method="post" action="/oauth/authorize">
${new Raw(view.hidden.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`.text).join("\n"))}
${view.problem ? html`<p class="bad" role="alert">${view.problem}</p>` : ""}
<label>Email<input type="email" name="email" value="${view.email}" autocomplete="username" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<div class="buttons">
<button class="main" name="decision" value="allow">Allow</button>
<button name="decision" value="deny" formnovalidate>Cancel</button>
</div>
</form>`;
  return page(`Sign in | ${config.appName}`, body, { status, narrow: true });
}

export const docsPage = (config: Config) =>
  page(
    `${config.appName} for Claude`,
    html`<h1>${config.appName} for Claude</h1>
<p>Keep short notes and find them again from any chat with Claude.</p>
<h2>Connect it</h2>
<ol>
<li>In Claude, open <a href="https://claude.ai/customize/connectors">Connectors</a>, choose Add, then Add custom connector. On a Team or Enterprise plan, an owner does this in Organization settings.</li>
<li>Paste this address: <code>${config.mcpUrl}</code></li>
<li>Sign in and choose Allow.</li>
</ol>
<p>It also works with ChatGPT, Cursor and Raycast. Add a remote MCP server there with the same address, then sign in.</p>
<p>In Claude Code, run <code>claude mcp add --transport http notes ${config.mcpUrl}</code> and then <code>/mcp</code> to sign in.</p>
<h2>Things to ask</h2>
<blockquote>Save a note that the team meeting moved to Thursday.</blockquote>
<blockquote>What do my notes say about the meeting?</blockquote>
<blockquote>Delete the note about the old meeting time.</blockquote>
<h2>What it can do</h2>
<ul>
<li><strong>Search notes</strong> finds notes by a word or phrase. It changes nothing.</li>
<li><strong>Save a note</strong> adds a new note.</li>
<li><strong>Delete a note</strong> removes one note for good.</li>
</ul>
<h2>Troubleshooting</h2>
<ul>
<li>If Claude says it needs to sign in again, open the connector and choose Connect. A connection ends after 30 days without use.</li>
<li>If sign-in says the app is not registered, remove the connector and add it again.</li>
<li>For anything else, write to ${mail(config)}.</li>
</ul>
${links}`,
    PUBLIC,
  );

export const privacyPage = (config: Config) =>
  page(
    `Privacy policy | ${config.appName}`,
    html`<h1>Privacy policy</h1>
<p>${config.operator} runs ${config.appName}. This page says what it stores and why.</p>
<h2>What we collect</h2>
<ul>
<li>The email address you sign in with. We check your password when you sign in, and do not store it with your notes.</li>
<li>The notes you save, with the id of your account.</li>
<li>Which apps you connected, by the name and return address each app gave us.</li>
<li>A scrambled form (a hash) of your sign-in tokens, and of the network address that signs in or registers an app.</li>
</ul>
<p>We do not receive your conversations with Claude or any other app you connect, only what the app sends when it uses a tool, such as a search phrase, and we do not store search phrases.</p>
<h2>How we use it</h2>
<p>We use your notes to answer your requests, tokens to keep you signed in, and hashed addresses to limit repeated attempts. We use none of it for advertising or for training AI models.</p>
<h2>Who we share it with</h2>
<p>When you ask about your notes, the matching ones are sent to the app you asked from, so it can answer. For Claude that is Anthropic, and for ChatGPT it is OpenAI. Our hosting and database providers store the data for us. We share it with nobody else, unless the law requires it.</p>
<h2>How long we keep it</h2>
<ul>
<li>We keep notes until you delete them or ask us to.</li>
<li>Connections and app registrations expire within 31 days of their last use.</li>
<li>Hashed network addresses are not used after an hour. They are deleted the next time anyone signs in or connects.</li>
</ul>
<h2>Contact</h2>
<p>To see, correct or delete your data, write to ${mail(config)}.</p>
${links}`,
    PUBLIC,
  );

export const supportPage = (config: Config) =>
  page(`Support | ${config.appName}`, html`<h1>Support</h1><p>Write to ${mail(config)}. Say what you asked Claude to do and what happened. Please leave out passwords and tokens.</p><p>The <a href="/docs">docs</a> cover setup and common problems.</p>${links}`, PUBLIC);
