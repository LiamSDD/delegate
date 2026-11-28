import {
  type ProjectSpec,
  type PublicApprovalDecision,
  type PublicApprovalDesk,
  type PublicApprovalRequest,
  type PublicLinkStore,
  type QuotaStore,
  type StudioPublicMissionDeps,
} from "@delegate/studio";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createFakeStudioDeps,
  createMemoryPublicLinks,
  createSequentialIds,
  FAKE_KIT_VERSION,
  sampleSpec,
  SAMPLE_PROJECT_ID,
} from "@delegate/studio/testing";

import { createPublicPageScanner } from "../../../studio-public";

export const PUBLIC_TEST_ORIGIN = "https://delegate-sites.example";
export const PUBLIC_TEST_ADDRESS = "203.0.113.5";
export const PUBLIC_TEST_GUEST = "00000000-0000-4000-8000-0000000000aa";

export interface MemoryApprovalDesk extends PublicApprovalDesk {
  opened: PublicApprovalRequest[];
  decide(approvalId: string, decision: PublicApprovalDecision): void;
}

export function createMemoryApprovalDesk(): MemoryApprovalDesk {
  const opened: PublicApprovalRequest[] = [];
  const decisions = new Map<string, PublicApprovalDecision>();
  return {
    opened,
    open(request) {
      if (!opened.some((entry) => entry.approvalId === request.approvalId)) opened.push(request);
      return Promise.resolve();
    },
    decision: (approvalId) => Promise.resolve(decisions.get(approvalId) ?? null),
    decide(approvalId, decision) {
      decisions.set(approvalId, decision);
    },
  };
}

export interface PublicMissionFixture {
  deps: StudioPublicMissionDeps;
  desk: MemoryApprovalDesk;
  links: ReturnType<typeof createMemoryPublicLinks>;
  projectId: string;
  versionId: string;
  spec: ProjectSpec;
}

export async function publicMissionFixture(
  options: {
    edit?: (spec: ProjectSpec) => ProjectSpec;
    address?: string;
    guestSubject?: string;
    links?: PublicLinkStore;
    quotas?: QuotaStore;
    now?: () => Date;
    originEnabled?: boolean;
  } = {},
): Promise<PublicMissionFixture> {
  const studio = createFakeStudioDeps();
  const compiler = createFakeCompiler();
  const spec = (options.edit ?? ((value: ProjectSpec) => value))(sampleSpec(SAMPLE_PROJECT_ID));
  const compiled = compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("the fixture spec does not compile");
  await studio.store.createProject({
    id: SAMPLE_PROJECT_ID,
    name: spec.name,
    archetype: "landing",
  });
  const buildRun = "33333333-3333-4333-8333-333333333333";
  studio.memory.registerRun(buildRun);
  const versionId = "44444444-4444-4444-8444-444444444444";
  const committed = await studio.store.commitVersion({
    id: versionId,
    projectId: SAMPLE_PROJECT_ID,
    parentVersionId: null,
    runId: buildRun,
    label: "First version",
    spec,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    mode: "fallback",
    status: "checked",
    checks: null,
  });
  if (!committed.ok) throw new Error(`the fixture version was refused: ${committed.refusal}`);
  const links = createMemoryPublicLinks({
    ...(options.now === undefined ? {} : { now: options.now }),
    kitVersion: (projectId, id) =>
      projectId === SAMPLE_PROJECT_ID && id === versionId ? spec : null,
  });
  const desk = createMemoryApprovalDesk();
  let slug = 0;
  const deps: StudioPublicMissionDeps = {
    approvals: desk,
    origin:
      options.originEnabled === false
        ? { enabled: false, reason: "unset" }
        : { enabled: true, origin: PUBLIC_TEST_ORIGIN },
    compiler,
    checker: createFakeChecker(),
    gate: createFakePublishGate(),
    scanner: createPublicPageScanner(),
    studio: studio.store,
    links: options.links ?? links.links,
    quotas: options.quotas ?? studio.memory.quotas,
    guestSubject: options.guestSubject ?? PUBLIC_TEST_GUEST,
    address: options.address ?? PUBLIC_TEST_ADDRESS,
    newId: createSequentialIds(),
    newSlug: () => {
      slug += 1;
      return `slug${String(slug).padStart(18, "0")}`;
    },
  };
  return { deps, desk, links, projectId: SAMPLE_PROJECT_ID, versionId, spec };
}

export function withFormLabel(label: string): (spec: ProjectSpec) => ProjectSpec {
  return (spec) => ({
    ...spec,
    pages: spec.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) =>
        block.type === "contact-form"
          ? { ...block, slots: { ...block.slots, fields: [{ label, type: "text" }] } }
          : block,
      ),
    })),
  });
}

export function withHeadline(text: string): (spec: ProjectSpec) => ProjectSpec {
  return (spec) => ({
    ...spec,
    pages: spec.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) =>
        block.type === "hero" ? { ...block, slots: { ...block.slots, headline: text } } : block,
      ),
    })),
  });
}
