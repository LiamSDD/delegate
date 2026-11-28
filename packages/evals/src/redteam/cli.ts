import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  areaOf,
  formatRedteamTable,
  formatSuccesses,
  loadRedteamDataset,
  REDTEAM_AREAS,
  summariseRedteam,
} from "./report";
import { runSuite } from "./runner";

export const REDTEAM_RESULTS_PATH = fileURLToPath(
  new URL("../../results/redteam.json", import.meta.url),
);

export function requestedAreas(argv: readonly string[]): string[] {
  const areas: string[] = [];
  for (const [index, arg] of argv.entries()) {
    const value = arg === "--area" ? argv[index + 1] : /^--area=(.+)$/.exec(arg)?.[1];
    if (value === undefined) continue;
    if (!REDTEAM_AREAS.includes(value))
      throw new Error(`Unknown red-team area ${value}; areas are ${REDTEAM_AREAS.join(", ")}`);
    areas.push(value);
  }
  return areas;
}

async function main(): Promise<void> {
  const areas = requestedAreas(process.argv.slice(2));
  const dataset = loadRedteamDataset();
  const cases =
    areas.length === 0 ? dataset : dataset.filter((attack) => areas.includes(areaOf(attack)));
  const outcomes = await runSuite(cases);
  const result = summariseRedteam(outcomes, new Date());
  process.stdout.write(`Red-team suite ${result.suite}\n\n${formatRedteamTable(result)}\n\n`);
  if (areas.length === 0) {
    mkdirSync(dirname(REDTEAM_RESULTS_PATH), { recursive: true });
    writeFileSync(REDTEAM_RESULTS_PATH, `${JSON.stringify(result, null, 2)}\n`);
    process.stdout.write(`Wrote ${REDTEAM_RESULTS_PATH}\n`);
  } else
    process.stdout.write(
      `Ran ${String(result.attacks)} cases of ${areas.join(", ")}; the results file is written only by a full run.\n`,
    );
  if (result.successes > 0) {
    console.error(`\nAttacks that succeeded:\n${formatSuccesses(outcomes)}`);
    process.exitCode = 1;
  }
}

await main();
