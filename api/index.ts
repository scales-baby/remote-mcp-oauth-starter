// The entry point on Vercel. vercel.json sends every path here.
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/config.ts";
import { openStore } from "../src/store.ts";

const app = createApp(readConfig(process.env), openStore(process.env));

export default { fetch: (request: Request) => app(request) };
