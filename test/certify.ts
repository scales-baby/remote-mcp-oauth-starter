// Starts this server behind https with live settings, signs in, and runs
// mcp-connector-certifier against it. `npm run certify` prints the report.
import { readFileSync } from "node:fs";
import { certify, directoryCheck, format, formatDirectory, summarize, type Case, type DirectoryReport, type Report } from "mcp-connector-certifier";
import { approve, LIVE, start } from "./helpers.ts";
import { httpsFront } from "./https.ts";

export type Discovery = Awaited<ReturnType<typeof summarize>>;

export async function certifyStarter(): Promise<{ report: Report; discovery: Discovery; directory: DirectoryReport }> {
  const front = await httpsFront();
  try {
    // The real one-account sign-in, not the test users.
    const server = await start({ env: { ...LIVE, PUBLIC_URL: front.origin }, signIn: null });
    try {
      front.forward(Number(new URL(server.origin).port));
      const url = `${front.origin}/mcp`;
      // The five signed-out checks behind https://nest.scales.baby/mcp-leaderboard/
      const discovery = await summarize(url);
      // The same as --directory-check on the command line.
      const directory = await directoryCheck(url, { requireAuth: true });
      const report = await certify({
        url,
        login: true,
        requireAuth: true,
        allowWrites: true,
        cases: JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8")) as Case[],
        // Stands in for a person: fills in the sign-in form, then follows the redirect to the certifier.
        open: async (link) => void (await fetch(await approve(link, LIVE.SIGN_IN_EMAIL, LIVE.SIGN_IN_PASSWORD))),
      });
      return { report, discovery, directory };
    } finally {
      await server.close();
    }
  } finally {
    front.close();
  }
}

if (process.argv[1] === import.meta.filename) {
  const { report, discovery, directory } = await certifyStarter();
  console.log(format(report));
  console.log(`\nSigned-out OAuth discovery: ${discovery.score ?? "not scored"}/${discovery.maxScore}`);
  console.log(`\n${formatDirectory(directory)}`);
  const directoryPasses = directory.directoryCheck.checks.every((c) => c.status === "pass");
  process.exitCode = report.verdict === "ready" && report.results.every((r) => r.status === "pass") && discovery.score === discovery.maxScore && directoryPasses ? 0 : 1;
}
