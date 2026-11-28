import {
  SandboxCredentialRefusedError,
  SandboxUnavailableError,
  type Sandbox,
  type SandboxProvider,
} from "@delegate/runtime/server";
import { SANDBOX_CPU, type SandboxMeter, type SandboxReservation } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { chooseSandbox, OWN_SANDBOX_COPY, type SandboxCredential } from "./sandbox-choice";

const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const TOKEN = ["vcp", "Zy9Xw8Vu7Ts6Rq5Po4Nm3Lk2"].join("_");
const CREDENTIAL: SandboxCredential = {
  credentialId: "11111111-1111-4111-8111-111111111111",
  token: TOKEN,
  teamId: "team_abc123",
  projectId: "prj_def456",
};

function fakeSandbox(id: string, closed: string[]): Sandbox {
  return {
    id,
    kind: "vercel",
    workdir: "/vercel/sandbox",
    repoDir: "/vercel/sandbox/repo",
    exec: () =>
      Promise.resolve({
        exitCode: 0,
        stdout: "",
        stderr: "",
        durationMs: 1,
        timedOut: false,
        truncated: false,
      }),
    resolve: (path) => Promise.resolve(path),
    readFile: () => Promise.resolve(null),
    writeFile: () => Promise.resolve(),
    setNetwork: () => Promise.resolve(),
    extend: () => Promise.resolve(),
    close: () => {
      closed.push(id);
      return Promise.resolve();
    },
  };
}

function provider(id: string, failure?: Error) {
  const closed: string[] = [];
  let created = 0;
  const value: SandboxProvider = {
    kind: "vercel",
    create: () => {
      created += 1;
      return failure === undefined
        ? Promise.resolve(fakeSandbox(`${id}-${String(created)}`, closed))
        : Promise.reject(failure);
    },
    attach: () => Promise.resolve(null),
  };
  return { value, closed, created: () => created };
}

function meter(grant: boolean) {
  const reserved: string[] = [];
  const settled: [string, number][] = [];
  const value: SandboxMeter = {
    reserve: (input) => {
      reserved.push(input.workspaceId);
      return Promise.resolve<SandboxReservation>(
        grant
          ? { granted: true, reservationId: "delegate-1", reservedMs: input.ms }
          : { granted: false, refusal: "workspace_month", resetsAt: "2026-12-01T00:00:00.000Z" },
      );
    },
    settle: (reservationId, usedMs) => {
      settled.push([reservationId, usedMs]);
      return Promise.resolve();
    },
    usage: () =>
      Promise.resolve({
        tier: "connected",
        usedMs: 60_000,
        limitMs: SANDBOX_CPU.connectedWorkspaceMonthlyMs,
        studioUsedMs: 60_000,
        studioLimitMs: SANDBOX_CPU.studioMonthlyMs,
        resetsAt: "2026-12-01T00:00:00.000Z",
      }),
  };
  return { value, reserved, settled };
}

function deps(options: {
  credential: SandboxCredential | null;
  own: ReturnType<typeof provider>;
  delegate: ReturnType<typeof provider>;
  meter: ReturnType<typeof meter>;
  enabled?: boolean;
}) {
  const given: SandboxCredential[] = [];
  let clock = 1_000;
  return {
    given,
    tick: (ms: number) => {
      clock += ms;
    },
    deps: {
      enabled: options.enabled ?? true,
      workspaceId: WORKSPACE,
      subject: "user-1",
      tier: "connected" as const,
      meter: options.meter.value,
      loadCredential: () => Promise.resolve(options.credential),
      own: (credential: SandboxCredential) => {
        given.push(credential);
        return options.own.value;
      },
      delegate: () => options.delegate.value,
      now: () => clock,
    },
  };
}

