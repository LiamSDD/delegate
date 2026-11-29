import { type CodeTemplateId } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { createSandboxProvider } from "../sandbox";
import { createCodeSandboxRunner, loadCodeTemplates } from "../studio-code";
import { loadRepoEnv } from "./env";

const requested = process.env.DELEGATE_SANDBOX?.trim();
if (requested !== undefined && requested !== "") loadRepoEnv();
const templates = loadCodeTemplates();
const LIVE_TEMPLATES: readonly CodeTemplateId[] = [
  "vite-react",
  "next-app",
  "next-fullstack",
  "node-api",
  "node-cli",
  "browser-extension",
];

describe("studio code templates in a real sandbox", () => {
  for (const id of LIVE_TEMPLATES)
    it.skipIf(requested === undefined || requested === "")(
      `${id}: install, typecheck, build, test and smoke exit 0`,
      async () => {
        const manifest = templates.get(id);
        if (manifest === null) throw new Error(`${id} is not registered`);
        const runner = createCodeSandboxRunner(
          createSandboxProvider({ DELEGATE_SANDBOX: requested, NODE_ENV: "development" }),
          { templates, wallClockMs: 600_000 },
        );
        const started = Date.now();
        const { report, build } = await runner.run({
          jobId: `live-${id}-${String(started)}`,
          workspaceId: "00000000-0000-4000-8000-000000000001",
          template: manifest,
          files: templates.files(id),
          steps: ["install", "typecheck", "build", "test", "smoke"],
          round: 0,
          reservationId: "live",
          reservedMs: 600_000,
          preview: "none",
          smoke: manifest.smoke,
        });
        await runner.stopPreview(`live-${id}-${String(started)}`);
        console.warn(
          JSON.stringify({
            template: id,
            status: report.status,
            wallClockMs: Date.now() - started,
            cpuMsCharged: report.cpuMsCharged,
            steps: report.steps.map((step) => ({
              step: step.step,
              exitCode: step.exitCode,
              durationMs: step.durationMs,
            })),
          }),
        );
        for (const step of report.steps)
          expect([step.step, step.exitCode, step.timedOut, step.outputTail.slice(-400)]).toEqual([
            step.step,
            0,
            false,
            step.outputTail.slice(-400),
          ]);
        expect(report.status).toBe("passed");
        if (manifest.output.kind === "package" || manifest.output.kind === "extension")
          expect(build?.length ?? 0).toBeGreaterThan(0);
      },
    );
});
