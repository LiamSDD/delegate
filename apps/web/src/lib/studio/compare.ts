import {
  canonicalJson,
  type CheckId,
  type CheckResult,
  type FileEntry,
  type FillSource,
  type ProjectManifest,
  type ProjectSpec,
  type VerificationReport,
} from "@delegate/studio";

export type BlockChangeKind = "added" | "removed" | "moved" | "edited" | "unchanged";

export interface BlockChange {
  pageId: string;
  pageTitle: string;
  blockId: string;
  type: string;
  kind: BlockChangeKind;
  slots: string[];
  from: { index: number; source: FillSource } | null;
  to: { index: number; source: FillSource } | null;
}

export interface SpecDiff {
  name: { from: string; to: string } | null;
  theme: { key: string; from: string | null; to: string | null }[];
  pages: { added: string[]; removed: string[] };
  blocks: BlockChange[];
  counts: Record<Exclude<BlockChangeKind, "unchanged">, number>;
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

export function diffSpecs(from: ProjectSpec, to: ProjectSpec): SpecDiff {
  const blocks: BlockChange[] = [];
  const pageIds = [
    ...to.pages.map((page) => page.id),
    ...from.pages.map((page) => page.id).filter((id) => !to.pages.some((page) => page.id === id)),
  ];
  for (const pageId of pageIds) {
    const before = from.pages.find((page) => page.id === pageId);
    const after = to.pages.find((page) => page.id === pageId);
    const pageTitle = after?.title ?? before?.title ?? pageId;
    const afterBlocks = after?.blocks ?? [];
    const beforeBlocks = before?.blocks ?? [];
    afterBlocks.forEach((block, index) => {
      const previousIndex = beforeBlocks.findIndex((candidate) => candidate.id === block.id);
      const previous = beforeBlocks[previousIndex];
      if (previous === undefined) {
        blocks.push({
          pageId,
          pageTitle,
          blockId: block.id,
          type: block.type,
          kind: "added",
          slots: Object.keys(block.slots),
          from: null,
          to: { index, source: block.source },
        });
        return;
      }
      const slots = [
        ...new Set([...Object.keys(previous.slots), ...Object.keys(block.slots)]),
      ].filter((name) => !same(previous.slots[name], block.slots[name]));
      const edited =
        slots.length > 0 ||
        previous.variant !== block.variant ||
        previous.source !== block.source ||
        previous.type !== block.type;
      const moved = previousIndex !== index;
      blocks.push({
        pageId,
        pageTitle,
        blockId: block.id,
        type: block.type,
        kind: edited ? "edited" : moved ? "moved" : "unchanged",
        slots,
        from: { index: previousIndex, source: previous.source },
        to: { index, source: block.source },
      });
    });
    beforeBlocks.forEach((block, index) => {
      if (afterBlocks.some((candidate) => candidate.id === block.id)) return;
      blocks.push({
        pageId,
        pageTitle,
        blockId: block.id,
        type: block.type,
        kind: "removed",
        slots: [],
        from: { index, source: block.source },
        to: null,
      });
    });
  }
  const themeKeys = [...new Set([...Object.keys(from.theme), ...Object.keys(to.theme)])];
  const theme = themeKeys
    .map((key) => ({
      key,
      from: (from.theme as Record<string, string | undefined>)[key] ?? null,
      to: (to.theme as Record<string, string | undefined>)[key] ?? null,
    }))
    .filter((entry) => entry.from !== entry.to);
  const counts = { added: 0, removed: 0, moved: 0, edited: 0 };
  for (const block of blocks) if (block.kind !== "unchanged") counts[block.kind] += 1;
  return {
    name: from.name === to.name ? null : { from: from.name, to: to.name },
    theme,
    pages: {
      added: to.pages
        .filter((page) => !from.pages.some((p) => p.id === page.id))
        .map((p) => p.title),
      removed: from.pages
        .filter((page) => !to.pages.some((p) => p.id === page.id))
        .map((p) => p.title),
    },
    blocks,
    counts,
  };
}

export type CheckStatus = CheckResult["status"];

export interface CheckDelta {
  id: CheckId;
  title: string;
  from: CheckStatus | null;
  to: CheckStatus | null;
  change: "fixed" | "broke" | "changed" | "same" | "new" | "gone";
}

function statusOf(results: readonly CheckResult[], id: CheckId): CheckResult | undefined {
  const matching = results.filter((result) => result.id === id && result.tier === "static");
  return matching.find((result) => result.status === "fail") ?? matching[0];
}

export function checkDeltas(
  from: VerificationReport | null,
  to: VerificationReport | null,
): CheckDelta[] {
  const fromResults = from?.results ?? [];
  const toResults = to?.results ?? [];
  const ids = [
    ...new Set(
      [...toResults, ...fromResults]
        .filter((result) => result.tier === "static")
        .map((result) => result.id),
    ),
  ];
  return ids.map((id) => {
    const before = statusOf(fromResults, id);
    const after = statusOf(toResults, id);
    const a = before?.status ?? null;
    const b = after?.status ?? null;
    const change: CheckDelta["change"] =
      a === null
        ? "new"
        : b === null
          ? "gone"
          : a === b
            ? "same"
            : b === "pass" && a === "fail"
              ? "fixed"
              : b === "fail"
                ? "broke"
                : "changed";
    return { id, title: after?.title ?? before?.title ?? id, from: a, to: b, change };
  });
}

export interface FileChange {
  path: string;
  kind: "added" | "removed" | "changed" | "same";
  bytes: number;
  previousBytes: number | null;
  sha256: string;
  previousSha256: string | null;
}

export function diffManifests(
  parent: Pick<ProjectManifest, "files"> | null,
  current: Pick<ProjectManifest, "files">,
): FileChange[] {
  const before = new Map<string, FileEntry>((parent?.files ?? []).map((file) => [file.path, file]));
  const changes: FileChange[] = current.files.map((file) => {
    const previous = before.get(file.path);
    return {
      path: file.path,
      kind:
        parent === null
          ? "same"
          : previous === undefined
            ? "added"
            : previous.sha256 === file.sha256
              ? "same"
              : "changed",
      bytes: file.bytes,
      previousBytes: previous?.bytes ?? null,
      sha256: file.sha256,
      previousSha256: previous?.sha256 ?? null,
    };
  });
  for (const file of parent?.files ?? [])
    if (!current.files.some((candidate) => candidate.path === file.path))
      changes.push({
        path: file.path,
        kind: "removed",
        bytes: 0,
        previousBytes: file.bytes,
        sha256: "",
        previousSha256: file.sha256,
      });
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
