import { Hono } from "hono";

import { notes } from "./routes/notes.js";

export const app = new Hono();

app.get("/", (c) => c.json({ name: "Notes API", routes: ["GET /api/notes", "POST /api/notes"] }));
app.route("/api/notes", notes);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((error, c) => c.json({ error: error.message.slice(0, 200) }, 500));
