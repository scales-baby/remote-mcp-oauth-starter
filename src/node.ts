// Connects the app to Node's own HTTP server.
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { App } from "./app.ts";

const MAX_BODY = 1_048_576;

export function serve(app: App, origin: string) {
  return createServer({ requestTimeout: 30_000 }, async (req, res) => {
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    try {
      // Read to the end even when it is too much, or the connection could not carry the answer or be used again.
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req as AsyncIterable<Buffer>) if ((size += chunk.length) <= MAX_BODY) chunks.push(chunk);
      if (size > MAX_BODY) return void res.writeHead(413).end();

      const headers = new Headers();
      for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
      const response = await app(new Request(origin + req.url, { method: req.method, headers, body, signal: gone.signal }), req.socket.remoteAddress);
      res.writeHead(response.status, [...response.headers].flat());
      if (response.body) await pipeline(Readable.fromWeb(response.body as ReadableStream), res);
      else res.end();
    } catch (error) {
      if (gone.signal.aborted || !req.complete) return void res.destroy();
      // Only a request that is not valid gets here, since the app handles its own errors.
      console.error("http:", error instanceof Error ? error.message : error);
      if (res.headersSent) res.destroy();
      else res.writeHead(400).end();
    }
  });
}
