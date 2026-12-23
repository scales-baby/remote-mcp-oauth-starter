// The same tests for both stores. Upstash runs against a small stand-in that
// speaks its REST API, so no account is needed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { openStore, sqliteStore, upstashStore, type Store } from "../src/store.ts";

async function fakeUpstash() {
  const keys = new Map<string, { value: string; until: number }>();
  const hashes = new Map<string, Map<string, string>>();
  const live = (key: string) => {
    const found = keys.get(key);
    return found && found.until > Date.now() ? found : null;
  };
  const run = ([name, key = "", ...rest]: string[]): unknown => {
    const hash = hashes.get(key) ?? new Map<string, string>();
    const found = live(key);
    switch (name) {
      case "GET": return found?.value ?? null;
      case "GETDEL": return keys.delete(key), found?.value ?? null;
      case "DEL": return Number(keys.delete(key));
      case "SET": {
        assert.equal(rest[1], "EX");
        if (rest[3] === "NX" && found) return null;
        keys.set(key, { value: rest[0]!, until: Date.now() + Number(rest[2]) * 1000 });
        return "OK";
      }
      case "EXPIRE": return found ? ((found.until = Date.now() + Number(rest[0]) * 1000), 1) : 0;
      case "INCR": return Number((found!.value = String(Number(found!.value) + 1)));
      case "HSET": return hashes.set(key, hash.set(rest[0]!, rest[1]!)), 1;
      case "HVALS": return [...hash.values()];
      case "HDEL": return Number(hash.delete(rest[0]!));
      default: throw new Error(`Unexpected command ${name}`);
    }
  };
  const server = createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await req.toArray()).toString());
    const words = (command: unknown[]) => command.map(String);
    if (req.headers.authorization !== "Bearer good") return void res.writeHead(401).end("{}");
    res.end(JSON.stringify(req.url === "/multi-exec" ? body.map((c: unknown[]) => ({ result: run(words(c)) })) : { result: run(words(body)) }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => server.close() };
}

const kinds: [string, () => Promise<{ store: Store; close(): void }>][] = [
  ["SQLite", async () => { const store = sqliteStore(":memory:"); return { store, close: store.close }; }],
  ["Upstash", async () => { const fake = await fakeUpstash(); return { store: upstashStore(fake.url, "good"), close: fake.close }; }],
];
for (const [name, open] of kinds)
  describe(name, () => {
    const run = (what: string, body: (store: Store, sleep: (ms: number) => void) => Promise<void>) =>
      test(what, async (t: TestContext) => {
        // Both stores read Date.now(), so tests move the clock and never wait.
        t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
        const { store, close } = await open();
        try { await body(store, (ms) => t.mock.timers.tick(ms)); } finally { close(); }
      });
    run("reads, replaces and removes", async (s) => {
      assert.equal(await s.get("a"), null);
      await s.set("a", "1", 60);
      await s.set("a", "2", 60);
      assert.equal(await s.get("a"), "2");
      await s.remove("a");
      assert.equal(await s.get("a"), null);
    });
    run("take gives the value to one caller only", async (s) => {
      await s.set("a", "1", 60);
      assert.deepEqual((await Promise.all([s.take("a"), s.take("a"), s.take("a")])).filter(Boolean), ["1"]);
    });
    run("forgets keys on time, and extend never brings one back", async (s, sleep) => {
      for (const key of ["a", "b", "c"]) await s.set(key, "1", 1);
      assert.equal(await s.extend("b", 60), true);
      sleep(1_100);
      assert.equal(await s.get("a"), null);
      assert.equal(await s.take("a"), null);
      assert.equal(await s.extend("c", 60), false);
      assert.equal(await s.get("c"), null);
      assert.equal(await s.get("b"), "1");
    });
    run("counts inside a window that does not move", async (s, sleep) => {
      assert.equal(await s.count("n", 1), 1);
      sleep(600);
      assert.equal(await s.count("n", 1), 2);
      sleep(600);
      assert.equal(await s.count("n", 1), 1);
    });
    run("keeps each person's notes apart", async (s) => {
      const note = { id: "1", text: `it's "ok" \u{1F600}`, created: "2027-01-01" };
      await s.addNote("ana", note);
      assert.deepEqual(await s.notes("ana"), [note]);
      assert.deepEqual(await s.notes("ben"), []);
      assert.equal(await s.removeNote("ben", "1"), false);
      assert.equal(await s.removeNote("ana", "1"), true);
      assert.equal(await s.removeNote("ana", "1"), false);
    });
  });

test("SQLite keeps data across a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "starter-"));
  const file = join(dir, "new", "app.db");
  const first = sqliteStore(file);
  await first.set("a", "1", 60);
  first.close();
  const second = sqliteStore(file);
  assert.equal(await second.get("a"), "1");
  second.close();
  rmSync(dir, { recursive: true });
});
test("Upstash failures are errors, not empty answers", async () => {
  const fake = await fakeUpstash();
  await assert.rejects(upstashStore(fake.url, "bad").get("a"), /HTTP 401/);
  fake.close();
});
test("refuses to start without somewhere to keep data", () => {
  assert.throws(() => openStore({}), /DATA_FILE/);
  assert.throws(() => openStore({ VERCEL: "1", DATA_FILE: "./x.db" }), /Upstash/);
  assert.throws(() => openStore({ UPSTASH_REDIS_REST_URL: "https://x.example", DATA_FILE: "./x.db" }), /both/);
});
