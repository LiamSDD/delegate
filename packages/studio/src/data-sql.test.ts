import { describe, expect, it } from "vitest";

import { checkReadOnlySql } from "./data-sql";

const TABLES = ["orders", "customers"];

function refused(sql: string): string {
  const checked = checkReadOnlySql(sql, TABLES);
  if (checked.ok) throw new Error(`expected a refusal for: ${sql}`);
  return checked.message;
}

describe("project query check", () => {
  it("accepts read queries over the project's tables and names the tables they use", () => {
    const checked = checkReadOnlySql(
      `with recent(id, total) as (select id, total from orders where created_at > now() - interval '7 days')
       select c.name, count(*) as n, sum(r.total)::numeric as spent,
              rank() over (partition by c.name order by sum(r.total) desc)
       from recent r join customers c on c.id = r.id
       where c.name ilike '%a%' and exists (select 1 from orders o where o.id = r.id)
       group by c.name order by n desc limit 20; -- top customers`,
      TABLES,
    );
    expect(checked).toMatchObject({ ok: true, tables: ["customers", "orders"] });
    if (checked.ok) expect(checked.sql.endsWith("limit 20")).toBe(true);
    expect(
      checkReadOnlySql(
        "select extract(year from created_at), coalesce(note, '') from orders",
        TABLES,
      ),
    ).toMatchObject({ ok: true });
  });

  it("refuses anything but one read statement", () => {
    expect(refused("delete from orders")).toMatch(/start with SELECT or WITH/);
    expect(refused("select 1 from orders; drop table orders")).toMatch(/one query at a time/);
    expect(refused("select * from orders into backup")).toMatch(/into/);
    expect(refused("select * from orders where id = $1")).toMatch(/\$/);
    expect(refused("select $$x$$ from orders")).toMatch(/\$/);
    expect(refused("select 1 from orders) q union (select 2")).toMatch(/parenthesis/);
    expect(refused("select (1 from orders")).toMatch(/not closed/);
    expect(refused("select 1 /* open")).toMatch(/comment/);
  });

  it("refuses functions, casts and names that reach outside the project", () => {
    expect(refused("select set_config('role', 'x', false) from orders")).toMatch(/set_config/);
    expect(refused("select \"set_config\"('a', 'b', true) from orders")).toMatch(/set_config/);
    expect(refused("select pg_sleep(10) from orders")).toMatch(/pg_sleep/);
    expect(refused("select pg_catalog.count(*) from orders")).toMatch(/pg_catalog/);
    expect(refused("select public.lower(note) from orders")).toMatch(/schema/);
    expect(refused("select * from orders, pg_class")).toMatch(/pg_class/);
    expect(refused("select * from information_schema.tables, orders")).toMatch(
      /information_schema/,
    );
    expect(refused("select 'orders'::regclass from orders")).toMatch(/Casts|regclass/);
    expect(refused("select cast('x' as regclass) from orders")).toMatch(/regclass/);
    expect(refused("select current_user from orders")).toMatch(/current_user/);
    expect(refused("select pg_advisory_lock(1) from orders")).toMatch(/pg_advisory_lock/);
    expect(refused("select repeat('x', 1000000000) from orders")).toMatch(/repeat/);
    expect(refused('select * from U&"\\0070g_class", orders')).toMatch(/Unicode/);
    expect(refused("select E'\\x41' from orders")).toMatch(/Prefixed/);
    expect(refused("select 1")).toMatch(/tables/);
  });
});
