// Everything the server remembers. SQLite for hosts with a disk, Upstash Redis
// for hosts without one. Both do each step atomically, which is what makes a
// code or refresh token work only once.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Note {
  id: string;
  text: string;
  created: string;
}

export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, seconds: number): Promise<void>;
  // Reads and deletes in one step. Two callers can never both get the value.
  take(key: string): Promise<string | null>;
  // Gives an existing key more time. False when it is already gone.
  extend(key: string, seconds: number): Promise<boolean>;
  remove(key: string): Promise<void>;
  // Adds one, and returns the total since the window of `seconds` began.
  count(key: string, seconds: number): Promise<number>;

  // The example app's data. Swap these for your own tables.
  notes(user: string): Promise<Note[]>;
  addNote(user: string, note: Note): Promise<void>;
  removeNote(user: string, id: string): Promise<boolean>;
}

// What the read-only tools get instead of the store. It has the reads and nothing else, so a tool
// marked `readOnlyHint: true` has no way to write. Add your own reads here, never a write.
export type Reader = Pick<Store, "notes">;
export const readerOf = (store: Store): Reader => ({ notes: (user) => store.notes(user) });

export function sqliteStore(file: string): Store & { close(): void } {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS kv_expires ON kv (expires);
    CREATE TABLE IF NOT EXISTS notes (user TEXT NOT NULL, id TEXT NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (user, id));
  `);
  const now = () => Date.now();
  const get = db.prepare("SELECT value FROM kv WHERE key = ? AND expires > ?");
  const set = db.prepare("INSERT OR REPLACE INTO kv (key, value, expires) VALUES (?, ?, ?)");
  const take = db.prepare("DELETE FROM kv WHERE key = ? AND expires > ? RETURNING value");
  const extend = db.prepare("UPDATE kv SET expires = ? WHERE key = ? AND expires > ?");
  const remove = db.prepare("DELETE FROM kv WHERE key = ?");
  const purge = db.prepare("DELETE FROM kv WHERE expires <= ?");
  const count = db.prepare("INSERT INTO kv (key, value, expires) VALUES (?, '1', ?) ON CONFLICT (key) DO UPDATE SET value = value + 1 RETURNING value");
  const notes = db.prepare("SELECT id, text, created FROM notes WHERE user = ?");
  const addNote = db.prepare("INSERT INTO notes (user, id, text, created) VALUES (?, ?, ?, ?)");
  const removeNote = db.prepare("DELETE FROM notes WHERE user = ? AND id = ?");
  const value = (row: Record<string, unknown> | undefined) => (row ? String(row.value) : null);
  return {
    get: async (key) => value(get.get(key, now())),
    set: async (key, text, seconds) => {
      purge.run(now());
      set.run(key, text, now() + seconds * 1000);
    },
    take: async (key) => value(take.get(key, now())),
    extend: async (key, seconds) => extend.run(now() + seconds * 1000, key, now()).changes === 1,
    remove: async (key) => void remove.run(key),
    count: async (key, seconds) => {
      purge.run(now());
      return Number(value(count.get(key, now() + seconds * 1000)));
    },
    notes: async (user) => notes.all(user).map((n) => ({ id: String(n.id), text: String(n.text), created: String(n.created) })),
    addNote: async (user, note) => void addNote.run(user, note.id, note.text, note.created),
    removeNote: async (user, id) => removeNote.run(user, id).changes === 1,
    close: () => db.close(),
  };
}

// Talks to Upstash over HTTPS, so there is no client library or open connection.
export function upstashStore(url: string, token: string): Store {
  const send = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetch(url.replace(/\/$/, "") + path, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`Upstash answered HTTP ${res.status}`);
    return res.json();
  };
  const run = async (...command: (string | number)[]) => ((await send("", command)) as { result: unknown }).result;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    get: async (key) => text(await run("GET", key)),
    set: async (key, value, seconds) => void (await run("SET", key, value, "EX", seconds)),
    take: async (key) => text(await run("GETDEL", key)),
    extend: async (key, seconds) => (await run("EXPIRE", key, seconds)) === 1,
    remove: async (key) => void (await run("DEL", key)),
    count: async (key, seconds) => {
      // Start the window and count in one transaction, so a counter always expires.
      const [, total] = (await send("/multi-exec", [["SET", key, 0, "EX", seconds, "NX"], ["INCR", key]])) as { result: unknown }[];
      return Number(total?.result);
    },
    notes: async (user) => ((await run("HVALS", `notes:${user}`)) as string[]).map((n) => JSON.parse(n) as Note),
    addNote: async (user, note) => void (await run("HSET", `notes:${user}`, note.id, JSON.stringify(note))),
    removeNote: async (user, id) => (await run("HDEL", `notes:${user}`, id)) === 1,
  };
}

export function openStore(env: Record<string, string | undefined>): Store {
  // The second pair of names is what Vercel's Upstash integration sets.
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return upstashStore(url, token);
  if (url || token) throw new Error("Set both the Upstash URL and the Upstash token");
  if (env.VERCEL) throw new Error("Vercel has no disk to keep data on. Add Upstash Redis to this project.");
  if (!env.DATA_FILE) throw new Error("Set DATA_FILE, or the Upstash URL and token");
  return sqliteStore(env.DATA_FILE);
}
