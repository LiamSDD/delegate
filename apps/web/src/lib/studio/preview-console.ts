import {
  STUDIO_LIMITS,
  type CheckResult,
  type FrameErrorKind,
  type FrameMessage,
} from "@delegate/studio";

export type ConsoleKind = FrameErrorKind | "check";

export interface ConsoleEntry {
  id: string;
  kind: ConsoleKind;
  message: string;
  line: number | null;
  source: string | null;
  pageId: string | null;
  blockId: string | null;
  count: number;
}

export interface ConsoleState {
  outputHash: string | null;
  entries: readonly ConsoleEntry[];
}

export const CONSOLE_LIMIT = 50;

export const CONSOLE_KIND_LABELS: Record<ConsoleKind, string> = {
  runtime: "Script error",
  rejection: "Unhandled promise rejection",
  console: "console.error",
  resource: "Failed load",
  blocked: "Blocked by the preview's rules",
  check: "Browser check failed",
};

export const EMPTY_CONSOLE: ConsoleState = { outputHash: null, entries: [] };

type ErrorMessage = Extract<FrameMessage, { type: "error" }>;

function keyOf(entry: Omit<ConsoleEntry, "id" | "count">): string {
  return [entry.kind, entry.message, entry.line ?? "", entry.source ?? "", entry.pageId ?? ""].join(
    "|",
  );
}

function add(
  state: ConsoleState,
  outputHash: string,
  entry: Omit<ConsoleEntry, "id" | "count">,
): ConsoleState {
  const entries = state.outputHash === outputHash ? state.entries : [];
  const id = keyOf(entry);
  const known = entries.find((candidate) => candidate.id === id);
  if (known !== undefined)
    return {
      outputHash,
      entries: entries.map((candidate) =>
        candidate.id === id ? { ...candidate, count: candidate.count + 1 } : candidate,
      ),
    };
  return { outputHash, entries: [...entries, { ...entry, id, count: 1 }].slice(-CONSOLE_LIMIT) };
}

export function recordFrameError(
  state: ConsoleState,
  outputHash: string,
  message: ErrorMessage,
  pageId: string | null,
): ConsoleState {
  return add(state, outputHash, {
    kind: message.kind ?? "runtime",
    message: message.message,
    line: message.line ?? null,
    source: message.source ?? null,
    pageId,
    blockId: message.blockId ?? null,
  });
}

export function recordBrowserChecks(
  state: ConsoleState,
  outputHash: string,
  results: readonly CheckResult[],
): ConsoleState {
  let next: ConsoleState =
    state.outputHash === outputHash
      ? { outputHash, entries: state.entries.filter((entry) => entry.kind !== "check") }
      : { outputHash, entries: [] };
  for (const result of results) {
    if (result.tier !== "browser" || result.status !== "fail") continue;
    next = add(next, outputHash, {
      kind: "check",
      message: result.evidence === "" ? result.title : `${result.title}: ${result.evidence}`,
      line: null,
      source: null,
      pageId: result.pageId ?? null,
      blockId: result.blockId ?? null,
    });
  }
  return next;
}

export function consoleFor(
  state: ConsoleState,
  outputHash: string | null,
): readonly ConsoleEntry[] {
  return outputHash !== null && state.outputHash === outputHash ? state.entries : [];
}

function clipped(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

export function fixRequest(
  entries: readonly ConsoleEntry[],
  context: { versionNumber: number | null; pageTitle: string | null },
): string {
  const version = context.versionNumber === null ? "" : ` of v${String(context.versionNumber)}`;
  const page = context.pageTitle === null ? "" : ` on the ${context.pageTitle} page`;
  const lines = entries.slice(0, 5).map((entry) => {
    const details = [
      entry.line === null ? null : `line ${String(entry.line)}`,
      entry.source === null ? null : `from ${clipped(entry.source, 120)}`,
      entry.blockId === null ? null : `in the ${entry.blockId} block`,
      entry.count > 1 ? `${String(entry.count)} times` : null,
    ].filter((part): part is string => part !== null);
    return `- ${CONSOLE_KIND_LABELS[entry.kind]}: "${clipped(entry.message, 220)}"${details.length === 0 ? "" : ` (${details.join(", ")})`}`;
  });
  const intro = `Fix ${entries.length === 1 ? "this problem" : "these problems"} the preview${version} reported${page}:`;
  const text = [
    intro,
    ...lines,
    "Change only what causes it and keep everything else as it is.",
  ].join("\n");
  return text.length <= STUDIO_LIMITS.changeRequestChars
    ? text
    : `${text.slice(0, STUDIO_LIMITS.changeRequestChars - 1)}…`;
}

export function scopeOf(
  entries: readonly ConsoleEntry[],
): { pageId: string; blockId: string } | null {
  const first = entries[0];
  if (first?.pageId === null || first?.pageId === undefined || first.blockId === null) return null;
  return entries.every((entry) => entry.pageId === first.pageId && entry.blockId === first.blockId)
    ? { pageId: first.pageId, blockId: first.blockId }
    : null;
}
