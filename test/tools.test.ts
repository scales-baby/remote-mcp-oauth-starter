// Tests for the three example tools. Replace them along with the tools.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { sqliteStore } from "../src/store.ts";
import { call, message, rpc, signedIn, start, type Running } from "./helpers.ts";

let server: Running;
let at: string;
let ana: string;
let ben: string;
before(async () => {
  server = await start();
  at = server.origin;
  ana = (await signedIn(at, "ana@example.com")).access;
  ben = (await signedIn(at, "ben@example.com")).access;
});
after(() => server.close());

test("each has a title, a description and all four hints", async () => {
  const { tools } = (await message(await rpc(at, ana, "tools/list"))).result;
  const hints = Object.fromEntries(tools.map((t: any) => [t.name, t.annotations]));
  assert.deepEqual(hints, {
    search_notes: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    save_note: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    delete_note: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  });
  for (const t of tools) assert.ok(t.title && t.description.length > 40 && t.outputSchema);
});
test("saves, finds and deletes a note", async () => {
  const saved = await call(at, ana, "save_note", { text: "Buy OAT milk" });
  const { id } = saved.structuredContent.note;
  const found = await call(at, ana, "search_notes", { query: "oat" });
  assert.deepEqual(found.structuredContent, { notes: [saved.structuredContent.note], total: 1 });
  assert.deepEqual(JSON.parse(found.content[0].text), found.structuredContent);
  assert.deepEqual((await call(at, ana, "delete_note", { id })).structuredContent, { deleted: id });
  assert.equal((await call(at, ana, "search_notes", { query: "oat" })).structuredContent.total, 0);
});
test("one person can never read or delete another person's notes", async () => {
  const { id } = (await call(at, ana, "save_note", { text: "private to ana" })).structuredContent.note;
  assert.equal((await call(at, ben, "search_notes", { query: "private" })).structuredContent.total, 0);
  assert.equal((await call(at, ben, "delete_note", { id })).isError, true);
  assert.equal((await call(at, ana, "search_notes", { query: "private" })).structuredContent.total, 1);
});
test("returns at most 20 notes, newest first", async () => {
  for (let i = 0; i < 22; i++) await server.store.addNote("ben@example.com", { id: `n${i}`, text: "many", created: new Date(i * 1000).toISOString() });
  const { notes, total } = (await call(at, ben, "search_notes", { query: "many" })).structuredContent;
  assert.equal(total, 22);
  assert.equal(notes.length, 20);
  assert.equal(notes[0].id, "n21");
});
test("bad input and missing notes get an error that says what to fix", async () => {
  const missing = await call(at, ana, "search_notes", {});
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /query/);
  assert.equal((await call(at, ana, "save_note", { text: "x".repeat(2_001) })).isError, true);
  assert.match((await call(at, ana, "delete_note", { id: "zzz" })).content[0].text, /no note with the id "zzz"/);
});
test("stops at 500 notes", async () => {
  const store = sqliteStore(":memory:");
  const app = await start({ store: { ...store, notes: async () => Array.from({ length: 500 }, (_, i) => ({ id: String(i), text: "", created: "" })) } });
  const { access } = await signedIn(app.origin);
  assert.match((await call(app.origin, access, "save_note", { text: "one more" })).content[0].text, /limit/);
  await app.close();
});
