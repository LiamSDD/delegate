import { describe, expect, it } from "vitest";

import { app } from "../src/app.js";
import { createNoteStore } from "../src/store.js";

describe("notes API", () => {
  it("adds a note and lists it", async () => {
    const created = await app.request("/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Buy milk" }),
    });
    expect(created.status).toBe(201);
    const listed = await app.request("/api/notes");
    const body = (await listed.json()) as { notes: { text: string }[] };
    expect(body.notes.map((note) => note.text)).toContain("Buy milk");
  });

  it("refuses an empty note and answers 404 for an unknown route", async () => {
    const refused = await app.request("/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "  " }),
    });
    expect(refused.status).toBe(400);
    expect((await app.request("/nowhere")).status).toBe(404);
  });

  it("numbers notes in order and removes one", () => {
    const store = createNoteStore(() => new Date("2026-01-01T00:00:00Z"));
    const first = store.add("one");
    store.add("two");
    expect(store.remove(first.id)).toBe(true);
    expect(store.list().map((note) => note.text)).toEqual(["two"]);
  });
});
