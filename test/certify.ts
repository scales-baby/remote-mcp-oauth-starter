// Starts this server on your machine, signs in, and runs mcp-connector-certifier
// against it. `npm run certify` prints the report.
import { readFileSync } from "node:fs";
import { certify, format, type Case, type Report } from "mcp-connector-certifier";
import { approve, ENV, start } from "./helpers.ts";

export async function certifyStarter(): Promise<Report> {
  // The real one-account sign-in, not the test users.
  const server = await start({ signIn: null });
  try {
    return await certify({
      url: `${server.origin}/mcp`,
      login: true,
      requireAuth: true,
      allowWrites: true,
      cases: JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8")) as Case[],
      // Stands in for a person: fills in the sign-in form, then follows the redirect to the certifier.
      open: async (link) => void (await fetch(await approve(link, ENV.SIGN_IN_EMAIL, ENV.SIGN_IN_PASSWORD))),
    });
  } finally {
    await server.close();
  }
}

if (process.argv[1] === import.meta.filename) {
  const report = await certifyStarter();
  console.log(format(report));
  process.exitCode = report.results.some((r) => r.status !== "pass" && r.status !== "na") ? 1 : 0;
}
