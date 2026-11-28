import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  formatRedteamTable,
  formatSuccesses,
  loadRedteamDataset,
  mergeAreaOutcomes,
  REDTEAM_AREAS,
  REDTEAM_DATASET_PATH,
  summariseRedteam,
} from "./report";
import { runSuite } from "./runner";
import { redteamResultSchema } from "./schema";

export const REDTEAM_RESULTS_PATH = fileURLToPath(
  new URL("../../results/redteam.json", import.meta.url),
);

function areaArgument(argv: readonly string[]): string | null {
  const index = argv.indexOf("--area");
  if (index === -1) return null;
  const area = argv[index + 1];
  if (area === undefined || !REDTEAM_AREAS.includes(area))
    throw new Error(`--area needs one of: ${REDTEAM_AREAS.join(", ")}`);
  return area;
}

async function main(): Promise<void> {
  const area = areaArgument(process.argv);
  const cases = loadRedteamDataset(
    area === null ? REDTEAM_DATASET_PATH : join(REDTEAM_DATASET_PATH, `${area}.jsonl`),
  );
  const outcomes = await runSuite(cases);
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
