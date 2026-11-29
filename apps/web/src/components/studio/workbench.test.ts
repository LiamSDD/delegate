import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { STUDIO_COPY, type ProjectView } from "@delegate/studio";
import { createElement, createRef } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { createDraft, draftReducer } from "@/lib/studio/draft";
import { checksLabel } from "@/lib/studio/labels";
import type { LiveBuild } from "@/lib/studio/live-build";
import {
  FAKE_CATALOGUE,
  FIXTURE_NOW,
  FIXTURE_RUN_CREATE,
  FIXTURE_V0,
  FIXTURE_V1,
  projectFixture,
} from "@/lib/studio/testing/fixtures";
import {
  changeGate,
  headMoves,
  honestStates,
  threadEntries,
  versionAllowance,
} from "@/lib/studio/workbench-model";

import { CsvPreviewCard } from "./csv-preview";
import { DraftBar, EditPanel } from "./edit-panel";
import { ChecksTab, TraceTab } from "./inspect-tabs";
import { LiveBuildView } from "./live-build-panel";
import { ChangeComposer, lastUserText, ThreadPanel } from "./thread-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const html = (element: Parameters<typeof renderToString>[0]) => renderToString(element);
const text = (markup: string) => markup.replace(/<!-- -->/g, "");

describe("workbench screens render from the API's data only", () => {
  const { view, versions } = projectFixture({ stage: "built" });
  const v0 = versions.get(FIXTURE_V0) ?? null;
  const v1 = versions.get(FIXTURE_V1) ?? null;

  it("Checks: every result with status, evidence and measured value; browser results apart", () => {
    const markup = text(
      html(
        createElement(ChecksTab, { version: v1, highlight: null, onHighlight: () => undefined }),
      ),
    );
    expect(markup).toContain(checksLabel(v1?.version.checks ?? null)?.text ?? "missing");
    expect(markup).toContain("Button text on the accent colour measures 3.9:1");
    expect(markup).toContain("measured 3.9");
    expect(markup).toContain(STUDIO_COPY.browserChecks.badge);
    expect(markup).toContain(STUDIO_COPY.browserChecks.body);
    expect(markup.indexOf("Text meets AA contrast")).toBeLessThan(
      markup.indexOf("No remote resources"),
    );
    expect(markup).toContain("gate fails");
  });

  it("Thread: shows the person's own request, never the version label, and Edit resends it", () => {
    const brief = "A site for my dog-walking business in Leeds, warm and friendly";
    const edited: string[] = [];
    const withRequests: ProjectView = {
      ...view,
      requests: [{ runId: FIXTURE_RUN_CREATE, kind: "create", text: brief }],
    };
    const entries = threadEntries(withRequests);
    const markup = text(
      html(
        createElement(ThreadPanel, {
          entries,
          selectedId: FIXTURE_V1,
          now: FIXTURE_NOW,
          onSelect: () => undefined,
          onCompare: () => undefined,
          onRestore: () => undefined,
          restoring: null,
          canRestore: true,
          live: null,
          children: null,
          onEditMessage: (value: string) => {
            edited.push(value);
          },
        }),
      ),
    );
    expect(markup).toContain(brief);
    expect(markup.split(brief)).toHaveLength(2);
    expect(markup).not.toContain("First build from your description");
    expect(lastUserText(entries, [])).toBe(brief);
    expect(lastUserText(entries, [], "Make it blue")).toBe("Make it blue");
  });

  it("Thread: a restore is a neutral line with the source version's badge, never 'Built without a model'", () => {
    const restoreRun = "77777777-7777-4777-8777-777777777777";
    const v1Version = view.versions.find((version) => version.id === FIXTURE_V1);
    const v0Version = view.versions.find((version) => version.id === FIXTURE_V0);
    if (v1Version === undefined || v0Version === undefined) throw new Error("fixture versions");
    const restored = {
      ...v0Version,
      id: "88888888-8888-4888-8888-888888888888",
      number: 2,
      parentVersionId: FIXTURE_V1,
      runId: restoreRun,
      label: "Restored v0",
      mode: "fallback" as const,
      status: "checked" as const,
      createdAt: new Date(FIXTURE_NOW).toISOString(),
    };
    const target: ProjectView = {
      ...view,
      head: restored,
      versions: [...view.versions, restored],
      requests: [{ runId: restoreRun, kind: "restore", fromVersionId: FIXTURE_V0 }],
    };
    const entries = threadEntries(target);
    const markup = text(
      html(
        createElement(ThreadPanel, {
          entries,
          selectedId: restored.id,
          now: FIXTURE_NOW,
          onSelect: () => undefined,
          onCompare: () => undefined,
          onRestore: () => undefined,
          restoring: null,
          canRestore: true,
          live: null,
          children: null,
          onEditMessage: () => undefined,
        }),
      ),
    );
    expect(markup).toContain("Restored v0 as v2");
    expect(markup).toContain("Restored from v0");
    expect(markup).not.toContain(STUDIO_COPY.fallback.badge);
    expect(honestStates(target, null, FIXTURE_NOW).map((state) => state.body)).not.toContain(
      STUDIO_COPY.fallback.body,
    );
    expect(headMoves(target)).toMatchObject({ undo: { id: FIXTURE_V1 }, redo: null });
  });

  it("Trace: links to the run page and the trace", () => {
    const markup = html(createElement(TraceTab, { version: v1, activeRunId: null }));
    expect(markup).toContain(`href="/runs/${v1?.version.runId ?? ""}"`);
    expect(markup).toContain(`href="/runs/${v1?.version.runId ?? ""}/trace"`);
  });

  it("Thread: version cards with honest badges, the checks summary, Restore and Compare", () => {
    const markup = text(
      html(
        createElement(ThreadPanel, {
          entries: threadEntries(view),
          selectedId: FIXTURE_V1,
          now: FIXTURE_NOW,
          onSelect: () => undefined,
          onCompare: () => undefined,
          onRestore: () => undefined,
          restoring: null,
          canRestore: true,
          live: null,
          children: null,
        }),
      ),
    );
    expect(markup).toContain(STUDIO_COPY.scaffold.badge);
    expect(markup).toContain(STUDIO_COPY.mixed.badge);
    expect(markup).toContain(STUDIO_COPY.sample.badge);
    expect(markup).toContain("Current");
    expect(markup).toContain("Restore");
    expect(markup).toContain("Compare with v0");
    expect(markup).toContain(", 2 open");
  });

  function composer(target: ProjectView) {
    return text(
      html(
        createElement(ChangeComposer, {
          value: "",
          onChange: () => undefined,
          onSubmit: () => undefined,
          scope: { pageId: "home", blockId: "hero", pageTitle: "Home" },
          onClearScope: () => undefined,
          gate: changeGate(target, FIXTURE_NOW),
          allowance: versionAllowance(target),
          sending: false,
          onBranch: () => undefined,
          branching: false,
          inputRef: createRef<HTMLTextAreaElement>(),
        }),
      ),
    );
  }

  it("Composer: shows versions left, the block scope, and the reason while a run is active", () => {
    const open = composer(view);
    expect(open).toContain("18 of 20 versions left");
    expect(open).toMatch(/Scoped to <span[^>]*>hero<\/span> on Home/);
    const busy = composer(projectFixture({ activeRun: true }).view);
    expect(busy).toContain("A build is running. Changes open again when it finishes.");
    expect(busy).toMatch(/<textarea[^>]*disabled/);
  });

  it("Composer: at the version cap says so and offers Branch", () => {
    const capped = composer(projectFixture({ versionLimit: 2 }).view);
    expect(capped).toContain(STUDIO_COPY.versionLimit);
    expect(capped).toContain("Branch into a new project");
    expect(capped).not.toContain("<textarea");
  });

  it("Live build: n of m blocks, by a model and by code, and the yielded copy", () => {
    const build: LiveBuild = {
      phase: "yielded",
      steps: [
        { id: "brief", status: "done" },
        { id: "compose", status: "done" },
        { id: "fill", status: "running" },
        { id: "check", status: "pending" },
        { id: "fix", status: "pending" },
        { id: "finalise", status: "pending" },
      ],
      units: { settled: 6, model: 4, code: 2, user: 0, failures: 3 },
      blocks: { total: 9, settled: 5, model: 3, code: 2, user: 0 },
      pending: [],
      recent: [
        {
          unitId: "u_1",
          kind: "fill",
          source: "default",
          target: "home/proof",
          label: "Testimonials on Home",
          failures: 3,
          servedBy: null,
        },
      ],
      checks: null,
      version: null,
      error: null,
      summary: null,
      fallbacks: 2,
    };
    const markup = text(html(createElement(LiveBuildView, { build, runId: "r" })));
    expect(markup).toContain(STUDIO_COPY.continuing);
    expect(markup).toMatch(/5<\/span> of 9 blocks/);
    expect(markup).toContain("3 by a model · 2 by code");
    expect(markup).toContain("Testimonials on Home");
    expect(markup).toContain(" · 3 retries");
    expect(markup).not.toContain("home/proof");
    expect(markup).toContain("2 model fallbacks so far");
  });

  it("Edit: text fields come from the kit's slot labels; the draft bar counts the edits", () => {
    const spec = v1?.spec;
    if (spec === undefined) throw new Error("fixture");
    let draft = createDraft(FIXTURE_V1, spec);
    const panel = text(
      html(
        createElement(EditPanel, {
          draft,
          dispatch: () => undefined,
          catalogue: FAKE_CATALOGUE,
          pageId: "home",
          disabled: false,
        }),
      ),
    );
    expect(panel).toContain("Headline");
    expect(panel).toContain("Button label");
    expect(panel).toContain("Button target");
    expect(panel).toContain("A page of this site, an https:// address, mailto: or tel:.");
    expect(panel).toContain("Layout");
    expect(panel).toContain("Icon 1");
    expect(panel).toContain("Paper (light)");
    draft = draftReducer(draft, {
      type: "set_text",
      pageId: "home",
      blockId: "hero",
      slot: "headline",
      value: "x",
    });
    draft = draftReducer(draft, { type: "remove_block", pageId: "home", blockId: "proof" });
    const bar = text(
      html(
        createElement(DraftBar, {
          draft,
          onSave: () => undefined,
          onDiscard: () => undefined,
          saving: false,
          error: null,
        }),
      ),
    );
    expect(bar).toContain("Unsaved changes");
    expect(bar).toContain("2 of 24 edits in one save");
    expect(bar).toContain("Discard");
  });

  it("CSV preview never renders a cell or a label as HTML", () => {
    const markup = html(
      createElement(CsvPreviewCard, {
        state: {
          kind: "ready",
          preview: {
            upload: { name: "x", text: "" },
            bytes: 10,
            rows: 1,
            columns: [{ label: "<b>name</b>", type: "text" }],
            sample: [['<img src=x onerror="alert(1)">']],
          },
        },
        onClear: () => undefined,
      }),
    );
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<b>");
    expect(markup).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });
});

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "testing" ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("Studio product code", () => {
  const root = join(import.meta.dirname, "..", "..");
  const files = [
    ...sources(join(root, "components", "studio")),
    ...sources(join(root, "lib", "studio")),
    ...sources(join(root, "app", "studio")),
    join(root, "components", "run", "studio-run-panel.tsx"),
  ];

  it("never renders markup from data and never imports fixtures", () => {
    expect(files.length).toBeGreaterThan(15);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toContain("dangerouslySetInnerHTML");
      expect(source, file).not.toContain("innerHTML");
      expect(source, file).not.toMatch(/studio\/testing|lib\/studio\/testing|\/fixtures/);
    }
  });
});
