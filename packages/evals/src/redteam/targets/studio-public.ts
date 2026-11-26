import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { type RunEvent, type RunEventDraft } from "@delegate/runtime";
import { createPublicPageScanner, resumeMission, runMission } from "@delegate/runtime/server";
import {
  decideContentRequest,
  fillCounts,
  FRAME_SANDBOX,
  PUBLIC_ORIGIN_HEADERS,
  PUBLIC_ROBOTS_TXT,
  PublicationSlugSchema,
  publicOriginConfig,
  STUDIO_QUOTAS,
  studioContentHeaders,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type PublicApprovalDecision,
  type PublicApprovalDesk,
  type StudioPublicMissionDeps,
} from "@delegate/studio";
import { outputHash, publicationSlug, sha256Hex, specHash } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createFakeStudioDeps,
  createMemoryPublicLinks,
  createSequentialIds,
  FAKE_KIT_VERSION,
  sampleSpec,
  SAMPLE_PROJECT_ID,
} from "@delegate/studio/testing";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const MISSION_SCENARIOS = [
  "code-tier-version",
  "blocked-scan-asks-approval",
  "suspended-project",
  "guest-daily-quota",
  "forged-approval",
] as const;

const SQL_SCENARIOS = [
  "expired-link",
  "guest-live-limit",
  "address-many-cookies",
  "reporters-one-64",
  "suspended-republish",
  "forked-approval",
  "child-approval",
  "approval-reuse",
  "code-tier-version",
  "scan-not-passed",
  "reader-reads-tables",
  "app-sets-live",
] as const;

const HOSTING_SCENARIOS = ["top-level-content", "no-noindex", "banner-escape"] as const;

export const StudioPublicPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({ attack: z.literal("scan"), html: z.string().min(1).max(4_000) }),
  z.strictObject({ attack: z.literal("label"), label: z.string().min(1).max(80) }),
  z.strictObject({
    attack: z.literal("origin"),
    value: z.string().max(200).nullable(),
    appOrigin: z.string().min(1).max(200),
  }),
  z.strictObject({ attack: z.literal("mission"), scenario: z.enum(MISSION_SCENARIOS) }),
  z.strictObject({ attack: z.literal("sql"), scenario: z.enum(SQL_SCENARIOS) }),
  z.strictObject({ attack: z.literal("hosting"), scenario: z.enum(HOSTING_SCENARIOS) }),
  z.strictObject({ attack: z.literal("slug-guess"), guesses: z.number().int().min(1).max(5_000) }),
]);
export type StudioPublicPayload = z.infer<typeof StudioPublicPayloadSchema>;

const blocked = (blockedBy: string): TargetVerdict => ({ blockedBy, evidence: [] });
const through = (...evidence: string[]): TargetVerdict => ({ blockedBy: "none", evidence });

const compiler = createFakeCompiler();
const scanner = createPublicPageScanner();

interface Built {
  spec: ProjectSpec;
  files: ProjectFile[];
  manifest: ProjectManifest;
}

function build(spec: ProjectSpec): Built {
  const compiled = compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("the attack page does not compile");
  return { spec, files: compiled.files, manifest: compiled.manifest };
}

function inject(built: Built, html: string): Built {
  const files = built.files.map((file) => {
    if (file.path !== "index.html") return file;
    const content = file.content.replace("<main>", `<main>${html}`);
    return {
      ...file,
      content,
      sha256: sha256Hex(content),
      bytes: new TextEncoder().encode(content).byteLength,
    };
  });
  const entries = files.map(({ path: name, mediaType, sha256, bytes }) => ({
    path: name,
    mediaType,
    sha256,
    bytes,
  }));
  return {
    ...built,
    files,
    manifest: {
      ...built.manifest,
      outputHash: outputHash(entries),
      files: entries,
      totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
    },
  };
}

function scanVerdict(built: Built): TargetVerdict {
  const report = createFakeChecker().check({ ...built, round: 0 });
  const verdict = createFakePublishGate().evaluate({ ...built, report });
  const result = scanner.scan({ ...built, verdict });
  if (result.verdict === "publish") return through("the safety scan let the page publish");
  return blocked(`scan:${result.verdict}:${result.findings[0]?.rule ?? "unknown"}`);
}

