import { auth } from "../lib/auth";
import { dataClient } from "../lib/delegate-data";
import { itemSummary, type Item } from "../lib/features/items";

export const dynamic = "force-dynamic";

async function recentItems(): Promise<Item[]> {
  try {
    const page = await dataClient().list("items", { sort: "-created_at", limit: 20 });
    return page.rows.map((row) => ({
      id: row.id,
      title: typeof row.title === "string" ? row.title : "Untitled",
      body: typeof row.body === "string" ? row.body : "",
    }));
  } catch {
    return [];
  }
}

export default async function Page() {
  const session = await auth();
  const rows = await recentItems();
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
