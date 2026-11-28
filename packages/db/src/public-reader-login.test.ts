import { sql, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  APP_LOGIN_ROLE,
  asAppLogin,
  createTestDb,
  databaseErrorMessage,
  rowsOf,
  type TestDb,
} from "./testing/pglite";

let db: TestDb;
let close: () => Promise<void>;

beforeAll(async () => {
  const test = await createTestDb();
  db = test.db;
  close = () => test.client.close();
});

afterAll(async () => {
  await close();
});

type Run = (statement: SQL) => Promise<unknown>;

const asPublicReader = <T>(work: (run: Run) => Promise<T>) =>
  asAppLogin(db, () =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local role delegate_public_reader`);
      return work((statement) => tx.execute(statement));
    }),
  );

describe("the app login as the public reader", () => {
  it("may switch to the public reader role but inherits nothing from it", async () => {
    const [membership] = await rowsOf(
      z.object({ can_set: z.boolean(), inherits: z.boolean() }),
      db.execute(
        sql`select pg_has_role(${APP_LOGIN_ROLE}, 'delegate_public_reader', 'SET') as can_set,
                   pg_has_role(${APP_LOGIN_ROLE}, 'delegate_public_reader', 'USAGE') as inherits`,
      ),
    );
    expect(membership).toEqual({ can_set: true, inherits: false });
  });

  it("reads no table and calls the reader functions once switched", async () => {
    const [privileges] = await asPublicReader((run) =>
      rowsOf(
        z.object({ wide: z.boolean(), current: z.string() }),
        run(
          sql`select (has_table_privilege('public.runs', 'SELECT')
                   or has_table_privilege('public.studio_public_links', 'SELECT')
                   or has_table_privilege('public.studio_embeds', 'SELECT')) as wide,
                     current_user as current`,
        ),
      ),
    );
    expect(privileges).toEqual({ wide: false, current: "delegate_public_reader" });
    expect(
      await asPublicReader((run) =>
        rowsOf(z.unknown(), run(sql`select * from resolve_public_link('AbCdEfGhIjKlMnOpQrStUv')`)),
      ),
    ).toEqual([]);
    const refused = await asPublicReader((run) => run(sql`select id from runs`)).then(
      () => "read",
      (error: unknown) => databaseErrorMessage(error),
    );
    expect(refused).toMatch(/permission denied/);
  });
});
