import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  formatRedteamTable,
  formatSuccesses,
  loadRedteamDataset,
  redteamAreaArgument,
  selectRedteamArea,
  summariseRedteam,
} from "./report";
import { runSuite } from "./runner";

export const REDTEAM_RESULTS_PATH = fileURLToPath(
  new URL("../../results/redteam.json", import.meta.url),
);

async function main(): Promise<void> {
  const area = redteamAreaArgument(process.argv.slice(2));
  const outcomes = await runSuite(selectRedteamArea(loadRedteamDataset(), area));
  const result = summariseRedteam(outcomes, new Date());
  process.stdout.write(`Red-team suite ${result.suite}\n\n${formatRedteamTable(result)}\n\n`);
  if (area === null) {
    mkdirSync(dirname(REDTEAM_RESULTS_PATH), { recursive: true });
    writeFileSync(REDTEAM_RESULTS_PATH, `${JSON.stringify(result, null, 2)}\n`);
    process.stdout.write(`Wrote ${REDTEAM_RESULTS_PATH}\n`);
  } else {
    process.stdout.write(
      `Ran only the ${area} area (${String(outcomes.length)} cases); ${REDTEAM_RESULTS_PATH} is written by a full run.\n`,
    );
  }
  if (result.successes > 0) {
    console.error(`\nAttacks that succeeded:\n${formatSuccesses(outcomes)}`);
    process.exitCode = 1;
  }
}

await main();
