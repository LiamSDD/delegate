import { serve } from "@hono/node-server";
import { Hono } from "hono";

import { app } from "./src/app.js";

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const root = new Hono();

root.get("/api/health", (c) => c.json({ ok: true }));
root.route("/", app);

serve({ fetch: root.fetch, port, hostname: "0.0.0.0" }, (info) => {
  console.log(`Listening on port ${String(info.port)}`);
});
