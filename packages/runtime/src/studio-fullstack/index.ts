import { createHash } from "node:crypto";

import {
  DeployHandoffSchema,
  EnvManifestSchema,
  SmokePlanSchema,
  TemplateCommandSchema,
  checkEnvManifest,
  vercelDeployUrl,
  type CodeFile,
  type DeployHandoff,
  type EnvCheckIssue,
  type EnvManifest,
  type SmokePlan,
} from "@delegate/studio";

import { defaultTemplatesRoot, loadCodeTemplates } from "../studio-code/templates";

export const FULL_STACK_TEMPLATE_ID = "next-fullstack" as const;
export const SMOKE_STEP_TIMEOUT_MS = 15_000;
export const SMOKE_READY_MS = 30_000;

export class DeployHandoffError extends Error {
  override readonly name = "DeployHandoffError";
  constructor(readonly issues: readonly EnvCheckIssue[]) {
    super(`The environment check failed: ${issues.map((issue) => issue.detail).join("; ")}`);
  }
}

export function isFullStackReady(root: string = defaultTemplatesRoot()): boolean {
  try {
    return loadCodeTemplates(root).get(FULL_STACK_TEMPLATE_ID) !== null;
  } catch {
    return false;
  }
}

export function seededPassword(secret: string, user: string): string {
  return createHash("sha256").update(`${secret}:${user}-password`).digest("hex").slice(0, 24);
}

const HARNESS = String.raw`import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";

const plan = __PLAN__;
const start = __START__;
const base = (process.env.SMOKE_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const secret = process.env.AUTH_SECRET ?? "";
const jar = new Map();

function remember(response) {
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(";")[0] ?? "";
    const at = pair.indexOf("=");
    if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
}

async function call(path, init = {}) {
  const cookie = [...jar].map(([name, value]) => name + "=" + value).join("; ");
  const response = await fetch(base + path, {
    ...init,
    redirect: "manual",
    headers: { ...(init.headers ?? {}), ...(cookie === "" ? {} : { cookie }) },
    signal: AbortSignal.timeout(__TIMEOUT__),
  });
  remember(response);
  return response;
}

function password(user) {
  return createHash("sha256").update(secret + ":" + user + "-password").digest("hex").slice(0, 24);
}

async function json(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function run(step) {
  if (step.kind === "visit") {
    const response = await call(step.path);
    const text = await response.text();
    if (response.status !== step.expectStatus)
      return [false, "GET " + step.path + " answered " + response.status + ", expected " + step.expectStatus];
    if (step.expectText !== undefined && !text.includes(step.expectText))
      return [false, "GET " + step.path + " answered without the expected text"];
    return [true, "GET " + step.path + " answered " + response.status];
  }
  if (step.kind === "api") {
    const response = await call(step.path, { method: step.method });
    await response.arrayBuffer();
    return [
      response.status === step.expectStatus,
      step.method + " " + step.path + " answered " + response.status + ", expected " + step.expectStatus,
    ];
  }
  if (step.kind === "sign-in") {
    const email = step.seededUser + "@example.test";
    const csrf = await json(await call("/api/auth/csrf"));
    if (typeof csrf?.csrfToken !== "string") return [false, "The sign-in page gave no CSRF token"];
    const form = new URLSearchParams({
      csrfToken: csrf.csrfToken,
      email,
      password: password(step.seededUser),
      callbackUrl: base + "/",
    });
    const signed = await call("/api/auth/callback/credentials", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
    });
    await signed.arrayBuffer();
    const session = await json(await call("/api/auth/session"));
    return session?.user?.email === email
      ? [true, "Signed in as " + email]
      : [false, "Signing in as " + email + " did not start a session"];
  }
  if (step.kind === "checkout") {
    const response = await call("/api/checkout", { method: "POST" });
    const answer = await json(response);
    return answer?.status === step.expect
      ? [true, "Checkout answered as a test payment stub"]
      : [false, "Checkout answered " + response.status + " without the payment stub"];
  }
  if (step.kind === "exec") {
    const result = spawnSync(process.execPath, step.args, { timeout: __TIMEOUT__, encoding: "utf8" });
    return [
      result.status === step.expectExit,
      "node " + step.args.join(" ") + " exited " + String(result.status) + ", expected " + step.expectExit,
    ];
  }
  return [false, "Unknown step"];
}

let server = null;

function stop() {
  if (server === null || server.pid === undefined) return;
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    server.kill("SIGTERM");
  }
}

async function ready() {
  if (start === null) return true;
  server = spawn(start.cmd, start.args, { detached: true, stdio: "ignore", env: process.env });
  server.on("error", () => undefined);
  const until = Date.now() + __READY__;
  while (Date.now() < until) {
    if (server.exitCode !== null) return false;
    try {
      const response = await fetch(base + "/", { redirect: "manual", signal: AbortSignal.timeout(2000) });
      await response.arrayBuffer();
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  return false;
}

const steps = [];
if (!(await ready())) {
  for (const index of plan.steps.keys())
    steps.push({ index, ok: false, detail: "The server did not answer within __READY_S__ seconds" });
} else {
  for (const [index, step] of plan.steps.entries()) {
    let outcome;
    try {
      outcome = await run(step);
    } catch (error) {
      outcome = [false, step.kind + " failed: " + (error instanceof Error ? error.message : String(error))];
    }
    steps.push({ index, ok: outcome[0], detail: String(outcome[1]).slice(0, 300) });
  }
}
stop();
const passed = steps.filter((step) => step.ok).length;
console.log(JSON.stringify({ passed, failed: steps.length - passed, steps }));
process.exit(passed === steps.length ? 0 : 1);
`;

