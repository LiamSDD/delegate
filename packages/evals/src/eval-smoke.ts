import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FALLBACK_SKIPPED_NOTE, runFallbackSmoke } from "./fallback-smoke";
import { runTemplateSmoke } from "./missions/studio-code-templates";
import { runSmoke } from "./smoke";

interface PrintedLine {
  mission: string;
  caseId: string;
  ok: boolean;
  detail: string;
}

function print(lines: readonly PrintedLine[]): void {
  for (const line of lines)
    process.stdout.write(
      `${line.ok ? "ok  " : "FAIL"} ${line.mission} ${line.caseId}: ${line.detail}\n`,
    );
}

const passed = (lines: readonly PrintedLine[]) => lines.filter((line) => line.ok).length;

const dir = mkdtempSync(join(tmpdir(), "delegate-eval-smoke-"));
const fallbackDir = mkdtempSync(join(tmpdir(), "delegate-eval-smoke-fallback-"));
const started = Date.now();
try {
  const lines = [...(await runSmoke(dir)), ...(await runTemplateSmoke())];
  print(lines);
  process.stdout.write(
    `eval:smoke (scripted fixtures recorded then replayed, plus one scripted sandbox build per code template; checks the harness, not mission quality): ${passed(lines)}/${lines.length} checks in ${((Date.now() - started) / 1000).toFixed(1)} s\n`,
  );
  const fallback = await runFallbackSmoke(fallbackDir);
  print(fallback);
  process.stdout.write(
    `eval:smoke fallback (first two free entries failing, replayed): ${passed(fallback)}/${fallback.length} missions; ${FALLBACK_SKIPPED_NOTE}\n`,
  );
  process.exitCode = lines.every((line) => line.ok) && fallback.every((line) => line.ok) ? 0 : 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
  rmSync(fallbackDir, { recursive: true, force: true });
}
