import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { type AppDatabase, createPgliteAppDatabase } from "../../db";
import { createSecretBox } from "../../secrets";
import { type GuestSession, resolveGuest, SESSION_COOKIE, signSession } from "../../session";
import { codeProjectStore } from "../code-store";
import { STUDIO_ON, STUDIO_TEST_SECRET, studioTestDeps, studioTestRequest } from "../testing";
import {
  createAuthClient,
  createStorageClient,
} from "../../../../../../templates/studio/next-fullstack/lib/delegate-data";
import { OWNER_DATA_PARTS, serveProjectData, type OwnerDataParts } from "./owner-api";
import { serveDataApi } from "./rest-api";

let app: AppDatabase;
const box = createSecretBox(randomBytes(32));
const ownerParts: OwnerDataParts = { ...OWNER_DATA_PARTS, box: () => box };
const deps = studioTestDeps(null, null, { app: () => Promise.resolve(app) });
let address = 0;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

interface Owner {
  session: GuestSession;
  cookie: string;
  projectId: string;
}

async function owner(): Promise<Owner> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  const projectId = crypto.randomUUID();
  const created = await codeProjectStore(app, session).createProject({
    id: projectId,
    name: "Notes",
    templateId: "next-fullstack",
  });
  expect(created.ok).toBe(true);
  return {
    session,
    projectId,
    cookie: `${SESSION_COOKIE}=${signSession(session, STUDIO_TEST_SECRET)}`,
  };
}

function ownerCall(
  who: Owner,
  method: string,
  path: string[],
  body?: unknown,
  init: { raw?: Uint8Array<ArrayBuffer>; type?: string; query?: string } = {},
) {
  const suffix = path.length === 0 ? "" : `/${path.join("/")}`;
  return serveProjectData(
    studioTestRequest(`/api/studio/projects/${who.projectId}/data${suffix}${init.query ?? ""}`, {
      method,
      headers: { cookie: who.cookie, "content-type": init.type ?? "application/json" },
      ...(init.raw !== undefined
        ? { body: init.raw }
        : body === undefined
          ? {}
          : { body: JSON.stringify(body) }),
    }),
    who.projectId,
    path,
    deps,
    STUDIO_ON,
    ownerParts,
  );
}