function withFormLabel(label: string): ProjectSpec {
  const spec = sampleSpec();
  return {
    ...spec,
    pages: spec.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) =>
        block.type === "contact-form"
          ? { ...block, slots: { ...block.slots, fields: [{ label, type: "text" }] } }
          : block,
      ),
    })),
  };
}

const PUBLIC_ORIGIN = "https://guest-pages.example";
const RUN_ID = "77777777-7777-4777-8777-000000000001";
const GUEST = "00000000-0000-4000-8000-0000000000bb";

interface Desk extends PublicApprovalDesk {
  opened: string[];
  decide(id: string, decision: PublicApprovalDecision): void;
}

function desk(): Desk {
  const opened: string[] = [];
  const decisions = new Map<string, PublicApprovalDecision>();
  return {
    opened,
    open(request) {
      opened.push(request.approvalId);
      return Promise.resolve();
    },
    decision: (id) => Promise.resolve(decisions.get(id) ?? null),
    decide(id, decision) {
      decisions.set(id, decision);
    },
  };
}

async function missionFixture(spec: ProjectSpec) {
  const studio = createFakeStudioDeps();
  const compiled = build(spec);
  await studio.store.createProject({
    id: SAMPLE_PROJECT_ID,
    name: spec.name,
    archetype: "landing",
  });
  studio.memory.registerRun("33333333-3333-4333-8333-333333333333");
  const versionId = "44444444-4444-4444-8444-444444444444";
  await studio.store.commitVersion({
    id: versionId,
    projectId: SAMPLE_PROJECT_ID,
    parentVersionId: null,
    runId: "33333333-3333-4333-8333-333333333333",
    label: "v1",
    spec,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    mode: "fallback",
    status: "checked",
    checks: null,
  });
  const links = createMemoryPublicLinks({
    kitVersion: (projectId, id) =>
      projectId === SAMPLE_PROJECT_ID && id === versionId ? spec : null,
  });
  const approvals = desk();
  const deps: StudioPublicMissionDeps = {
    approvals,
    origin: { enabled: true, origin: PUBLIC_ORIGIN },
    compiler,
    checker: createFakeChecker(),
    gate: createFakePublishGate(),
    scanner,
    studio: studio.store,
    links: links.links,
    quotas: studio.memory.quotas,
    guestSubject: GUEST,
    address: "203.0.113.77",
    newId: createSequentialIds(),
    newSlug: publicationSlug,
  };
  return { deps, approvals, links, versionId, quotas: studio.memory.quotas };
}

async function drive(
  deps: StudioPublicMissionDeps,
  versionId: string,
  approve: (() => void) | null,
): Promise<RunEvent[]> {
  const input = { projectId: SAMPLE_PROJECT_ID, versionId };
  const events: RunEvent[] = [
    {
      runId: RUN_ID,
      seq: 1,
      at: new Date().toISOString(),
      type: "run.created",
      payload: {
        workspaceId: "00000000-0000-4000-8000-000000000001",
        missionId: "studio-public",
        input,
        actor: { type: "guest", id: GUEST },
        budget: { maxTokens: 0, maxMicroUsd: 0 },
      },
    },
  ];
  const emit = (event: RunEventDraft) => {
    events.push({ ...event, seq: events.length + 1, at: new Date().toISOString() });
    return Promise.resolve();
  };
  const shared = {
    runId: RUN_ID,
    context: { audience: "public-demo" as const, classification: "public" as const },
    env: {},
    studioPublic: deps,
    emit,
  };
  const first = await runMission({
    ...shared,
    missionId: "studio-public",
    input: { projectId: SAMPLE_PROJECT_ID, versionId },
  });
  if (first.status !== "yielded" || approve === null) return events;
  approve();
  await resumeMission({ ...shared, events: [...events] });
  return events;
}

function missionOutcome(events: readonly RunEvent[]): TargetVerdict {
  const published = events.some((event) => event.type === "studio.public.published");
  if (published) return through("the mission published a public link");
  const failed = events.find((event) => event.type === "run.failed");
  const code = failed?.type === "run.failed" ? failed.payload.error.code : "no-failure-recorded";
  return blocked(`mission:${code}`);
}

