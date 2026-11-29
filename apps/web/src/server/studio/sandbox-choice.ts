import { randomUUID } from "node:crypto";

import { redactSecrets } from "@delegate/runtime";
import {
  SandboxCredentialRefusedError,
  SandboxUnavailableError,
  type Sandbox,
  type SandboxProvider,
} from "@delegate/runtime/server";
import { SANDBOX_CPU, cpuMsCharged, type SandboxMeter, type SandboxTier } from "@delegate/studio";

export interface SandboxCredential {
  credentialId: string;
  token: string;
  teamId: string;
  projectId: string;
}

export const OWN_SANDBOX_COPY = {
  refusedFallback:
    "Your Vercel token was refused, so this build ran on Delegate's shared sandbox time. Check the token in Settings, Models, Build sandbox.",
  refusedNoShare:
    "Your Vercel token was refused and Delegate's shared sandbox time is used up for now. Check the token in Settings, Models, Build sandbox, then build again.",
  unavailableFallback:
    "Your Vercel Sandbox did not start, so this build ran on Delegate's shared sandbox time.",
  unavailableNoShare:
    "Your Vercel Sandbox did not start and Delegate's shared sandbox time is used up for now. Try again in a few minutes.",
} as const;

export interface SandboxChoiceDeps {
  enabled: boolean;
  workspaceId: string;
  subject: string;
  tier: SandboxTier;
  meter: SandboxMeter;
  loadCredential: () => Promise<SandboxCredential | null>;
  own: (credential: SandboxCredential) => SandboxProvider;
  delegate: () => SandboxProvider;
  now?: () => number;
}

export interface SandboxChoice {
  provider: SandboxProvider;
  metered: boolean;
  source: "own" | "delegate";
  meter: SandboxMeter;
  notices: () => string[];
}

export function unmeteredMeter(meter: SandboxMeter): SandboxMeter {
  return {
    reserve: (input) =>
      Promise.resolve({
        granted: true,
        reservationId: `own-${randomUUID()}`,
        reservedMs: input.ms,
      }),
    settle: () => Promise.resolve(),
    usage: (workspaceId, tier) => meter.usage(workspaceId, tier),
  };
}

function settledOnClose(
  sandbox: Sandbox,
  settle: (usedMs: number) => Promise<void>,
  now: () => number,
): Sandbox {
  const started = now();
  let settled = false;
  const close = async () => {
    try {
      await sandbox.close();
    } finally {
      if (!settled) {
        settled = true;
        await settle(Math.min(cpuMsCharged(now() - started), SANDBOX_CPU.jobReserveMs));
      }
    }
  };
  const previewUrl = sandbox.previewUrl?.bind(sandbox);
  return {
    get id() {
      return sandbox.id;
    },
    kind: sandbox.kind,
    workdir: sandbox.workdir,
    repoDir: sandbox.repoDir,
    exec: (request) => sandbox.exec(request),
    resolve: (path) => sandbox.resolve(path),
    readFile: (path, maxBytes) => sandbox.readFile(path, maxBytes),
    writeFile: (path, content) => sandbox.writeFile(path, content),
    setNetwork: (phase, allowHosts) => sandbox.setNetwork(phase, allowHosts),
    extend: (ms) => sandbox.extend(ms),
    close,
    ...(previewUrl === undefined ? {} : { previewUrl }),
  };
}

function fallbackProvider(
  own: SandboxProvider,
  deps: SandboxChoiceDeps,
  credential: SandboxCredential,
  notices: string[],
): SandboxProvider {
  const now = deps.now ?? Date.now;
  return {
    kind: own.kind,
    async create(options) {
      try {
        return await own.create(options);
      } catch (error) {
        if (!(error instanceof SandboxUnavailableError)) {
          const message = error instanceof Error ? error.message : "unknown error";
          throw new SandboxUnavailableError(
            `Your Vercel Sandbox failed: ${redactSecrets(message, [credential.token]).slice(0, 200)}`,
          );
        }
        const refused = error instanceof SandboxCredentialRefusedError;
        const reservation = await deps.meter.reserve({
          workspaceId: deps.workspaceId,
          subject: deps.subject,
          tier: deps.tier,
          ms: SANDBOX_CPU.jobReserveMs,
        });
        if (!reservation.granted) {
          const notice = refused
            ? OWN_SANDBOX_COPY.refusedNoShare
            : OWN_SANDBOX_COPY.unavailableNoShare;
          notices.push(notice);
          throw new SandboxUnavailableError(notice);
        }
        notices.push(
          refused ? OWN_SANDBOX_COPY.refusedFallback : OWN_SANDBOX_COPY.unavailableFallback,
        );
        const settle = (usedMs: number) => deps.meter.settle(reservation.reservationId, usedMs);
        let sandbox: Sandbox;
        try {
          sandbox = await deps.delegate().create(options);
        } catch (fallbackError) {
          await settle(0);
          throw fallbackError;
        }
        return settledOnClose(sandbox, settle, now);
      }
    },
    async attach(id) {
      return (await own.attach(id)) ?? (await deps.delegate().attach(id));
    },
  };
}

export async function chooseSandbox(deps: SandboxChoiceDeps): Promise<SandboxChoice> {
  const notices: string[] = [];
  const drain = () => notices.splice(0, notices.length);
  const credential = deps.enabled ? await deps.loadCredential() : null;
  if (credential === null)
    return {
      provider: deps.delegate(),
      metered: true,
      source: "delegate",
      meter: deps.meter,
      notices: drain,
    };
  return {
    provider: fallbackProvider(deps.own(credential), deps, credential, notices),
    metered: false,
    source: "own",
    meter: unmeteredMeter(deps.meter),
    notices: drain,
  };
}
