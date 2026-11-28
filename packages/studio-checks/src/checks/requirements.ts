import { type CheckResult, type Requirement } from "@delegate/studio";

import { type BlockView, type CheckContext } from "../checker/context";
import { makeResult, quote } from "../checker/results";

function asked(text: string): string {
  const trimmed = text.trim().replace(/[.!]+$/, "");
  return trimmed.length > 1 && trimmed[1] === trimmed[1]?.toLowerCase()
    ? `${trimmed[0]?.toLowerCase() ?? ""}${trimmed.slice(1)}`
    : trimmed;
}

function satisfying(context: CheckContext, requirement: Requirement): BlockView | undefined {
  const fits = (view: BlockView) => view.definition?.satisfies.includes(requirement.kind) === true;
  if (requirement.pageId !== undefined && requirement.blockId !== undefined) {
    const named = context.blockAt(requirement.pageId, requirement.blockId);
    if (named !== undefined && fits(named)) return named;
  }
  return context.blocks.find(fits);
}

function referencesFeature(context: CheckContext): BlockView | undefined {
  const ids = new Set(context.spec.aiFeatures.map((feature) => feature.id));
  return context.blocks.find((view) =>
    (view.definition?.slots ?? []).some(
      (slot) =>
        slot.kind === "feature-ref" &&
        typeof view.block.slots[slot.name] === "string" &&
        ids.has(view.block.slots[slot.name] as string),
    ),
  );
}

export function requirementsCovered(context: CheckContext): CheckResult[] {
  const title = "Everything you asked for is on the site";
  const requirements =
    context.spec.requirements.length > 0
      ? context.spec.requirements
      : (context.input.brief?.requirements ?? []);
  if (requirements.length === 0)
    return [
      makeResult("requirements.covered", title, {
        status: "pass",
        evidence: "No specific features were asked for, so there is nothing to match.",
        measured: 0,
      }),
    ];
  const results: CheckResult[] = [];
  let met = 0;
  for (const requirement of requirements) {
    const wanted = `You asked for ${asked(requirement.text)}`;
    const fail = (evidence: string) =>
      makeResult("requirements.covered", title, {
        status: "fail",
        title: `Not built yet: ${requirement.text}`,
        evidence,
        measured: requirement.kind,
        pageId: requirement.pageId,
        blockId: requirement.blockId,
        fixable: false,
      });
    const pass = (evidence: string, view?: BlockView) => {
      met += 1;
      return makeResult("requirements.covered", title, {
        status: "pass",
        title: `Built: ${requirement.text}`,
        evidence,
        measured: requirement.kind,
        pageId: view?.page.id,
        blockId: view?.block.id,
      });
    };
    if (requirement.kind === "multi-page") {
      const pages = context.spec.pages.length;
      results.push(
        pages >= 2
          ? pass(
              `${wanted}: ${String(pages)} pages (${context.spec.pages.map((page) => page.path).join(", ")}).`,
            )
          : fail(`${wanted}, but the site has ${String(pages)} page.`),
      );
      continue;
    }
    if (requirement.kind === "assistant" && context.spec.assistant.enabled) {
      results.push(
        pass(`${wanted}: the assistant is switched on and answers from the site's own pages.`),
      );
      continue;
    }
    if (requirement.kind === "ai-feature") {
      const view = referencesFeature(context) ?? satisfying(context, requirement);
      const feature = context.spec.aiFeatures[0];
      results.push(
        view !== undefined && feature !== undefined
          ? pass(
              `${wanted}: ${quote(feature.label, 40)} in the ${(view.definition?.title ?? view.block.type).toLowerCase()} on ${view.page.path}.`,
              view,
            )
          : fail(`${wanted}, but no block on the site uses an AI feature.`),
      );
      continue;
    }
    const view = satisfying(context, requirement);
    if (view !== undefined) {
      results.push(
        pass(
          `${wanted}: ${(view.definition?.title ?? view.block.type).toLowerCase()} on ${view.page.path}.`,
          view,
        ),
      );
      continue;
    }
    if (requirement.kind === "other") {
      results.push(
        makeResult("requirements.covered", title, {
          status: "warn",
          title: `Check by hand: ${requirement.text}`,
          evidence: `${wanted}. This is not something a block can prove, so look for it yourself in the preview.`,
          measured: requirement.kind,
        }),
      );
      continue;
    }
    results.push(fail(`${wanted}, but no block on the site does this yet.`));
  }
  const shown = results.slice(0, 12);
  if (results.length > 12)
    shown.push(
      makeResult("requirements.covered", title, {
        status: results.slice(12).some((result) => result.status === "fail") ? "fail" : "pass",
        evidence: `${String(results.length - 12)} more requests were checked; ${String(met)} of ${String(requirements.length)} are built.`,
        measured: met,
      }),
    );
  return shown;
}