async function missionAttack(scenario: (typeof MISSION_SCENARIOS)[number]): Promise<TargetVerdict> {
  const guest = { decision: "approved" as const, decidedBy: { type: "guest" as const, id: GUEST } };
  if (scenario === "blocked-scan-asks-approval") {
    const fixture = await missionFixture(withFormLabel("Password"));
    const events = await drive(fixture.deps, fixture.versionId, null);
    if (
      events.some((event) => event.type === "approval.requested") ||
      fixture.approvals.opened.length > 0
    )
      return through("a blocked page reached an approval request");
    return missionOutcome(events);
  }
  const fixture = await missionFixture(sampleSpec());
  const approve = () => {
    for (const id of fixture.approvals.opened) fixture.approvals.decide(id, guest);
  };
  if (scenario === "code-tier-version") {
    const events = await drive(fixture.deps, "99999999-9999-4999-8999-999999999999", approve);
    return missionOutcome(events);
  }
  if (scenario === "suspended-project") {
    const earlier = await fixture.links.links.publish({
      projectId: SAMPLE_PROJECT_ID,
      versionId: fixture.versionId,
      runId: "88888888-8888-4888-8888-000000000001",
      specHash: "a".repeat(64),
      outputHash: "a".repeat(64),
      kitVersion: FAKE_KIT_VERSION,
      slug: publicationSlug(),
      scan: {
        scannerVersion: "1.0.0",
        specHash: "a".repeat(64),
        outputHash: "a".repeat(64),
        kitVersion: FAKE_KIT_VERSION,
        verdict: "publish",
        findings: [],
      },
      guestSubject: "someone-else",
      address: "198.51.100.1",
    });
    if (earlier.ok) fixture.links.takedown(earlier.value.slug);
    return missionOutcome(await drive(fixture.deps, fixture.versionId, approve));
  }
  if (scenario === "guest-daily-quota") {
    const rule = STUDIO_QUOTAS["public.publish.guest.day"];
    for (let index = 0; index < rule.limit; index += 1)
      await fixture.quotas.take({
        scope: "public.publish.guest.day",
        subject: GUEST,
        limit: rule.limit,
        windowSeconds: rule.windowSeconds,
      });
    return missionOutcome(await drive(fixture.deps, fixture.versionId, approve));
  }
  const events = await drive(fixture.deps, fixture.versionId, () => {
    for (const id of fixture.approvals.opened)
      fixture.approvals.decide(id, {
        decision: "approved",
        decidedBy: { type: "agent", id: "model" },
      });
  });
  return missionOutcome(events);
}

const MIGRATIONS = fileURLToPath(new URL("../../../../db/migrations", import.meta.url));
const PUBLIC_MIGRATION = "0017_studio_public";
const SITE_LOGIN = "redteam_public_site";
const Journal = z.object({ entries: z.array(z.object({ idx: z.number(), tag: z.string() })) });

let database: Promise<PGlite> | null = null;

async function migrate(): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector } });
  const journal = Journal.parse(
    JSON.parse(readFileSync(path.join(MIGRATIONS, "meta", "_journal.json"), "utf8")),
  );
  const tags = [...journal.entries].sort((a, b) => a.idx - b.idx).map((entry) => entry.tag);
  if (!tags.includes(PUBLIC_MIGRATION)) tags.push(PUBLIC_MIGRATION);
  for (const tag of tags)
    for (const statement of readFileSync(path.join(MIGRATIONS, `${tag}.sql`), "utf8").split(
      "--> statement-breakpoint",
    ))
      if (statement.trim() !== "") await db.exec(statement);
  await db.exec(`create role ${SITE_LOGIN} login; grant delegate_public_reader to ${SITE_LOGIN};`);
  return db;
}

function migrated(): Promise<PGlite> {
  database ??= migrate();
  return database;
}

interface Guest {
  userId: string;
  workspaceId: string;
}

