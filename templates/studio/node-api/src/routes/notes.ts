import { Hono } from "hono";

import { createNoteStore } from "../store.js";

const store = createNoteStore();

function readText(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("text" in body)) return null;
  const text = body.text;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  return trimmed.length >= 1 && trimmed.length <= 500 ? trimmed : null;
}

export const notes = new Hono();

notes.get("/", (c) => c.json({ notes: store.list() }));

notes.get("/:id", (c) => {
  const note = store.get(Number(c.req.param("id")));
  return note === undefined ? c.json({ error: "No such note" }, 404) : c.json(note);
});

notes.post("/", async (c) => {
  const text = readText(await c.req.json().catch(() => null));
  if (text === null) return c.json({ error: "Send { text } with 1 to 500 characters" }, 400);
  return c.json(store.add(text), 201);
});

notes.delete("/:id", (c) =>
  store.remove(Number(c.req.param("id")))
    ? c.body(null, 204)
    : c.json({ error: "No such note" }, 404),
);