const StartCommandSchema = TemplateCommandSchema.pick({ cmd: true, args: true });

export function smokeHarnessSource(
  plan: SmokePlan,
  options: { start?: { cmd: string; args: readonly string[] }; readyMs?: number } = {},
): string {
  const parsed = JSON.stringify(SmokePlanSchema.parse(plan));
  const start =
    options.start === undefined ? "null" : JSON.stringify(StartCommandSchema.parse(options.start));
  const readyMs = Math.max(1_000, Math.min(options.readyMs ?? SMOKE_READY_MS, 120_000));
  return HARNESS.replaceAll("__TIMEOUT__", String(SMOKE_STEP_TIMEOUT_MS))
    .replaceAll("__READY_S__", String(Math.round(readyMs / 1_000)))
    .replaceAll("__READY__", String(readyMs))
    .replace("__START__", () => start)
    .replace("__PLAN__", () => parsed);
}

function projectName(repository: string): string {
  const name = (repository.split("/")[1] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 52)
    .replace(/-+$/, "");
  return /^[a-z0-9]/.test(name) ? name : "app";
}

const ENV_DESCRIPTION = "Set each value in your own accounts. Delegate never sees or stores them.";

export function createDeployHandoff(input: {
  repository: string;
  pullRequestUrl: string | null;
  env: EnvManifest;
  files: readonly CodeFile[];
}): DeployHandoff {
  const env = EnvManifestSchema.parse(input.env);
  const check = checkEnvManifest(env, input.files);
  if (!check.ok) throw new DeployHandoffError(check.issues);
  const repositoryUrl = `https://github.com/${input.repository}`;
  const features = new Set(env.vars.map((spec) => spec.feature));
  const names = new Set(env.vars.map((spec) => spec.name));
  const deployUrl = vercelDeployUrl({
    repositoryUrl,
    projectName: projectName(input.repository),
    envNames: env.vars.map((spec) => spec.name),
    envDescription: ENV_DESCRIPTION,
    envLink: `${repositoryUrl}#environment-variables`,
  });
  const steps = [
    input.pullRequestUrl === null
      ? `Push the project to ${input.repository} on GitHub.`
      : `Review and merge the pull request: ${input.pullRequestUrl}`,
    ...(names.has("DELEGATE_DATA_URL")
      ? [
          "In the project's Database tab on Delegate, create a data key and copy it with the Data API address for DELEGATE_DATA_KEY and DELEGATE_DATA_URL: sign-in and records use the users and database Delegate hosts for this project.",
        ]
      : []),
    ...(features.has("auth")
      ? [
          "Set AUTH_SECRET to a long random string of your own. GitHub sign-in is optional: add AUTH_GITHUB_ID and AUTH_GITHUB_SECRET from a GitHub OAuth app.",
        ]
      : []),
    ...(features.has("payments")
      ? ["Checkout stays off until you add your own Stripe test or live keys."]
      : []),
    env.vars.length === 0
      ? "Click Deploy to Vercel to create the project in your own Vercel account."
      : "Click Deploy to Vercel and paste each value when Vercel asks for it; leave the optional ones empty.",
    ...(names.has("DATABASE_URL")
      ? [
          "Only if you set DATABASE_URL to a Postgres database of your own: run npm run db:migrate once against it.",
        ]
      : []),
  ];
  return DeployHandoffSchema.parse({
    repository: input.repository,
    pullRequestUrl: input.pullRequestUrl,
    deployUrl,
    env: env.vars,
    steps,
  });
}
