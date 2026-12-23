// Starts the server on Node. Vercel uses api/index.ts instead.
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { serve } from "./node.ts";
import { openStore } from "./store.ts";

try {
  const config = readConfig(process.env);
  const server = serve(createApp(config, openStore(process.env)), config.origin);
  // A local server uses the example password, so keep it off the network.
  const host = process.env.HOST || (config.local ? new URL(config.origin).hostname.replace(/[[\]]/g, "") : undefined);
  server.listen(Number(process.env.PORT || (config.local && new URL(config.origin).port) || 3000), host, () => console.log(`${config.appName} is ready. Add ${config.mcpUrl} to Claude.`));
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 8_000).unref();
    });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
