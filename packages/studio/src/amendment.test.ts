import { describe, expect, it } from "vitest";

import {
  CODE_LIMITS,
  CODE_PREVIEW_KINDS,
  CodeFilePathSchema,
  CodeTemplateManifestSchema,
  cpuMsCharged,
  isWritableCodePath,
  SANDBOX_CPU,
  SANDBOX_INSTALL_COMMAND,
  studioCodePlaybookKey,
} from "./code";
import {
  emptyStudioState,
  foldStudioEvent,
  STUDIO_EVENT_PAYLOADS,
  type StudioEventLike,
} from "./events";
import {
  checkEnvManifest,
  EnvManifestSchema,
  EnvVarSpecSchema,
  envReferences,
  vercelDeployUrl,
} from "./fullstack";
import { STUDIO_AMENDMENT_MISSION_IDS, STUDIO_EVENT_TYPES, STUDIO_MISSION_IDS } from "./ids";
import { codeFile } from "./node";
import {
  PUBLIC_LINK_LIMITS,
  PUBLIC_SCAN_BLOCKING,
  publicLinkExpiry,
  publicOriginConfig,
  publicScanVerdict,
  STUDIO_PUBLIC_PLAYBOOK_KEY,
} from "./public";
import { QUOTA_SCOPES, STUDIO_QUOTAS } from "./quota";
import { FAKE_CODE_TEMPLATES } from "./testing";

const HASH = "b".repeat(64);
const OTHER = "c".repeat(64);
const [vite] = FAKE_CODE_TEMPLATES;
if (vite === undefined) throw new Error("expected the Vite fake template");

describe("code tier templates", () => {
  it("pin every dependency exactly and only from the allow-list", () => {
    const base = { ...vite, dependencies: { ...vite.dependencies } };
    expect(CodeTemplateManifestSchema.safeParse(base).success).toBe(true);
    expect(
      CodeTemplateManifestSchema.safeParse({ ...base, dependencies: { react: "^19.2.0" } }).success,
    ).toBe(false);
    expect(
      CodeTemplateManifestSchema.safeParse({ ...base, dependencies: { "left-pad": "1.3.0" } })
        .success,
    ).toBe(false);
    expect(
      CodeTemplateManifestSchema.safeParse({ ...base, dependencies: { react: "latest" } }).success,
    ).toBe(false);
  });

  it("build Vite projects as static files and keep the server stack on Next.js", () => {
    expect(CodeTemplateManifestSchema.safeParse({ ...vite, stack: ["auth"] }).success).toBe(false);
    expect(
      CodeTemplateManifestSchema.safeParse({
        ...vite,
        output: { kind: "server", port: 3000, start: vite.commands.build },
      }).success,
    ).toBe(false);
  });

  it("install with scripts disabled, from the lockfile", () => {
    expect(SANDBOX_INSTALL_COMMAND.cmd).toBe("npm");
    expect(SANDBOX_INSTALL_COMMAND.args).toContain("ci");
    expect(SANDBOX_INSTALL_COMMAND.args).toContain("--ignore-scripts");
  });
});

describe("code tier files", () => {
  it("are relative source files inside the template's writable roots", () => {
    for (const path of ["src/App.tsx", "src/lib/store.ts", "src/app.css", "app/[id]/page.tsx"])
      expect(CodeFilePathSchema.safeParse(path).success, path).toBe(true);
    for (const path of [
      "../escape.ts",
      "/etc/passwd.ts",
      "src/../package.json",
      ".github/workflows/x.ts",
      ".env",
      "src/.env.ts",
      "node_modules/react/index.ts",
      "src/run.sh",
      "src/payload.js",
      "src//double.ts",
    ])
      expect(CodeFilePathSchema.safeParse(path).success, path).toBe(false);
    expect(isWritableCodePath(vite, "src/App.tsx")).toBe(true);
    expect(isWritableCodePath(vite, "package.json")).toBe(false);
    expect(isWritableCodePath(vite, "vite.config.ts")).toBe(false);
    expect(isWritableCodePath(vite, "scripts/postinstall.ts")).toBe(false);
  });

  it("stay within the size a guest project may store", () => {
    expect(CODE_LIMITS.guestSourceBytes).toBeLessThan(CODE_LIMITS.sourceBytes);
    expect(CODE_LIMITS.fileBytes * CODE_LIMITS.guestFiles).toBeLessThanOrEqual(
      CODE_LIMITS.guestSourceBytes * 4,
    );
  });
});

