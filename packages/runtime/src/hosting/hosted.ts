import { createHmac, timingSafeEqual } from "node:crypto";

import {
  beaconScript,
  hostedAppName,
  hostedAppUrl,
  type BuildFile,
  type HostedDeployStatus,
} from "@delegate/studio";

import { deployBundle, fileRefs, type DeployBundle, type SourceFile } from "./bundle";
import { DeployError } from "./deploy";
import { VercelApiError, type VercelClient, type VercelReadyState } from "./vercel-api";

export const HOSTED_BADGE_PATH = "_delegate/badge.css";
export const BEACON_PATH = "_delegate/beacon.js";
export const HOSTED_GENERATED_PREFIX = "_delegate/";
const UPLOAD_CONCURRENCY = 4;
const NAME_ATTEMPTS = 5;

const BADGE_CSS = `.__dlg-badge{all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647;display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:#18181b;color:#ececee;font:500 12px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.16)}
.__dlg-badge a{all:unset;cursor:pointer;color:inherit}
.__dlg-badge a:hover,.__dlg-badge a:focus-visible{text-decoration:underline}
.__dlg-badge span{all:unset;opacity:.6}
@media print{.__dlg-badge{display:none}}
`;

export interface HostedBundleOptions {
  reportUrl: string;
  homeUrl: string;
  connectOrigins: readonly string[];
  beaconUrl: string | null;
}

export function injectBeacon(html: string): string {
  const tag = `<script src="/${BEACON_PATH}" defer></script>`;
  const head = /<\/head\s*>/i.exec(html);
  return head === null
    ? `${tag}${html}`
    : `${html.slice(0, head.index)}${tag}${html.slice(head.index)}`;
}

export function withBeacon(
  files: readonly SourceFile[],
  beaconUrl: string,
  source: "hosted" | "deploy",
): SourceFile[] {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return [
    ...files
      .filter((file) => file.path !== BEACON_PATH)
      .map((file) =>
        /\.html?$/i.test(file.path)
          ? { path: file.path, bytes: encoder.encode(injectBeacon(decoder.decode(file.bytes))) }
          : file,
      ),
    { path: BEACON_PATH, bytes: encoder.encode(beaconScript(beaconUrl, source)) },
  ];
}

function attribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function hostedContentSecurityPolicy(connectOrigins: readonly string[]): string {
  const origins = [...new Set(connectOrigins.map((origin) => new URL(origin).origin))];
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src ${["'self'", "data:", ...origins].join(" ")}`,
    "font-src 'self'",
    `media-src ${["'self'", ...origins].join(" ")}`,
    `connect-src ${["'self'", ...origins].join(" ")}`,
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

export function hostedVercelJson(connectOrigins: readonly string[]): string {
  return `${JSON.stringify(
    {
      $schema: "https://openapi.vercel.sh/vercel.json",
      headers: [
        {
          source: "/(.*)",
          headers: [
            {
              key: "Content-Security-Policy",
              value: hostedContentSecurityPolicy(connectOrigins),
            },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            { key: "X-Content-Type-Options", value: "nosniff" },
            {
              key: "Permissions-Policy",
              value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
            },
          ],
        },
      ],
    },
    null,
    2,
  )}\n`;
}

export function injectBadge(
  html: string,
  options: Pick<HostedBundleOptions, "reportUrl" | "homeUrl">,
) {
  const link = `<link rel="stylesheet" href="/${HOSTED_BADGE_PATH}">`;
  const badge = `<div class="__dlg-badge" role="note"><a href="${attribute(options.homeUrl)}" target="_blank" rel="noopener">Made with Delegate</a><span>·</span><a href="${attribute(options.reportUrl)}" target="_blank" rel="noopener nofollow">Report</a></div>`;
  const head = /<\/head\s*>/i.exec(html);
  const withLink =
    head === null
      ? `${link}${html}`
      : `${html.slice(0, head.index)}${link}${html.slice(head.index)}`;
  const bodies = [...withLink.matchAll(/<\/body\s*>/gi)];
  const body = bodies.at(-1);
  return body?.index === undefined
    ? `${withLink}${badge}`
    : `${withLink.slice(0, body.index)}${badge}${withLink.slice(body.index)}`;
}

export function hostedBundle(
  files: readonly BuildFile[],
  options: HostedBundleOptions,
): DeployBundle {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const sources: SourceFile[] = files
    .filter((file) => file.path !== "vercel.json" && !file.path.startsWith(HOSTED_GENERATED_PREFIX))
    .map((file) =>
      file.mediaType.startsWith("text/html")
        ? {
            path: file.path,
            bytes: encoder.encode(injectBadge(decoder.decode(file.bytes), options)),
          }
        : { path: file.path, bytes: file.bytes },
    );
  sources.push(
    { path: HOSTED_BADGE_PATH, bytes: encoder.encode(BADGE_CSS) },
    { path: "vercel.json", bytes: encoder.encode(hostedVercelJson(options.connectOrigins)) },
  );
  return deployBundle(
    "static",
    options.beaconUrl === null ? sources : withBeacon(sources, options.beaconUrl, "hosted"),
  );
}

export type ReserveName = (name: string) => Promise<boolean>;

export async function provisionHostedProject(
  client: VercelClient,
  input: { projectName: string; reserve: ReserveName; suffix: () => string },
): Promise<{ id: string; name: string }> {
  for (let attempt = 0; attempt < NAME_ATTEMPTS; attempt += 1) {
    const name = hostedAppName(input.projectName, attempt === 0 ? null : input.suffix());
    if (!(await input.reserve(name))) continue;
    if ((await client.findProject(name)) !== null) continue;
    let project: { id: string; name: string };
    try {
      project = await client.createProject({ name, framework: null });
    } catch (error) {
      if (error instanceof VercelApiError && error.code === "conflict") continue;
      throw error;
    }
    const domain = `${name}.vercel.app`;
    const attached = await client
      .addDomain(project.id, domain)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(error instanceof VercelApiError) || error.code === "unauthorized") throw error;
        const found = await client.getDomain(project.id, domain).catch(() => null);
        return found !== null;
      });
    if (attached) return project;
    await client.deleteProject(project.id);
  }
  throw new DeployError("No free vercel.app address was found for this project. Try again.");
}

function deployStatus(state: VercelReadyState): HostedDeployStatus {
  if (state === "READY") return "ready";
  if (state === "ERROR" || state === "BLOCKED" || state === "CANCELED") return "failed";
  return "building";
}

export interface HostedDeployOutcome {
  deploymentId: string;
  status: HostedDeployStatus;
  url: string | null;
  error: string | null;
}

export interface HostedWaits {
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  pollMs: number;
  timeoutMs: number;
}

async function inBatches<T>(items: readonly T[], size: number, task: (item: T) => Promise<void>) {
  for (let index = 0; index < items.length; index += size)
    await Promise.all(items.slice(index, index + size).map(task));
}

function outcome(
  name: string,
  deployment: { id: string; readyState: VercelReadyState; errorMessage: string | null },
): HostedDeployOutcome {
  const status = deployStatus(deployment.readyState);
  return {
    deploymentId: deployment.id,
    status,
    url: status === "ready" ? hostedAppUrl(name) : null,
    error:
      status === "failed"
        ? (deployment.errorMessage ?? "The deployment failed on Vercel; read the build log.").slice(
            0,
            500,
          )
        : null,
  };
}

export async function clearHostedEnv(client: VercelClient, projectId: string): Promise<number> {
  const envs = await client.listEnv(projectId);
  await inBatches(envs, UPLOAD_CONCURRENCY, (env) => client.removeEnv(projectId, env.id));
  return envs.length;
}

export async function deployHostedApp(
  client: VercelClient,
  input: {
    project: { id: string; name: string };
    bundle: DeployBundle;
    meta: Record<string, string>;
  },
  waits: HostedWaits,
): Promise<HostedDeployOutcome> {
  await clearHostedEnv(client, input.project.id);
  await inBatches(input.bundle.files, UPLOAD_CONCURRENCY, (file) =>
    client.uploadFile(file.bytes, file.sha1),
  );
  let deployment = await client.createDeployment({
    name: input.project.name,
    project: input.project.id,
    files: fileRefs(input.bundle),
    projectSettings: input.bundle.projectSettings,
    meta: input.meta,
  });
  const deadline = waits.now() + waits.timeoutMs;
  while (deployStatus(deployment.readyState) === "building" && waits.now() < deadline) {
    await waits.sleep(waits.pollMs);
    deployment = await client.getDeployment(deployment.id);
  }
  return outcome(input.project.name, deployment);
}

export async function refreshHostedDeploy(
  client: VercelClient,
  name: string,
  deploymentId: string,
): Promise<HostedDeployOutcome> {
  return outcome(name, await client.getDeployment(deploymentId));
}

export async function suspendHostedProject(
  client: VercelClient,
  vercelProjectId: string,
): Promise<string[]> {
  const domains = await client.listDomains(vercelProjectId);
  const removed: string[] = [];
  for (const domain of domains) {
    await client.removeDomain(vercelProjectId, domain.name);
    removed.push(domain.name);
  }
  return removed;
}

export function transferSignature(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyTransferSignature(
  secret: string,
  rawBody: string,
  header: string | null,
): boolean {
  if (header === null) return false;
  const given = header
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = Buffer.from(transferSignature(secret, rawBody), "hex");
  return timingSafeEqual(expected, Buffer.from(given, "hex"));
}
