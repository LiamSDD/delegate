import {
  BrowserProbeSchema,
  gateOf,
  summariseChecks,
  VerificationReportSchema,
  type AppRuntime,
  type CheckInput,
  type CheckResult,
  type KitCatalogue,
  type SpecChecker,
  type VerificationReport,
} from "@delegate/studio";

import { browserResults } from "../checks/browser";
import { STATIC_CHECK_IDS, STATIC_CHECKS } from "../checks";
import { createCheckContext } from "./context";
import { makeResult } from "./results";

export const CHECKER_VERSION = 1;

const MAX_RESULTS = 400;

export function runStaticChecks(
  input: CheckInput,
  catalogue: KitCatalogue,
  runtime: AppRuntime | null,
): CheckResult[] {
  let context;
  try {
    context = createCheckContext(input, catalogue, runtime);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    return STATIC_CHECK_IDS.map((id) =>
      makeResult(id, "The output could not be read", {
        status: "fail",
        evidence: `The checker could not read the compiled files (${reason}), so nothing was verified.`,
      }),
    );
  }
  const results: CheckResult[] = [];
  for (const id of STATIC_CHECK_IDS) {
    try {
      results.push(...STATIC_CHECKS[id](context));
    } catch (error) {
      results.push(
        makeResult(id, "This check could not run", {
          status: "fail",
          evidence: `The check stopped with an error (${error instanceof Error ? error.message : "unknown error"}), so it counts as failed.`,
        }),
      );
    }
  }
  return results.slice(0, MAX_RESULTS);
}

export function createSpecChecker(
  catalogue: KitCatalogue,
  appRuntime: AppRuntime | null = null,
): SpecChecker {
  return {
    checkerVersion: CHECKER_VERSION,
    check(input: CheckInput): VerificationReport {
      const results = runStaticChecks(input, catalogue, appRuntime);
      return VerificationReportSchema.parse({
        specHash: input.manifest.specHash,
        outputHash: input.manifest.outputHash,
        checkerVersion: CHECKER_VERSION,
        round: input.round,
        results,
        summary: summariseChecks(results),
        gate: gateOf(results),
        browser: "not_reported",
      });
    },
    withBrowserProbe(report: VerificationReport, probe): VerificationReport {
      const parsedReport = VerificationReportSchema.safeParse(report);
      const parsedProbe = BrowserProbeSchema.safeParse(probe);
      if (!parsedReport.success || !parsedProbe.success) return report;
      if (parsedProbe.data.outputHash !== parsedReport.data.outputHash) return report;
      const staticResults = parsedReport.data.results.filter((result) => result.tier === "static");
      const results = [...staticResults, ...browserResults(parsedProbe.data)].slice(0, MAX_RESULTS);
      return {
        ...parsedReport.data,
        results,
        summary: summariseChecks(results),
        gate: gateOf(staticResults),
        browser: "reported",
      };
    },
  };
}