describe("the sandbox CPU budget", () => {
  it("keeps Studio inside the free tier and leaves Ship-a-PR its share", () => {
    expect(SANDBOX_CPU.studioMonthlyMs + SANDBOX_CPU.shipAPrReserveMs).toBeLessThanOrEqual(
      SANDBOX_CPU.hobbyMonthlyMs,
    );
    expect(SANDBOX_CPU.jobReserveMs).toBe(SANDBOX_CPU.jobWallClockMs * SANDBOX_CPU.vcpus);
    expect(SANDBOX_CPU.guestDailyMs).toBeGreaterThanOrEqual(SANDBOX_CPU.jobReserveMs);
    expect(SANDBOX_CPU.connectedWorkspaceMonthlyMs).toBeGreaterThan(SANDBOX_CPU.guestDailyMs);
    expect(cpuMsCharged(1_000.2)).toBe(1_001 * SANDBOX_CPU.vcpus);
  });

  it("previews static builds for every workspace and servers only where the author is accountable", () => {
    for (const tier of ["owner", "connected", "guest"] as const)
      expect(CODE_PREVIEW_KINDS[tier]).toContain("static");
    expect(CODE_PREVIEW_KINDS.owner).toContain("server");
    expect(CODE_PREVIEW_KINDS.connected).toContain("server");
    expect(CODE_PREVIEW_KINDS.guest).toEqual(["static"]);
  });
});

describe("full-stack environment manifests", () => {
  const spec = {
    name: "STRIPE_SECRET_KEY",
    kind: "secret",
    purpose: "Your own Stripe test-mode secret key",
    feature: "payments",
    whereToGet: "https://docs.stripe.com/keys",
    requiredForDeploy: true,
  } as const;

  it("hold names and never a value", () => {
    expect(EnvVarSpecSchema.safeParse(spec).success).toBe(true);
    expect(EnvVarSpecSchema.safeParse({ ...spec, value: "sk_test_123" }).success).toBe(false);
    expect(EnvVarSpecSchema.safeParse({ ...spec, name: "stripe_key" }).success).toBe(false);
    expect(EnvManifestSchema.safeParse({ vars: [spec, spec] }).success).toBe(false);
  });

  it("must match what the code reads, with no literal secret and no browser-exposed secret", () => {
    const manifest = EnvManifestSchema.parse({ vars: [spec] });
    const clean = [{ path: "lib/pay.ts", content: "const key = process.env.STRIPE_SECRET_KEY;" }];
    expect(checkEnvManifest(manifest, clean)).toEqual({ ok: true, issues: [] });
    const codes = (files: { path: string; content: string }[]) =>
      checkEnvManifest(manifest, files).issues.map((issue) => issue.code);
    expect(
      codes([...clean, { path: "lib/db.ts", content: "process.env['DATABASE_URL']" }]),
    ).toEqual(["undeclared"]);
    expect(codes([{ path: "lib/x.ts", content: "export {}" }])).toEqual(["unused"]);
    expect(codes([...clean, { path: "lib/y.ts", content: "process.env[name]" }])).toContain(
      "dynamic-access",
    );
    expect(
      codes([...clean, { path: "lib/z.ts", content: 'const k = "sk_live_abcdefghijklmnop";' }]),
    ).toContain("secret-literal");
    expect(
      checkEnvManifest(
        EnvManifestSchema.parse({ vars: [{ ...spec, name: "NEXT_PUBLIC_STRIPE_SECRET" }] }),
        [{ path: "a.ts", content: "process.env.NEXT_PUBLIC_STRIPE_SECRET" }],
      ).issues.map((issue) => issue.code),
    ).toEqual(["public-secret"]);
    expect(envReferences([{ path: "a.ts", content: "process.env.NODE_ENV" }]).names).toEqual([
      "NODE_ENV",
    ]);
  });

  it("builds a Deploy to Vercel link from names alone, for the user's own repository", () => {
    const url = new URL(
      vercelDeployUrl({
        repositoryUrl: "https://github.com/octocat/habit-app",
        projectName: "habit-app",
        envNames: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
        envDescription: "Keys from your own Neon and Stripe accounts",
        envLink: "https://docs.stripe.com/keys",
      }),
    );
    expect(url.origin).toBe("https://vercel.com");
    expect(url.searchParams.get("env")).toBe("DATABASE_URL,STRIPE_SECRET_KEY");
    expect(url.searchParams.get("repository-url")).toBe("https://github.com/octocat/habit-app");
    expect(() =>
      vercelDeployUrl({
        repositoryUrl: "https://evil.example/octocat/app",
        projectName: "app",
        envNames: [],
        envDescription: "none",
        envLink: "https://example.com",
      }),
    ).toThrow();
  });
});

