// Apps may run a tool marked `readOnlyHint: true` without asking the person, so it must not change
// anything. These tests find your tools by themselves and call them with test/cases.json, so they
// keep working when you replace the examples.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { readerOf, sqliteStore, type Store } from "../src/store.ts";
import { call, message, rpc, signedIn, start } from "./helpers.ts";

const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8")) as { tool: string; args: Record<string, unknown> }[];
// Fills in "{{save_note.note.id}}" from an earlier result, as the certifier does.
const fill = (args: object, results: Record<string, any>) =>
  JSON.parse(JSON.stringify(args).replace(/\{\{([\w.-]+)\}\}/g, (_, path: string) => path.split(".").reduce((value: any, key) => value[key], results))) as object;

async function readOnlyTools(origin: string, token: string): Promise<Set<string>> {
  const { tools } = (await message(await rpc(origin, token, "tools/list"))).result;
  for (const t of tools) assert.equal(typeof t.annotations?.readOnlyHint, "boolean", `${t.name} needs a readOnlyHint`);
  const names = tools.filter((t: any) => t.annotations.readOnlyHint).map((t: any) => t.name as string);
  assert.ok(names.length > 0);
  for (const name of names) assert.ok(cases.some((c) => c.tool === name), `Add ${name} to test/cases.json, so it is checked`);
  return new Set(names);
}

test("a read-only tool leaves the database exactly as it was", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "read-only-"));
  const file = join(folder, "app.db");
  const store = sqliteStore(file);
  const app = await start({ store });
  // A second connection sees what was really saved. SQLite changes data_version whenever
  // another connection changes the file, so this also notices a change that is undone right away.
  const db = new DatabaseSync(file, { readOnly: true });
  t.after(async () => {
    db.close();
    await app.close();
    store.close();
    rmSync(folder, { recursive: true });
  });
  const everything = () => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => String(row.name));
    return { version: db.prepare("PRAGMA data_version").get(), rows: tables.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]) };
  };

  const { access } = await signedIn(app.origin);
  const readOnly = await readOnlyTools(app.origin, access);
  const results: Record<string, any> = {};
  for (const { tool, args } of cases) {
    const before = everything();
    const result = await call(app.origin, access, tool, fill(args, results));
    assert.ok(!result.isError, `${tool}: ${result.content[0].text}`);
    results[tool] = result.structuredContent;
    if (readOnly.has(tool)) {
      // Again, and with bad input, since those can take another path through the code.
      await call(app.origin, access, tool, fill(args, results));
      await call(app.origin, access, tool, {});
      assert.deepEqual(everything(), before, `${tool} is marked read-only but changed the database`);
    } else assert.notDeepEqual(everything(), before, `${tool} changed nothing, so either it is read-only or this test cannot see its writes`);
  }
});

test("a read-only tool never calls anything that writes", async () => {
  const real = sqliteStore(":memory:");
  const reads = new Set<string>(["get", ...Object.keys(readerOf(real))]);
  const writes: string[] = [];
  let watching = false;
  const store = new Proxy<Store>(real, {
    get: (target, name: keyof Store) => (...args: never[]) => {
      if (watching && !reads.has(name)) writes.push(name);
      return (target[name] as (...args: never[]) => unknown)(...args);
    },
  });
  const app = await start({ store });
  const { access } = await signedIn(app.origin);
  const readOnly = await readOnlyTools(app.origin, access);
  const results: Record<string, any> = {};
  for (const { tool, args } of cases) {
    watching = readOnly.has(tool);
    results[tool] = (await call(app.origin, access, tool, fill(args, results))).structuredContent;
    watching = false;
    assert.deepEqual(writes, [], `${tool} is marked read-only`);
  }
  await app.close();
});

test("the reader given to read-only tools has no way to write", () => {
  const store = sqliteStore(":memory:");
  const reader = readerOf(store);
  assert.deepEqual(Object.keys(reader), ["notes"]);
  for (const write of ["set", "take", "extend", "remove", "count", "addNote", "removeNote"]) assert.equal(write in reader, false, write);
  store.close();
});
