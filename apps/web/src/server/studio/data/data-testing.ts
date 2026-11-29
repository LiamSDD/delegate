import type { CodeTemplateId } from "@delegate/studio";
import { expect } from "vitest";
import { z } from "zod";

import type { AppDatabase } from "../../db";
import type { SecretBox } from "../../secrets";
import { type GuestSession, resolveGuest, SESSION_COOKIE, signSession } from "../../session";
import { codeProjectStore } from "../code-store";
import { STUDIO_ON, STUDIO_TEST_SECRET, studioTestDeps, studioTestRequest } from "../testing";
import { OWNER_DATA_PARTS, serveProjectData, type OwnerDataParts } from "./owner-api";
import { serveDataApi, type DataApiDeps } from "./rest-api";

export interface DataOwner {
  session: GuestSession;
  cookie: string;
  projectId: string;
}

export interface ApiInit {
  method?: string;
  token?: string;
  body?: unknown;
  raw?: Uint8Array<ArrayBuffer>;
  type?: string;
  query?: string;
  origin?: string;
  address?: string;
  headers?: Record<string, string>;
}

const SessionResponse = z.object({
  user: z.object({ id: z.uuid(), email: z.string() }),
  session: z.object({ token: z.string().startsWith("das_") }),
});

export function dataHarness(
  app: () => AppDatabase,
  box: SecretBox,
  options: {
    addressHeader: string;
    env?: Record<string, string | undefined>;
    api?: Partial<DataApiDeps>;
  },
) {
  const env = options.env ?? STUDIO_ON;
  const ownerParts: OwnerDataParts = {
    ...OWNER_DATA_PARTS,
    box: () => box,
    keepAlive: () => undefined,
  };
  const deps = studioTestDeps(null, null, { app: () => Promise.resolve(app()) });
  let address = 0;

  async function owner(templateId: CodeTemplateId = "next-fullstack"): Promise<DataOwner> {
    const { session } = await resolveGuest(app(), undefined, STUDIO_TEST_SECRET);
    const projectId = crypto.randomUUID();
    const created = await codeProjectStore(app(), session).createProject({
      id: projectId,
      name: "Tasks",
      templateId,
    });
    expect(created.ok).toBe(true);
    return {
      session,
      projectId,
      cookie: `${SESSION_COOKIE}=${signSession(session, STUDIO_TEST_SECRET)}`,
    };
  }

  function ownerCall(
    who: DataOwner,
    method: string,
    path: string[],
    body?: unknown,
    init: { query?: string; raw?: Uint8Array<ArrayBuffer>; type?: string } = {},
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
      env,
      ownerParts,
    );
  }

  function api(path: string[], init: ApiInit = {}) {
    address += 1;
    const headers: Record<string, string> = {
      "content-type": init.type ?? "application/json",
      [options.addressHeader]: init.address ?? `203.0.113.${String(address % 250)}`,
      ...init.headers,
    };
    if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;
    if (init.origin !== undefined) headers.origin = init.origin;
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
      { app: () => Promise.resolve(app()), box: () => box, ...options.api },
      env,
    );
  }

  async function createKey(
    who: DataOwner,
    body: Record<string, unknown> = { name: "app", saveForBuilds: true },
  ): Promise<{ secret: string; id: string }> {
    const response = await ownerCall(who, "POST", ["_keys"], body);
    expect(response.status).toBe(201);
    const parsed = z
      .object({ secret: z.string(), key: z.object({ id: z.uuid() }) })
      .parse(await response.json());
    return { secret: parsed.secret, id: parsed.key.id };
  }

  async function signUp(
    projectId: string,
    email: string,
    init: ApiInit = {},
  ): Promise<{ id: string; token: string }> {
    const response = await api([projectId, "auth", "signup"], {
      ...init,
      method: "POST",
      body: { email, password: "correct horse battery" },
    });
    expect(response.status).toBe(201);
    const parsed = SessionResponse.parse(await response.json());
    return { id: parsed.user.id, token: parsed.session.token };
  }

  return { owner, ownerCall, api, createKey, signUp, deps, ownerParts };
}