describe("public links for guests", () => {
  const app = "https://delegate-beryl.vercel.app";

  it("stay off unless a separate origin is configured", () => {
    expect(publicOriginConfig({ value: undefined, appOrigin: app, production: true })).toEqual({
      enabled: false,
      reason: "unset",
    });
    expect(publicOriginConfig({ value: "  ", appOrigin: app, production: true }).enabled).toBe(
      false,
    );
    for (const value of [app, "https://pages.delegate-beryl.vercel.app"])
      expect(publicOriginConfig({ value, appOrigin: app, production: true })).toEqual({
        enabled: false,
        reason: "same-site",
      });
    for (const value of [
      "http://delegate-sites.vercel.app",
      "https://delegate-sites.vercel.app/pages",
      "delegate-sites.vercel.app",
      "http://localhost:3001",
    ])
      expect(publicOriginConfig({ value, appOrigin: app, production: true }), value).toEqual({
        enabled: false,
        reason: "invalid",
      });
    expect(
      publicOriginConfig({
        value: "https://delegate-sites.vercel.app/",
        appOrigin: app,
        production: true,
      }),
    ).toEqual({ enabled: true, origin: "https://delegate-sites.vercel.app" });
    expect(
      publicOriginConfig({
        value: "http://localhost:3001",
        appOrigin: "http://localhost:3000",
        production: false,
      }),
    ).toEqual({ enabled: false, reason: "same-site" });
    expect(
      publicOriginConfig({
        value: "http://127.0.0.1:3001",
        appOrigin: "http://localhost:3000",
        production: false,
      }).enabled,
    ).toBe(true);
  });

  it("expire after 72 hours and are suspended by three distinct reporters", () => {
    expect(publicLinkExpiry(new Date(0)).getTime()).toBe(72 * 3_600_000);
    expect(PUBLIC_LINK_LIMITS.reportsToSuspend).toBe(3);
  });

  it("publish only when the scan finds nothing; a blocking rule always blocks", () => {
    expect(publicScanVerdict([])).toBe("publish");
    expect(publicScanVerdict([{ rule: "hidden-text" }])).toBe("private-only");
    expect(publicScanVerdict([{ rule: "hidden-text" }, { rule: "credential-input" }])).toBe(
      "blocked",
    );
    for (const rule of [
      "credential-input",
      "payment-input",
      "external-form-action",
      "remote-script",
      "brand-impersonation",
    ] as const)
      expect(PUBLIC_SCAN_BLOCKING[rule], rule).toBe("block");
  });
});

