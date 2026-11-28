import { desc } from "drizzle-orm";

import { db } from "../db/client";
import { items } from "../db/schema";
import { auth } from "../lib/auth";
import { itemSummary } from "../lib/features/items";

export const dynamic = "force-dynamic";

export default async function Page() {
  const session = await auth();
  const database = await db();
  const rows = await database.select().from(items).orderBy(desc(items.createdAt)).limit(20);
  return (
    <main className="page">
      <p className="eyebrow">Starter project</p>
      <h1>{session?.user?.email ? `Signed in as ${session.user.email}` : "Welcome"}</h1>
      <p className="lede">{itemSummary(rows)}</p>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <strong>{row.title}</strong> {row.body}
          </li>
        ))}
      </ul>
      <p>
        <a href="/api/auth/signin">Sign in</a>
      </p>
      <form action="/api/checkout" method="post">
        <button type="submit">Check out</button>
      </form>
    </main>
  );
}