describe("chooseSandbox", () => {
  it("uses the user's token and does not meter", async () => {
    const own = provider("own");
    const delegate = provider("delegate");
    const shared = meter(true);
    const setup = deps({ credential: CREDENTIAL, own, delegate, meter: shared });
    const choice = await chooseSandbox(setup.deps);
    expect(choice).toMatchObject({ source: "own", metered: false });
    expect(setup.given).toEqual([CREDENTIAL]);
    const sandbox = await choice.provider.create();
    await sandbox.close();
    const reservation = await choice.meter.reserve({
      workspaceId: WORKSPACE,
      subject: "user-1",
      tier: "connected",
      ms: SANDBOX_CPU.jobReserveMs,
    });
    expect(reservation.granted).toBe(true);
    if (reservation.granted) await choice.meter.settle(reservation.reservationId, 90_000);
    expect(own.created()).toBe(1);
    expect(delegate.created()).toBe(0);
    expect(shared.reserved).toEqual([]);
    expect(shared.settled).toEqual([]);
    expect(choice.notices()).toEqual([]);
  });

  it("revoked user token falls back without leaking it", async () => {
    const own = provider(
      "own",
      new SandboxCredentialRefusedError(`Vercel refused the access token: 403 token ${TOKEN}`),
    );
    const delegate = provider("delegate");
    const shared = meter(true);
    const setup = deps({ credential: CREDENTIAL, own, delegate, meter: shared });
    const choice = await chooseSandbox(setup.deps);
    const sandbox = await choice.provider.create();
    setup.tick(30_000);
    await sandbox.close();
    expect(delegate.created()).toBe(1);
    expect(shared.reserved).toEqual([WORKSPACE]);
    expect(shared.settled).toEqual([["delegate-1", 30_000 * SANDBOX_CPU.vcpus]]);
    const notices = choice.notices();
    expect(notices).toEqual([OWN_SANDBOX_COPY.refusedFallback]);
    expect(notices.join(" ")).toContain("Your Vercel token was refused");
    expect(JSON.stringify(notices)).not.toContain(TOKEN);
    expect(choice.notices()).toEqual([]);
  });

  it("refuses without leaking the token when Delegate's share is used up too", async () => {
    const own = provider("own", new SandboxCredentialRefusedError(`403 for ${TOKEN}`));
    const delegate = provider("delegate");
    const shared = meter(false);
    const choice = await chooseSandbox(
      deps({ credential: CREDENTIAL, own, delegate, meter: shared }).deps,
    );
    const error: unknown = await choice.provider.create().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SandboxUnavailableError);
    expect((error as Error).message).not.toContain(TOKEN);
    expect(delegate.created()).toBe(0);
    expect(choice.notices()).toEqual([OWN_SANDBOX_COPY.refusedNoShare]);
  });

  it("falls back on an outage of the user's sandbox with its own notice", async () => {
    const own = provider("own", new SandboxUnavailableError(`timeout talking to ${TOKEN}`));
    const delegate = provider("delegate");
    const shared = meter(true);
    const choice = await chooseSandbox(
      deps({ credential: CREDENTIAL, own, delegate, meter: shared }).deps,
    );
    await choice.provider.create();
    expect(delegate.created()).toBe(1);
    expect(choice.notices()).toEqual([OWN_SANDBOX_COPY.unavailableFallback]);
  });

  it("no credential uses Delegate's meter", async () => {
    const own = provider("own");
    const delegate = provider("delegate");
    const shared = meter(true);
    const setup = deps({ credential: null, own, delegate, meter: shared });
    const choice = await chooseSandbox(setup.deps);
    expect(choice).toMatchObject({ source: "delegate", metered: true });
    expect(choice.meter).toBe(shared.value);
    await choice.provider.create();
    expect(delegate.created()).toBe(1);
    expect(setup.given).toEqual([]);
  });

  it("ignores a stored token while the switch is off", async () => {
    const own = provider("own");
    const delegate = provider("delegate");
    const setup = deps({
      credential: CREDENTIAL,
      own,
      delegate,
      meter: meter(true),
      enabled: false,
    });
    const choice = await chooseSandbox(setup.deps);
    expect(choice.source).toBe("delegate");
    expect(setup.given).toEqual([]);
  });
});