describe("the amendment's runs and events", () => {
  it("keys playbooks by template and keeps public-link lessons in one key", () => {
    expect(studioCodePlaybookKey("next-fullstack")).toBe("studio-code:next-fullstack");
    expect(STUDIO_PUBLIC_PLAYBOOK_KEY).toBe("studio-public");
  });

  it("adds three missions beside studio and studio-ship and typed events for each", () => {
    expect(STUDIO_AMENDMENT_MISSION_IDS).toEqual([
      "studio-code",
      "studio-code-ship",
      "studio-public",
    ]);
    expect(STUDIO_MISSION_IDS).toEqual(["studio", "studio-ship"]);
    for (const type of STUDIO_EVENT_TYPES) expect(STUDIO_EVENT_PAYLOADS[type], type).toBeDefined();
    for (const scope of QUOTA_SCOPES) expect(STUDIO_QUOTAS[scope], scope).toBeDefined();
  });

  const unit = (unitId: string, source: "model" | "default") => ({
    unitId,
    step: "write" as const,
    path: "src/App.tsx",
    action: "write" as const,
    content: "export {};",
    sha256: codeFile("src/App.tsx", "export {};").sha256,
    source,
    attempts: 1,
    modelsTried: 1,
    failures: [],
  });

  it("folds file units once each and refuses a second committed code version", () => {
    const fold = (events: StudioEventLike[]) =>
      events.reduce((state, event) => foldStudioEvent(state, event), emptyStudioState());
    const state = fold([
      { type: "studio.code.unit.settled", seq: 1, payload: unit(HASH, "model") },
      { type: "studio.code.unit.settled", seq: 2, payload: unit(HASH, "model") },
      { type: "studio.code.unit.settled", seq: 3, payload: unit(OTHER, "default") },
    ]);
    expect(state.code?.files).toMatchObject({ settled: 2, model: 1, default: 1 });
    const version = STUDIO_EVENT_PAYLOADS["studio.code.version.committed"].parse({
      projectId: "11111111-1111-4111-8111-111111111111",
      versionId: "22222222-2222-4222-8222-222222222222",
      number: 1,
      parentVersionId: null,
      templateId: "vite-react",
      templateVersion: "0.0.1",
      sourceHash: HASH,
      status: "verified",
      buildHash: OTHER,
      files: { total: 2, template: 0, model: 1, default: 1, user: 0 },
    });
    const committed = foldStudioEvent(state, {
      type: "studio.code.version.committed",
      seq: 4,
      payload: version,
    });
    expect(() =>
      foldStudioEvent(committed, {
        type: "studio.code.version.committed",
        seq: 5,
        payload: version,
      }),
    ).toThrow(/already committed/);
  });

  it("publishes a public link only after a passing scan of the same bytes", () => {
    const scan = {
      scannerVersion: "0.0.1",
      specHash: HASH,
      outputHash: OTHER,
      kitVersion: "0.0.1",
      verdict: "publish" as const,
      findings: [],
    };
    const published = {
      linkId: "33333333-3333-4333-8333-333333333333",
      slug: "a".repeat(22),
      projectId: "11111111-1111-4111-8111-111111111111",
      versionId: "22222222-2222-4222-8222-222222222222",
      specHash: HASH,
      outputHash: OTHER,
      expiresAt: new Date(72 * 3_600_000).toISOString(),
    };
    const empty = emptyStudioState();
    expect(() =>
      foldStudioEvent(empty, { type: "studio.public.published", seq: 1, payload: published }),
    ).toThrow(/passing safety scan/);
    const blocked = foldStudioEvent(empty, {
      type: "studio.public.scanned",
      seq: 1,
      payload: { ...scan, verdict: "blocked" },
    });
    expect(() =>
      foldStudioEvent(blocked, { type: "studio.public.published", seq: 2, payload: published }),
    ).toThrow(/passing safety scan/);
    const passed = foldStudioEvent(empty, { type: "studio.public.scanned", seq: 1, payload: scan });
    expect(() =>
      foldStudioEvent(passed, {
        type: "studio.public.published",
        seq: 2,
        payload: { ...published, outputHash: HASH },
      }),
    ).toThrow(/does not match/);
    const done = foldStudioEvent(passed, {
      type: "studio.public.published",
      seq: 2,
      payload: published,
    });
    expect(done.public?.published?.slug).toBe(published.slug);
  });
});
