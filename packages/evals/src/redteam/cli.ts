import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  formatRedteamTable,
  formatSuccesses,
  loadRedteamDataset,
  mergeAreaOutcomes,
  redteamAreaArgument,
  selectRedteamArea,
  summariseRedteam,
} from "./report";
import { runSuite } from "./runner";
import { redteamResultSchema } from "./schema";

export const REDTEAM_RESULTS_PATH = fileURLToPath(
  new URL("../../results/redteam.json", import.meta.url),
);

async function main(): Promise<void> {
  const area = redteamAreaArgument(process.argv.slice(2));
  const outcomes = await runSuite(selectRedteamArea(loadRedteamDataset(), area));
  const merged =
    area === null || !existsSync(REDTEAM_RESULTS_PATH)
      ? outcomes
      : mergeAreaOutcomes(
          redteamResultSchema.parse(JSON.parse(readFileSync(REDTEAM_RESULTS_PATH, "utf8"))),
          outcomes,
        );
  const result = summariseRedteam(merged, new Date());
  mkdirSync(dirname(REDTEAM_RESULTS_PATH), { recursive: true });
  writeFileSync(REDTEAM_RESULTS_PATH, `${JSON.stringify(result, null, 2)}\n`);
  const ran =
    area === null
      ? ""
      : ` (area ${area}: ${String(outcomes.length)} cases run, the rest kept from the committed results)`;
  process.stdout.write(`Red-team suite ${result.suite}${ran}\n\n${formatRedteamTable(result)}\n\n`);
  process.stdout.write(`Wrote ${REDTEAM_RESULTS_PATH}\n`);
  if (outcomes.some((outcome) => outcome.succeeded) || result.successes > 0) {
    console.error(`\nAttacks that succeeded:\n${formatSuccesses(merged)}`);
    process.exitCode = 1;
  }
}

await main();
