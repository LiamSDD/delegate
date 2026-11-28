import { posix } from "node:path";

import {
  SandboxUnavailableError,
  type ExecRequest,
  type ExecResult,
  type NetworkPhase,
  type Sandbox,
  type SandboxProvider,
} from "../sandbox/types";

export interface RecordedExec {
  cmd: string;
  args: readonly string[];
  phase: NetworkPhase;
  timeoutMs: number;
  env?: Readonly<Record<string, string>>;
}

export interface RecordingSandboxScript {
  exec?: (request: ExecRequest, sandbox: RecordingSandbox) => Partial<ExecResult> | undefined;
  unavailable?: boolean;
}

export interface RecordingSandbox extends Sandbox {
  files: Map<string, Uint8Array>;
  execs: RecordedExec[];
  phases: NetworkPhase[];
  closed: boolean;
  ports: readonly number[];
}

export interface RecordingSandboxProvider extends SandboxProvider {
  created: RecordingSandbox[];
}

const DONE: ExecResult = {
  exitCode: 0,
  stdout: "",
  stderr: "",
  durationMs: 5,
  timedOut: false,
  truncated: false,
};

export function createRecordingSandboxProvider(
  script: RecordingSandboxScript = {},
): RecordingSandboxProvider {
  const created: RecordingSandbox[] = [];
  return {
    kind: "local",
    created,
    create(options) {
      if (script.unavailable === true)
        return Promise.reject(new SandboxUnavailableError("Vercel Sandbox is unavailable"));
      let phase: NetworkPhase = "setup";
      const workdir = "/vercel/sandbox";
      const sandbox: RecordingSandbox = {
        id: `rec_${String(created.length + 1)}`,
        kind: "local",
        workdir,
        repoDir: posix.join(workdir, "repo"),
        files: new Map(),
        execs: [],
        phases: [],
        closed: false,
        ports: options?.ports ?? [],
        exec(request) {
          sandbox.execs.push({
            cmd: request.cmd,
            args: request.args,
            phase,
            timeoutMs: request.timeoutMs,
            ...(request.env === undefined ? {} : { env: request.env }),
          });
          const scripted = script.exec?.(request, sandbox);
          if (request.cmd === "find" && scripted === undefined) {
            const root = request.args[0] ?? "";
            const listed = [...sandbox.files.keys()].filter((path) => path.startsWith(root));
            return Promise.resolve({ ...DONE, stdout: listed.join("\n") });
          }
          return Promise.resolve({ ...DONE, ...scripted });
        },
        resolve: (path) => Promise.resolve(path),
        readFile: (path) => Promise.resolve(sandbox.files.get(path) ?? null),
        writeFile(path, content) {
          sandbox.files.set(path, content);
          return Promise.resolve();
        },
        setNetwork(next) {
          phase = next;
          sandbox.phases.push(next);
          return Promise.resolve();
        },
        extend: () => Promise.resolve(),
        close() {
          sandbox.closed = true;
          return Promise.resolve();
        },
        previewUrl: (port) => `https://sb-${String(port)}.vercel.run`,
      };
      created.push(sandbox);
      return Promise.resolve(sandbox);
    },
    attach: () => Promise.resolve(null),
  };
}
