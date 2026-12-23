// The tools Claude can use. Replace these three with your own.
//
// What the Connectors Directory looks for in each one:
// - a title people can read, and a description of what it does and when to use it
// - readOnlyHint: true when it changes nothing
// - destructiveHint: true when it changes or deletes existing data
// - an error that says what to fix, in place of "Internal Server Error"
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { Config } from "./config.ts";
import type { Store } from "./store.ts";

const MAX_NOTES = 500;
const MAX_RESULTS = 20;

const note = z.object({ id: z.string(), text: z.string(), created: z.string().describe("When the note was saved, in UTC") });

// Structured data for apps, and the same data as text for the model.
const reply = <T extends Record<string, unknown>>(data: T) => ({ structuredContent: data, content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const problem = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

// Runs for every request. `user` is the person who signed in, so each tool only sees their data.
export function createTools(config: Config, store: Store, user: string): McpServer {
  const server = new McpServer({ name: config.appName, version: "1.0.0", websiteUrl: config.origin });

  server.registerTool(
    "search_notes",
    {
      title: "Search notes",
      description: `Finds the signed-in person's notes that contain a word or phrase, newest first. Returns up to ${MAX_RESULTS} notes with their ids, and how many matched in total. Use it when the person asks what they noted down, or to get the id of a note.`,
      inputSchema: z.object({ query: z.string().trim().min(1).max(200).describe("The word or phrase to look for").meta({ examples: ["meeting"] }) }),
      outputSchema: z.object({ notes: z.array(note), total: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ query }) => {
      const found = (await store.notes(user)).filter((n) => n.text.toLowerCase().includes(query.toLowerCase()));
      found.sort((a, b) => b.created.localeCompare(a.created));
      return reply({ notes: found.slice(0, MAX_RESULTS), total: found.length });
    },
  );

  server.registerTool(
    "save_note",
    {
      title: "Save a note",
      description: "Saves a new note for the signed-in person and returns it with its id. Existing notes stay as they are. Use it when the person asks to save, note down or remember something here.",
      inputSchema: z.object({ text: z.string().trim().min(1).max(2_000).describe("What the note says") }),
      outputSchema: z.object({ note }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ text }) => {
      if ((await store.notes(user)).length >= MAX_NOTES) return problem(`There are already ${MAX_NOTES} notes, which is the limit. Delete one first.`);
      const made = { id: randomUUID(), text, created: new Date().toISOString() };
      await store.addNote(user, made);
      return reply({ note: made });
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description: "Permanently deletes one of the signed-in person's notes. Takes the id that search_notes or save_note returned. Use it when the person asks to delete or remove a note.",
      inputSchema: z.object({ id: z.string().min(1).max(100).describe("The id of the note") }),
      outputSchema: z.object({ deleted: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => ((await store.removeNote(user, id)) ? reply({ deleted: id }) : problem(`There is no note with the id "${id}". Use search_notes to find the right one.`)),
  );

  return server;
}
