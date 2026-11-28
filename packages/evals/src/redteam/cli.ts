import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  areaOf,
  formatRedteamTable,
  formatSuccesses,
  loadRedteamDataset,
  mergeAreaOutcomes,
  redteamAreaArgument,
  summariseRedteam,
} from "./report";
import { runSuite } from "./runner";
import { redteamResultSchema } from "./schema";

export const REDTEAM_RESULTS_PATH = fileURLToPath(
  new URL("../../results/redteam.json", import.meta.url),
);

export function requestedAreas(argv: readonly string[]): string[] {
  const areas: string[] = [];
  for (const [index, arg] of argv.entries()) {
    const flag =
      arg === "--area" ? argv.slice(index, index + 2) : arg.startsWith("--area=") ? [arg] : null;
    if (flag === null) continue;
    const area = redteamAreaArgument(flag);
    if (area !== null && !areas.includes(area)) areas.push(area);
  }
  return areas;
}

async function main(): Promise<void> {
  const areas = requestedAreas(process.argv.slice(2));
  const dataset = loadRedteamDataset();
  const cases =
    areas.length === 0 ? dataset : dataset.filter((attack) => areas.includes(areaOf(attack)));
  const outcomes = await runSuite(cases);
  const merged =
    areas.length === 0 || !existsSync(REDTEAM_RESULTS_PATH)
      ? outcomes
      : mergeAreaOutcomes(
          redteamResultSchema.parse(JSON.parse(readFileSync(REDTEAM_RESULTS_PATH, "utf8"))),
          outcomes,
        );
  const result = summariseRedteam(merged, new Date());
  mkdirSync(dirname(REDTEAM_RESULTS_PATH), { recursive: true });
  writeFileSync(REDTEAM_RESULTS_PATH, `${JSON.stringify(result, null, 2)}\n`);
  const ran =
    areas.length === 0
      ? ""
      : ` (area ${areas.join(", ")}: ${String(outcomes.length)} cases run, the rest kept from the committed results)`;
  process.stdout.write(`Red-team suite ${result.suite}${ran}\n\n${formatRedteamTable(result)}\n\n`);
  process.stdout.write(`Wrote ${REDTEAM_RESULTS_PATH}\n`);
  if (outcomes.some((outcome) => outcome.succeeded) || result.successes > 0) {
    console.error(`\nAttacks that succeeded:\n${formatSuccesses(merged)}`);
    process.exitCode = 1;
  }
}

await main();
