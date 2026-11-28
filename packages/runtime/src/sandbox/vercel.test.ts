import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  create: [] as unknown[],
  run: [] as unknown[],
  update: [] as unknown[],
  get: [] as unknown[],
  failCreate: false,
  createError: null as Error | null,
}));

vi.mock("@vercel/sandbox", () => {
  const handle = {
    name: "sbx_test",
    runCommand: (params: unknown) => {
      calls.run.push(params);
      return Promise.resolve({
        exitCode: 0,
        durationMs: 12,
        stdout: () => Promise.resolve("/vercel/sandbox/repo/src\n"),
        stderr: () => Promise.resolve(""),
      });
    },
    update: (params: unknown) => {
      calls.update.push(params);
      return Promise.resolve();
    },
    extendTimeout: () => Promise.resolve(),
    stop: () => Promise.resolve({}),
    mkDir: () => Promise.resolve(),
    writeFiles: () => Promise.resolve(),
    readFileToBuffer: () => Promise.resolve(Buffer.from("content")),
    domain: (port: number) => `https://sb-${String(port)}.vercel.run`,
  };
  return {
    Sandbox: {
      create: (params: unknown) => {
        calls.create.push(params);
        if (calls.createError !== null) return Promise.reject(calls.createError);
        return calls.failCreate
          ? Promise.reject(new Error("401 token eyJabc.eyJdef.sig is invalid"))
          : Promise.resolve(handle);
      },
      get: (params: unknown) => {
        calls.get.push(params);
        return Promise.resolve(handle);
      },
    },
  };
});

const {
  NETWORK_POLICIES,
  SandboxCredentialRefusedError,
  SandboxUnavailableError,
  createVercelSandboxProvider,
} = await import("./index");

const USER = {
  token: ["vcp", "AbCdEfGhIjKlMnOpQrStUv"].join("_"),
  teamId: "team_abc123",
  projectId: "prj_def456",
};

beforeEach(() => {
  calls.create.length = 0;
  calls.run.length = 0;
  calls.update.length = 0;
  calls.get.length = 0;
  calls.failCreate = false;
  calls.createError = null;
});

describe("VercelSandbox", () => {
  it("creates a non-persistent sandbox with the setup network policy and no env secrets", async () => {
    const sandbox = await createVercelSandboxProvider().create();
    expect(sandbox.id).toBe("sbx_test");
    expect(calls.create[0]).toMatchObject({
      persistent: false,
      networkPolicy: NETWORK_POLICIES.setup,
    });
    expect(calls.create[0]).not.toHaveProperty("env");
    expect(calls.create[0]).not.toHaveProperty("source");
  });

  it("runs argv commands in the repository with a per-command timeout", async () => {
    const sandbox = await createVercelSandboxProvider().create();
    const result = await sandbox.exec({ cmd: "npm", args: ["test"], timeoutMs: 60_000 });
    expect(result).toMatchObject({ exitCode: 0, timedOut: false, durationMs: 12 });
    expect(calls.run[0]).toMatchObject({
      cmd: "npm",
      args: ["test"],
      cwd: "/vercel/sandbox/repo",
      timeoutMs: 60_000,
    });
    expect(JSON.stringify(calls.run[0])).not.toMatch(/TOKEN|KEY|SECRET/);
    expect(await sandbox.resolve("/vercel/sandbox/repo/src")).toBe("/vercel/sandbox/repo/src");
  });

  it("locks the network down to package registries for the work phase", async () => {
    const sandbox = await createVercelSandboxProvider().create();
    await sandbox.setNetwork("work");
    expect(calls.update).toEqual([{ networkPolicy: NETWORK_POLICIES.work }]);
  });

  it("blocks all traffic, DNS included, in the offline phase", async () => {
    const sandbox = await createVercelSandboxProvider().create();
    await sandbox.setNetwork("offline");
    expect(calls.update).toEqual([{ networkPolicy: "deny-all" }]);
  });

  it("exposes only the ports asked for at creation and resolves their public domain", async () => {
    const plain = await createVercelSandboxProvider().create();
    expect(calls.create[0]).not.toHaveProperty("ports");
    expect(plain.previewUrl?.(3000)).toBe("https://sb-3000.vercel.run");
    await createVercelSandboxProvider().create({ ports: [3000] });
    expect(calls.create[1]).toMatchObject({ ports: [3000], networkPolicy: NETWORK_POLICIES.setup });
  });

  it("fails honestly, without leaking credentials, when the service is unavailable", async () => {
    calls.failCreate = true;
    const error: unknown = await createVercelSandboxProvider()
      .create()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SandboxUnavailableError);
    expect((error as Error).message).toContain("Vercel Sandbox is unavailable");
    expect((error as Error).message).not.toContain("eyJ");
  });

  it("passes the user's own token, team and project to create and get", async () => {
    const provider = createVercelSandboxProvider(USER);
    await provider.create();
    expect(calls.create[0]).toMatchObject(USER);
    await provider.attach("sbx_test");
    expect(calls.get[0]).toMatchObject({ name: "sbx_test", ...USER });
    await createVercelSandboxProvider().create();
    expect(calls.create[1]).not.toHaveProperty("token");
  });

  it("raises a refusal for a refused user token and never repeats the token", async () => {
    calls.createError = Object.assign(new Error(`Forbidden: token ${USER.token} was revoked`), {
      status: 403,
    });
    const error: unknown = await createVercelSandboxProvider(USER)
      .create()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SandboxCredentialRefusedError);
    expect(error).toBeInstanceOf(SandboxUnavailableError);
    expect((error as Error).message).not.toContain(USER.token);
    expect((error as Error).message).toContain("[redacted]");
    calls.createError = new Error("503 Service Unavailable");
    const outage: unknown = await createVercelSandboxProvider(USER)
      .create()
      .catch((caught: unknown) => caught);
    expect(outage).toBeInstanceOf(SandboxUnavailableError);
    expect(outage).not.toBeInstanceOf(SandboxCredentialRefusedError);
  });
});