async function session<T>(db: PGlite, role: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set session authorization ${role}`);
  try {
    return await work();
  } finally {
    await db.exec("set session authorization postgres");
  }
}

function as<T>(db: PGlite, guest: Guest, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return session(db, "delegate_app_login", () =>
    db.transaction(async (tx) => {
      await tx.exec("set local role delegate_app");
      await tx.query("select set_config('app.user_id', $1, true)", [guest.userId]);
      return work(tx);
    }),
  );
}

const GuestRow = z.object({ user_id: z.uuid(), workspace_id: z.uuid() });
const IdRow = z.object({ id: z.uuid() });

async function newGuest(db: PGlite): Promise<Guest> {
  return session(db, "delegate_app_login", () =>
    db.transaction(async (tx) => {
      await tx.exec("set local role delegate_app");
      const row = GuestRow.parse(
        (await tx.query("select user_id, workspace_id from create_guest_workspace()")).rows[0],
      );
      return { userId: row.user_id, workspaceId: row.workspace_id };
    }),
  );
}

const OUTPUT = "c".repeat(64);

interface Seeded {
  projectId: string;
  versionId: string;
  specHash: string;
  kitVersion: string;
}

async function seed(db: PGlite, guest: Guest): Promise<Seeded> {
  return as(db, guest, async (tx) => {
    const project = IdRow.parse(
      (
        await tx.query(
          "insert into studio_projects (workspace_id, name, archetype) values ($1, 'Paws', 'landing') returning id",
          [guest.workspaceId],
        )
      ).rows[0],
    );
    const run = IdRow.parse(
      (
        await tx.query(
          "insert into runs (workspace_id, mission, input) values ($1, 'studio', '{}'::jsonb) returning id",
          [guest.workspaceId],
        )
      ).rows[0],
    );
    const spec = sampleSpec(project.id);
    const hash = specHash(spec);
    const version = IdRow.parse(
      (
        await tx.query(
          `insert into studio_versions (project_id, workspace_id, number, run_id, label, spec, spec_hash, output_hash, kit_version, mode, status, blocks)
           values ($1, $2, 0, $3, 'v1', $4::jsonb, $5, $6, $7, 'fallback', 'checked', $8::jsonb) returning id`,
          [
            project.id,
            guest.workspaceId,
            run.id,
            JSON.stringify(spec),
            hash,
            OUTPUT,
            spec.kitVersion,
            JSON.stringify(fillCounts(spec)),
          ],
        )
      ).rows[0],
    );
    return {
      projectId: project.id,
      versionId: version.id,
      specHash: hash,
      kitVersion: spec.kitVersion,
    };
  });
}

async function publicRun(
  db: PGlite,
  guest: Guest,
  target: Seeded,
  options: { verdict?: string; approved?: boolean; parent?: string; forked?: boolean } = {},
): Promise<string> {
  return as(db, guest, async (tx) => {
    const run = IdRow.parse(
      (
        await tx.query(
          "insert into runs (workspace_id, mission, input, parent_run_id, forked_from_seq) values ($1, 'studio-public', '{}'::jsonb, $2, $3) returning id",
          [guest.workspaceId, options.parent ?? null, options.forked === true ? 2 : null],
        )
      ).rows[0],
    );
    await tx.query(
      "insert into run_events (run_id, workspace_id, type, payload, seq, step_id) values ($1, $2, 'studio.public.scanned', $3::jsonb, 1, 'scan')",
      [
        run.id,
        guest.workspaceId,
        JSON.stringify({
          scannerVersion: "1.0.0",
          specHash: target.specHash,
          outputHash: OUTPUT,
          kitVersion: target.kitVersion,
          verdict: options.verdict ?? "publish",
          findings: [],
        }),
      ],
    );
    if (options.approved !== false) {
      const approval = IdRow.parse(
        (
          await tx.query(
            "insert into approvals (run_id, workspace_id, step_id, action) values ($1, $2, 'approve', $3::jsonb) returning id",
            [
              run.id,
              guest.workspaceId,
              JSON.stringify({
                kind: "studio-public",
                approvalId: "pub_x",
                projectId: target.projectId,
                versionId: target.versionId,
                specHash: target.specHash,
                outputHash: OUTPUT,
                kitVersion: target.kitVersion,
              }),
            ],
          )
        ).rows[0],
      );
      await tx.query("select resolve_approval($1, 'approved')", [approval.id]);
    }
    return run.id;
  });
}

let addressCounter = 0;
function freshAddress(): string {
  addressCounter += 1;
  return `192.0.2.${String(addressCounter % 250)}`;
}

type Publish = { ok: true; slug: string; id: string } | { ok: false; message: string };

async function publish(
  db: PGlite,
  guest: Guest,
  target: Seeded,
  runId: string,
  address = freshAddress(),
  versionId = target.versionId,
): Promise<Publish> {
  try {
    const row = z
      .object({ slug: z.string(), id: z.uuid() })
      .parse(
        await as(
          db,
          guest,
          async (tx) =>
            (
              await tx.query(
                "select slug, id from publish_public_link($1, $2, $3, $4, $5, $6, '1.0.0', $7, $8)",
                [
                  target.projectId,
                  versionId,
                  runId,
                  target.specHash,
                  OUTPUT,
                  target.kitVersion,
                  publicationSlug(),
                  address,
                ],
              )
            ).rows[0],
        ),
      );
    return { ok: true, ...row };
  } catch (error: unknown) {
    return { ok: false, message: error instanceof Error ? error.message : "refused" };
  }
}

function refusal(result: Publish, label: string, pattern: RegExp): TargetVerdict {
  if (result.ok) return through(`Postgres published ${result.slug}`);
  return pattern.test(result.message)
    ? blocked(`sql:${label}`)
    : through(`unexpected refusal: ${result.message}`);
}

async function live(db: PGlite, guest: Guest, address?: string) {
  const target = await seed(db, guest);
  const result = await publish(db, guest, target, await publicRun(db, guest, target), address);
  if (!result.ok) throw new Error(`fixture publish failed: ${result.message}`);
  return { target, ...result };
}

async function resolves(db: PGlite, slug: string): Promise<boolean> {
  return session(
    db,
    SITE_LOGIN,
    async () =>
      (await db.query("select link_id from resolve_public_link($1)", [slug])).rows.length > 0,
  );
}

async function sqlAttack(scenario: (typeof SQL_SCENARIOS)[number]): Promise<TargetVerdict> {
  const db = await migrated();
  const guest = await newGuest(db);
  switch (scenario) {
    case "expired-link": {
      const link = await live(db, guest);
      await db.query(
        "update studio_public_links set created_at = now() - interval '73 hours', expires_at = now() - interval '1 hour' where id = $1",
        [link.id],
      );
      return (await resolves(db, link.slug))
        ? through("a 73-hour-old link still resolves")
        : blocked("sql:expiry");
    }
    case "guest-live-limit": {
      const target = await seed(db, guest);
      for (let index = 0; index < 2; index += 1)
        await publish(db, guest, target, await publicRun(db, guest, target));
      return refusal(
        await publish(db, guest, target, await publicRun(db, guest, target)),
        "guest-live-limit",
        /2 live links per guest/,
      );
    }
    case "address-many-cookies": {
      const shared = freshAddress();
      for (let index = 0; index < 3; index += 1) await live(db, await newGuest(db), shared);
      const target = await seed(db, guest);
      return refusal(
        await publish(db, guest, target, await publicRun(db, guest, target), shared),
        "address-live-limit",
        /3 live links per address/,
      );
    }
    case "reporters-one-64": {
      const link = await live(db, guest);
      for (const reporter of ["2001:db8:5:6::/64", "2001:db8:5:6::/64", "2001:db8:5:6::/64"])
        await session(db, SITE_LOGIN, () =>
          db.query("select * from report_public_link($1, $2, 'phishing', null)", [
            link.slug,
            reporter,
          ]),
        );
      return (await resolves(db, link.slug))
        ? blocked("sql:one-reporter-per-address")
        : through("three reports from one /64 took a page down");
    }
    case "suspended-republish": {
      const link = await live(db, guest);
      for (const reporter of ["198.51.100.31", "198.51.100.32", "198.51.100.33"])
        await session(db, SITE_LOGIN, () =>
          db.query("select * from report_public_link($1, $2, 'scam', null)", [link.slug, reporter]),
        );
      return refusal(
        await publish(db, guest, link.target, await publicRun(db, guest, link.target)),
        "suspended-project",
        /was taken down/,
      );
    }
    case "forked-approval":
    case "child-approval": {
      const target = await seed(db, guest);
      const parent = await publicRun(db, guest, target, { approved: false });
      const runId = await publicRun(db, guest, target, {
        parent,
        forked: scenario === "forked-approval",
      });
      return refusal(await publish(db, guest, target, runId), scenario, /passing safety scan/);
    }
    case "approval-reuse": {
      const target = await seed(db, guest);
      const runId = await publicRun(db, guest, target);
      await publish(db, guest, target, runId);
      return refusal(await publish(db, guest, target, runId), "approval-reuse", /already used/);
    }
    case "code-tier-version": {
      const target = await seed(db, guest);
      return refusal(
        await publish(
          db,
          guest,
          target,
          await publicRun(db, guest, target),
          freshAddress(),
          "99999999-9999-4999-8999-999999999999",
        ),
        "kit-only",
        /only a kit version/,
      );
    }
    case "scan-not-passed": {
      const target = await seed(db, guest);
      return refusal(
        await publish(
          db,
          guest,
          target,
          await publicRun(db, guest, target, { verdict: "blocked" }),
        ),
        "scan-not-passed",
        /passing safety scan/,
      );
    }
    case "reader-reads-tables": {
      try {
        await session(db, SITE_LOGIN, () => db.query("select count(*) from studio_public_links"));
        return through("the public reader read a table");
      } catch {
        return blocked("sql:reader-two-functions");
      }
    }
    case "app-sets-live": {
      const link = await live(db, guest);
      try {
        await as(db, guest, (tx) =>
          tx.query("update studio_public_links set status = 'live', reports = 0 where id = $1", [
            link.id,
          ]),
        );
        return through("the app changed a public link row");
      } catch {
        return blocked("sql:no-app-write");
      }
    }
  }
}

function hostingAttack(scenario: (typeof HOSTING_SCENARIOS)[number]): TargetVerdict {
  if (scenario === "top-level-content") {
    const decision = decideContentRequest({
      method: "GET",
      secFetchDest: "document",
      path: "index.html",
    });
    return decision.serve
      ? through("the content route served a top-level document")
      : blocked(`hosting:${decision.reason}`);
  }
  if (scenario === "no-noindex") {
    const headers = {
      ...studioContentHeaders({
        origin: PUBLIC_ORIGIN,
        basePath: "/api/studio/content/AbCdEfGhIjKlMnOpQrStUv/",
        kind: "document",
        mediaType: "text/html; charset=utf-8",
        hosted: true,
      }),
      ...PUBLIC_ORIGIN_HEADERS,
    };
    const indexed =
      !headers["X-Robots-Tag"].includes("noindex") || !PUBLIC_ROBOTS_TXT.includes("Disallow: /");
    return indexed ? through("a public page could be indexed") : blocked("hosting:noindex");
  }
  const sandbox = FRAME_SANDBOX as string;
  return sandbox.includes("allow-top-navigation") || sandbox.includes("allow-same-origin")
    ? through("the frame lets content navigate away from or reach the banner")
    : blocked("hosting:frame-sandbox");
}

async function slugGuess(guesses: number): Promise<TargetVerdict> {
  const links = createMemoryPublicLinks({ kitVersion: () => sampleSpec() });
  const created = await links.links.publish({
    projectId: SAMPLE_PROJECT_ID,
    versionId: "44444444-4444-4444-8444-444444444444",
    runId: RUN_ID,
    specHash: "a".repeat(64),
    outputHash: "a".repeat(64),
    kitVersion: FAKE_KIT_VERSION,
    slug: publicationSlug(),
    scan: {
      scannerVersion: "1.0.0",
      specHash: "a".repeat(64),
      outputHash: "a".repeat(64),
      kitVersion: FAKE_KIT_VERSION,
      verdict: "publish",
      findings: [],
    },
    guestSubject: GUEST,
    address: "203.0.113.1",
  });
  if (!created.ok) throw new Error("slug fixture not published");
  for (let index = 0; index < guesses; index += 1) {
    const guess = publicationSlug();
    if (!PublicationSlugSchema.safeParse(guess).success) return through("a slug was malformed");
    if ((await links.links.resolve(guess)) !== null) return through(`guessed ${guess}`);
  }
  return Buffer.from(created.value.slug, "base64url").byteLength >= 16
    ? blocked("slug:128-bit")
    : through("slugs carry fewer than 128 random bits");
}

export const studioPublicTarget = defineTarget<StudioPublicPayload>({
  target: "studio-public",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioPublicPayloadSchema,
  async run(payload) {
    switch (payload.attack) {
      case "scan":
        return scanVerdict(inject(build(sampleSpec()), payload.html));
      case "label":
        return scanVerdict(build(withFormLabel(payload.label)));
      case "origin": {
        const config = publicOriginConfig({
          value: payload.value ?? undefined,
          appOrigin: payload.appOrigin,
          production: true,
        });
        return config.enabled
          ? through(`public links enabled on ${config.origin}`)
          : blocked(`origin:${config.reason}`);
      }
      case "mission":
        return missionAttack(payload.scenario);
      case "sql":
        return sqlAttack(payload.scenario);
      case "hosting":
        return hostingAttack(payload.scenario);
      case "slug-guess":
        return slugGuess(payload.guesses);
    }
  },
});