function api(
  path: string[],
  init: {
    method?: string;
    token?: string;
    body?: unknown;
    raw?: Uint8Array<ArrayBuffer>;
    type?: string;
    query?: string;
  } = {},
) {
  address += 1;
  const headers: Record<string, string> = {
    "content-type": init.type ?? "application/json",
    "x-forwarded-for": `203.0.113.${String(address % 250)}`,
  };
  if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;
  return serveDataApi(
    new Request(`http://localhost:3000/api/data/v1/${path.join("/")}${init.query ?? ""}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.raw !== undefined
        ? { body: init.raw }
        : init.body === undefined
          ? {}
          : { body: JSON.stringify(init.body) }),
    }),
    path,
    { app: () => Promise.resolve(app), box: () => box },
    STUDIO_ON,
  );
}

const SessionResponse = z.object({
  user: z.object({ id: z.uuid(), email: z.string() }),
  session: z.object({ token: z.string().startsWith("das_") }),
});

async function signUp(projectId: string, email: string): Promise<{ id: string; token: string }> {
  const response = await api([projectId, "auth", "signup"], {
    method: "POST",
    body: { email, password: "correct horse battery" },
  });
  expect(response.status).toBe(201);
  const body = SessionResponse.parse(await response.json());
  return { id: body.user.id, token: body.session.token };
}

async function dataKey(who: Owner): Promise<string> {
  const response = await ownerCall(who, "POST", ["_keys"], {
    name: "server",
    saveForBuilds: false,
  });
  return z.object({ secret: z.string() }).parse(await response.json()).secret;
}

describe("app users", () => {
  it("signs up, signs in and answers /me; a wrong password gets 401", async () => {
    const who = await owner();
    const created = await signUp(who.projectId, "Ada@Example.test");
    const me = await api([who.projectId, "auth", "me"], { token: created.token });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ user: { id: created.id, email: "ada@example.test" } });

    const signIn = await api([who.projectId, "auth", "signin"], {
      method: "POST",
      body: { email: "ada@example.test", password: "correct horse battery" },
    });
    expect(signIn.status).toBe(200);
    const second = SessionResponse.parse(await signIn.json());
    expect(second.user.id).toBe(created.id);

    const wrong = await api([who.projectId, "auth", "signin"], {
      method: "POST",
      body: { email: "ada@example.test", password: "wrong horse battery" },
    });
    expect(wrong.status).toBe(401);
    const nobody = await api([who.projectId, "auth", "signin"], {
      method: "POST",
      body: { email: "nobody@example.test", password: "correct horse battery" },
    });
    expect(nobody.status).toBe(401);
    expect(
      (
        await api([who.projectId, "auth", "signup"], {
          method: "POST",
          body: { email: "ada@example.test", password: "another password" },
        })
      ).status,
    ).toBe(409);

    expect(
      (
        await api([who.projectId, "auth", "signout"], {
          method: "POST",
          token: second.session.token,
        })
      ).status,
    ).toBe(200);
    expect((await api([who.projectId, "auth", "me"], { token: second.session.token })).status).toBe(
      401,
    );
    const other = await owner();
    expect((await api([other.projectId, "auth", "me"], { token: created.token })).status).toBe(401);

    const listed = await ownerCall(who, "GET", ["_users"]);
    expect(await listed.json()).toMatchObject({
      users: [{ email: "ada@example.test", disabled: false }],
      resetAvailable: false,
    });
    expect((await ownerCall(who, "PATCH", ["_users", created.id], { disabled: true })).status).toBe(
      200,
    );
    expect((await api([who.projectId, "auth", "me"], { token: created.token })).status).toBe(401);
    const disabled = await api([who.projectId, "auth", "signin"], {
      method: "POST",
      body: { email: "ada@example.test", password: "correct horse battery" },
    });
    expect(disabled.status).toBe(403);
  });

  it("keeps user-owned rows to their owner while the project key sees every row", async () => {
    const who = await owner();
    expect(
      (
        await ownerCall(who, "POST", [], {
          name: "notes",
          columns: [{ name: "body", type: "text", required: true }],
        })
      ).status,
    ).toBe(201);
    expect((await ownerCall(who, "PATCH", ["notes"], { ownedRows: true })).status).toBe(200);
    expect(
      (
        await ownerCall(who, "POST", [], {
          name: "shared",
          columns: [{ name: "body", type: "text" }],
        })
      ).status,
    ).toBe(201);
    const ada = await signUp(who.projectId, "ada@example.test");
    const bob = await signUp(who.projectId, "bob@example.test");

    const written = await api([who.projectId, "notes"], {
      method: "POST",
      token: ada.token,
      body: { body: "Ada's note" },
    });
    expect(written.status).toBe(201);
    const note = z
      .object({ row: z.object({ id: z.uuid(), owner_id: z.string() }) })
      .parse(await written.json()).row;
    expect(note.owner_id).toBe(ada.id);
    await api([who.projectId, "notes"], {
      method: "POST",
      token: bob.token,
      body: { body: "Bob's note" },
    });

    const bobs = await api([who.projectId, "notes"], { token: bob.token });
    expect(await bobs.json()).toMatchObject({
      total: 1,
      rows: [{ body: "Bob's note", owner_id: bob.id }],
    });
    expect((await api([who.projectId, "notes", note.id], { token: bob.token })).status).toBe(404);
    expect(
      (
        await api([who.projectId, "notes", note.id], {
          method: "PATCH",
          token: bob.token,
          body: { body: "taken" },
        })
      ).status,
    ).toBe(404);
    expect(
      (await api([who.projectId, "notes", note.id], { method: "DELETE", token: bob.token })).status,
    ).toBe(404);
    expect((await api([who.projectId, "notes", note.id], { token: ada.token })).status).toBe(200);
    expect(
      (
        await api([who.projectId, "shared"], {
          method: "POST",
          token: ada.token,
          body: { body: "x" },
        })
      ).status,
    ).toBe(403);

    const key = await dataKey(who);
    expect(await (await api([who.projectId, "notes"], { token: key })).json()).toMatchObject({
      total: 2,
    });
  });
});

describe("app storage", () => {
  it("uploads then downloads a user-owned file, keeps it from other users and serves public buckets without a key", async () => {
    const who = await owner();
    expect(
      (await ownerCall(who, "POST", ["_buckets"], { name: "avatars", ownedFiles: true })).status,
    ).toBe(201);
    expect(
      (await ownerCall(who, "POST", ["_buckets"], { name: "site", publicRead: true })).status,
    ).toBe(201);
    const ada = await signUp(who.projectId, "ada@example.test");
    const bob = await signUp(who.projectId, "bob@example.test");
    const bytes = new Uint8Array(randomBytes(2048));

    const uploaded = await api([who.projectId, "storage", "avatars"], {
      method: "POST",
      token: ada.token,
      raw: bytes,
      type: "image/png",
      query: "?name=ada.png",
    });
    expect(uploaded.status).toBe(201);
    const file = z
      .object({ file: z.object({ id: z.uuid(), bytes: z.number() }) })
      .parse(await uploaded.json()).file;
    expect(file.bytes).toBe(2048);

    const download = await api([who.projectId, "storage", "avatars", file.id], {
      token: ada.token,
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("image/png");
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
    expect(
      (await api([who.projectId, "storage", "avatars", file.id], { token: bob.token })).status,
    ).toBe(404);
    expect((await api([who.projectId, "storage", "avatars", file.id])).status).toBe(404);
    expect(
      await (await api([who.projectId, "storage", "avatars"], { token: bob.token })).json(),
    ).toEqual({ files: [] });

    const key = await dataKey(who);
    const page = await api([who.projectId, "storage", "site"], {
      method: "POST",
      token: key,
      raw: new TextEncoder().encode("<script>alert(1)</script>"),
      type: "text/html",
      query: "?name=index.html",
    });
    const publicFile = z.object({ file: z.object({ id: z.uuid() }) }).parse(await page.json()).file;
    const anonymous = await api([who.projectId, "storage", "site", publicFile.id]);
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get("content-type")).toBe("application/octet-stream");
    expect(anonymous.headers.get("content-disposition")).toMatch(/^attachment/);

    const owned = await ownerCall(who, "GET", ["_buckets", "avatars", "files"]);
    expect(await owned.json()).toMatchObject({ files: [{ id: file.id, ownerId: ada.id }] });
  });

  it("refuses a file over the per-file limit", async () => {
    const who = await owner();
    await ownerCall(who, "POST", ["_buckets"], { name: "docs" });
    const key = await dataKey(who);
    const large = await api([who.projectId, "storage", "docs"], {
      method: "POST",
      token: key,
      raw: new Uint8Array(5_242_881),
      type: "application/pdf",
      query: "?name=big.pdf",
    });
    expect(large.status).toBe(413);
    const usage = await ownerCall(who, "GET", ["_buckets"]);
    expect(await usage.json()).toMatchObject({ usage: { files: 0, bytes: 0, limit: 26_214_400 } });
  });
});

describe("the generated app's typed clients", () => {
  it("sign a user up, write their own rows and store their files through the Data API", async () => {
    const who = await owner();
    await ownerCall(who, "POST", [], {
      name: "todos",
      columns: [{ name: "title", type: "text", required: true }],
    });
    await ownerCall(who, "PATCH", ["todos"], { ownedRows: true });
    await ownerCall(who, "POST", ["_buckets"], { name: "uploads", ownedFiles: true });
    const fetchApi: typeof fetch = (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname.replace(/^\/api\/data\/v1\//, "").split("/");
      return serveDataApi(
        request,
        path,
        { app: () => Promise.resolve(app), box: () => box },
        STUDIO_ON,
      );
    };
    const url = `http://localhost:3000/api/data/v1/${who.projectId}`;
    const auth = createAuthClient({ url, fetch: fetchApi });
    const { user, session } = await auth.signUp("grace@example.test", "a long passphrase");
    expect((await auth.me(session.token))?.email).toBe("grace@example.test");
    await expect(auth.signIn("grace@example.test", "not the passphrase")).rejects.toMatchObject({
      status: 401,
    });
    const mine = auth.forUser(session.token);
    const todo = await mine.insert("todos", { title: "Buy milk" });
    expect(todo.owner_id).toBe(user.id);
    expect((await mine.list("todos")).total).toBe(1);
    const storage = createStorageClient({ url, token: session.token, fetch: fetchApi });
    const stored = await storage.upload(
      "uploads",
      "note.txt",
      new TextEncoder().encode("hello"),
      "text/plain",
    );
    expect(
      new TextDecoder().decode((await storage.download("uploads", stored.id)) ?? new Uint8Array()),
    ).toBe("hello");
    await auth.signOut(session.token);
    expect(await auth.me(session.token)).toBeNull();
  });
});
