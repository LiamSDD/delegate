import {
  STUDIO_ARTIFACT_KINDS,
  STUDIO_BUDGETS,
  STUDIO_COPY,
  STUDIO_LIMITS,
  StudioChecksReportedPayloadSchema,
  StudioVersionArtifactSchema,
  applyOps,
  attachmentsRead,
  blockDefinition,
  fillCounts,
  generationMode,
  loadDatasetTables,
  projectContext,
  rebuildRunSpec,
  runBaseRef,
  settledUnits,
  sliceDecision,
  studioPath,
  validateSlots,
  type Block,
  type BlockDefinition,
  type CompileResult,
  type ContextFact,
  type DatasetTable,
  type ProductBrief,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type SliceDecision,
  type SlotItem,
  type Slots,
  type SpecOp,
  type StoreRefusal,
  type StudioChecksReportedPayload,
  type StudioAttachmentsReadPayload,
  type StudioInput,
  type StudioMissionDeps,
  type StudioStepId,
  type StudioVersionCommittedPayload,
  type UnitResult,
  type VerificationReport,
  type VersionStatus,
  type VersionWithSpec,
} from "@delegate/studio";
import { specHash } from "@delegate/studio/node";

import { RunAbortedError, type RunContext } from "../../agent/context";
import { FatalStepError } from "../../agent/subagent";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { countYields, sliceExpired } from "../../durable/yield";
import { type RunEvent } from "../../events";
import { type PromptFile } from "../../prompts";
import { readAttachments } from "../../quarantine/attachments";
import {
  DatasetScrubber,
  type AttachedFiles,
  briefMessage,
  collectionsMessage,
  composeMessage,
  editMessage,
  fillMessage,
  withGuidance,
} from "./messages";
import { type StudioPromptKey } from "./prompt-files";
import {
  BriefAnswerSchema,
  CollectionsAnswerSchema,
  composeAnswerSchema,
  editAnswerSchema,
  fillAnswerSchema,
  type BriefAnswer,
} from "./schemas";
import {
  blockTypesFor,
  changeFillTargets,
  checkOps,
  collectionOps,
  coverageOp,
  editOps,
  isAppArchetype,
  needsModel,
  structureOps,
  withCoverage,
  type BlockRef,
  type KitParts,
} from "./structure";
import {
  CallLedger,
  hashOf,
  observed,
  runModelUnit,
  studioUnitId,
  usageFromLog,
  userUnit,
  type Acceptance,
  type CallPurpose,
  type ModelUnit,
} from "./units";

export const STUDIO_RUN_COPY = {
  baseMissing:
    "The version this build starts from was not found in this workspace, so nothing was changed.",
  editsInvalid:
    "These edits no longer fit the project, so nothing was changed. Reload the project and make them again.",
  specTooLarge:
    "This version is larger than a project may store, so it was not saved. Remove a page or some blocks and try again.",
  compileFailed:
    "The project could not be compiled, so no version was saved. Ask for a change or restore an earlier version.",
  refused: "The project store refused this version, so it was not saved.",
} as const;

export class StudioYield extends FatalStepError {
  constructor() {
    super("yielded", "Planned hand-off to a new invocation");
  }
}

export type StudioOutcome =
  | { kind: "committed"; summary: string }
  | { kind: "unchanged"; summary: string }
  | { kind: "refused"; code: string; message: string };

interface Compiled {
  files: ProjectFile[];
  manifest: ProjectManifest;
}

interface Reported {
  payload: StudioChecksReportedPayload;
  report?: VerificationReport;
}

type LoggedEvent = Pick<RunEvent, "type" | "payload"> & { at?: string };

export interface StudioBuildOptions {
  ctx: RunContext;
  input: StudioInput;
  studio: StudioMissionDeps;
  prompts: Readonly<Record<string, PromptFile>>;
  priorEvents: readonly RunEvent[];
  existingArtifacts: readonly ExistingArtifact[];
  sliceMs: number;
  yieldNow: (progress: { settled: number; remaining: number }) => Promise<never>;
}

const REFUSAL_COPY: Partial<Record<StoreRefusal, string>> = {
  version_limit: STUDIO_COPY.versionLimit,
  storage_full: STUDIO_COPY.storageFull,
  spec_too_large: STUDIO_RUN_COPY.specTooLarge,
  not_found: STUDIO_RUN_COPY.baseMissing,
  stale_parent: STUDIO_RUN_COPY.baseMissing,
};

function proofBlock(definition: BlockDefinition): boolean {
  return definition.mayBeSample || definition.family === "proof";
}

function mergeSlots(definition: BlockDefinition, existing: Slots, written: Slots): Slots {
  const known = new Set(definition.slots.map((slot) => slot.name));
  const merged: Slots = {};
  for (const [name, value] of Object.entries(existing)) if (known.has(name)) merged[name] = value;
  for (const [name, value] of Object.entries(written)) merged[name] = value;
  for (const slot of definition.slots) {
    if (slot.kind !== "list") continue;
    const items = written[slot.name];
    if (!Array.isArray(items)) continue;
    const before = existing[slot.name];
    const previous: readonly SlotItem[] = Array.isArray(before) ? before : [];
    merged[slot.name] = items.map((item, index) => {
      const complete: SlotItem = { ...item };
      for (const field of slot.item) {
        if (field.filledBy !== "code" || field.name in complete) continue;
        const kept = previous[index]?.[field.name];
        if (kept !== undefined) complete[field.name] = kept;
        else if (field.fallback !== undefined) complete[field.name] = field.fallback;
      }
      return complete;
    });
  }
  return merged;
}

export class StudioBuild {
  readonly ctx: RunContext;
  readonly input: StudioInput;
  readonly studio: StudioMissionDeps;
  readonly runKey: string;
  readonly ledger: CallLedger;
  readonly slice: SliceDecision;
  readonly yields: number;
  private readonly prompts: Readonly<Record<string, PromptFile>>;
  private readonly log: LoggedEvent[];
  private readonly settled: Map<string, UnitResult>;
  private readonly artifacts = new Map<string, ExistingArtifact>();
  private readonly startedAt: number;
  private readonly sliceMs: number;
  private readonly yieldNow: StudioBuildOptions["yieldNow"];
  private loaded: { base: VersionWithSpec; parentSpecHash: string | null } | undefined;
  private spec: ProjectSpec | undefined;
  private briefValue: ProductBrief | undefined;
  private tables: Map<string, DatasetTable> | undefined;
  private compiled = new Map<string, Compiled>();
  private reports: Reported[] = [];
  private attached: StudioAttachmentsReadPayload | undefined;
  outcome: StudioOutcome | undefined;

  constructor(options: StudioBuildOptions) {
    this.ctx = options.ctx;
    this.input = options.input;
    this.studio = options.studio;
    this.prompts = options.prompts;
    this.runKey = hashOf({ runId: options.ctx.runId, input: options.input });
    this.log = [...options.priorEvents];
    this.settled = settledUnits(this.log);
    const mode = options.input.mode === "create" ? "create" : "change";
    this.ledger = new CallLedger(mode, usageFromLog(this.log));
    this.yields = countYields(options.priorEvents);
    this.startedAt = options.ctx.now().getTime();
    const last = options.priorEvents.at(-1);
    const idleMs = last === undefined ? 0 : Math.max(0, this.startedAt - Date.parse(last.at));
    this.slice = sliceDecision({ yields: this.yields, idleMs });
    this.sliceMs = options.sliceMs;
    this.yieldNow = options.yieldNow;
    for (const artifact of options.existingArtifacts)
      this.artifacts.set(artifact.artifactId, artifact);
    for (const event of options.priorEvents)
      if (event.type === "studio.checks.reported") this.reports.push({ payload: event.payload });
    this.attached = attachmentsRead(options.priorEvents);
    const latest = this.latestArtifact(STUDIO_ARTIFACT_KINDS.checks);
    const lastReport = this.reports.at(-1);
    if (latest !== undefined && lastReport !== undefined)
      lastReport.report = latest.content as VerificationReport;
  }

  get kit(): KitParts {
    return { catalogue: this.studio.compiler.catalogue(), scaffolder: this.studio.scaffolder };
  }

  get working(): ProjectSpec {
    if (this.spec === undefined) throw new Error("The working spec is read before it is loaded");
    return this.spec;
  }

  get brief(): ProductBrief {
    this.briefValue ??= this.defaultBrief();
    return this.briefValue;
  }

  get modelsAllowed(): boolean {
    return this.slice === "continue";
  }

  get fixRounds(): number {
    return Math.max(0, this.reports.length - 1);
  }

  prompt(key: StudioPromptKey): PromptFile {
    const prompt = this.prompts[key];
    if (prompt === undefined)
      throw new FatalStepError("prompts_missing", `The ${key} prompt is not loaded`);
    return prompt;
  }

  async load(): Promise<void> {
    if (this.loaded !== undefined) return;
    const ref = runBaseRef(this.input);
    const base = await this.studio.store.getVersion(ref.projectId, ref.versionId);
    if (base === null) throw new FatalStepError("base_not_found", STUDIO_RUN_COPY.baseMissing);
    let parentSpecHash: string | null = null;
    if (this.input.mode === "change") {
      const parent =
        this.input.restoreVersionId === undefined
          ? base
          : await this.studio.store.getVersion(this.input.projectId, this.input.parentVersionId);
      if (parent === null) throw new FatalStepError("base_not_found", STUDIO_RUN_COPY.baseMissing);
      parentSpecHash = parent.specHash;
    }
    this.loaded = { base, parentSpecHash };
    this.spec = rebuildRunSpec(this.input, this.log, base.spec).spec;
    const briefUnit = [...this.settled.values()].find((unit) => unit.kind === "brief");
    if (briefUnit?.brief !== undefined) this.briefValue = briefUnit.brief;
  }

  private get base(): VersionWithSpec {
    if (this.loaded === undefined) throw new Error("The base version is read before it is loaded");
    return this.loaded.base;
  }

  private defaultBrief(): ProductBrief {
    const spec = this.working;
    if (this.input.mode === "create")
      return this.studio.scaffolder.scaffold({
        projectId: this.input.projectId,
        brief: this.input.brief,
        ...(this.input.archetype === undefined ? {} : { archetype: this.input.archetype }),
        ...(this.input.content === undefined ? {} : { content: this.input.content }),
        ...(this.input.datasets === undefined ? {} : { datasets: this.input.datasets }),
      }).brief;
    const context = spec.context;
    return {
      name: spec.name,
      archetype: spec.archetype,
      language: spec.language,
      audience: context?.audience ?? "",
      purpose: context?.purpose ?? spec.name,
      tone: context?.tone ?? "plain",
      requirements: spec.requirements,
      unsupported: spec.unsupported,
      fit: "supported",
      source: "default",
    };
  }

  private contextOp(brief: ProductBrief): SpecOp | null {
    if (this.input.mode !== "create") return null;
    const names = new Map((this.attached?.files ?? []).map((file) => [file.sha256, file.name]));
    return {
      op: "set_context",
      context: projectContext({
        words: this.input.brief,
        brief,
        content: this.input.content,
        facts: (this.attached?.facts ?? []).map((fact) => ({
          text: fact.claim.slice(0, 400),
          source: `file the visitor attached: ${names.get(fact.file) ?? "unnamed"}`.slice(0, 160),
          trust: fact.trust,
        })),
      }),
    };
  }

  private storedFacts(): readonly ContextFact[] | undefined {
    return this.input.mode === "create" ? undefined : this.working.context?.facts;
  }

  get attachedFiles(): AttachedFiles | undefined {
    return this.attached;
  }

  async readAttachments(stepId: StudioStepId): Promise<StudioAttachmentsReadPayload | undefined> {
    if (this.attached !== undefined) return this.attached;
    const files = this.input.mode === "branch" ? undefined : this.input.attachments;
    if (files === undefined) return undefined;
    const ctx: RunContext = {
      ...this.ctx,
      emitter: observed(this.ctx.emitter, (usage) => {
        this.ledger.record(usage);
      }),
    };
    const payload = await readAttachments(ctx, {
      stepId,
      files,
      readerPrompt: this.corePrompt("reader").body,
      imageReaderPrompt: this.corePrompt("imageReader").body,
      images: this.studio.attachments,
    });
    const event = {
      runId: this.ctx.runId,
      type: "studio.attachments.read" as const,
      stepId,
      payload,
    };
    this.log.push(event);
    await this.ctx.emitter.emit(event);
    this.attached = payload;
    return payload;
  }

  private corePrompt(key: "reader" | "imageReader"): PromptFile {
    const prompt = this.prompts[key];
    if (prompt === undefined)
      throw new FatalStepError("prompts_missing", `The ${key} prompt is not loaded`);
    return prompt;
  }

  private words(): string {
    if (this.input.mode === "create") return this.input.brief;
    return this.working.context?.words ?? this.working.name;
  }

  private scrubber(): DatasetScrubber {
    return DatasetScrubber.from(
      this.working,
      this.tables?.values() ?? [],
      this.input.mode === "create" ? (this.input.datasets ?? []) : [],
    );
  }

  isSettled(unitId: string): boolean {
    return this.settled.has(unitId);
  }

  settledUnit(unitId: string): UnitResult | undefined {
    return this.settled.get(unitId);
  }

  async settle(result: UnitResult): Promise<void> {
    if (this.settled.has(result.unitId)) return;
    const applied = applyOps(this.working, result.ops);
    if (applied.ok) this.spec = applied.spec;
    this.settled.set(result.unitId, result);
    if (result.brief !== undefined) this.briefValue = result.brief;
    const event = {
      runId: this.ctx.runId,
      type: "studio.unit.settled" as const,
      stepId: result.step,
      payload: result,
    };
    this.log.push(event);
    await this.ctx.emitter.emit(event);
  }

  checkpoint(remaining: number): Promise<void> {
    if (this.ctx.signal?.aborted === true) throw new RunAbortedError();
    if (this.slice === "final") return Promise.resolve();
    const clock = { startedAt: this.startedAt, sliceMs: this.sliceMs, now: () => this.now() };
    if (!sliceExpired(clock)) return Promise.resolve();
    return this.yieldNow({ settled: this.settled.size, remaining });
  }

  private now(): number {
    return this.ctx.now().getTime();
  }

  elapsedMs(): number {
    return this.now() - this.startedAt;
  }

  private env() {
    return { ctx: this.ctx, ledger: this.ledger, final: !this.modelsAllowed };
  }

  async runUnit<T>(unit: ModelUnit<T>): Promise<UnitResult> {
    const known = this.settled.get(unit.unitId);
    if (known !== undefined) return known;
    const result = await runModelUnit(this.env(), unit);
    await this.settle(result);
    return result;
  }

  async runPool(units: readonly (() => ModelUnit<unknown> | null)[]): Promise<void> {
    const queue = [...units];
    const running = new Set<Promise<void>>();
    let stop = false;
    try {
      while (queue.length > 0 || running.size > 0) {
        while (!stop && queue.length > 0 && running.size < STUDIO_BUDGETS.fillConcurrency) {
          if (this.slice === "continue" && this.expired()) {
            stop = true;
            break;
          }
          const make = queue.shift();
          const unit = make?.();
          if (unit === null || unit === undefined || this.settled.has(unit.unitId)) continue;
          const task = this.runUnit(unit).then(() => undefined);
          const tracked = task.finally(() => running.delete(tracked));
          running.add(tracked);
        }
        if (running.size === 0) break;
        await Promise.race(running);
      }
    } catch (error) {
      await Promise.allSettled(running);
      throw error;
    }
    if (stop) await this.checkpoint(queue.length);
  }

  private expired(): boolean {
    return sliceExpired({
      startedAt: this.startedAt,
      sliceMs: this.sliceMs,
      now: () => this.now(),
    });
  }

  private guided(message: string): string {
    if (this.input.mode === "branch") return message;
    return withGuidance(message, { guidance: this.input.guidance, plan: this.input.plan });
  }

  briefUnitId(): string {
    return studioUnitId({
      runKey: this.runKey,
      step: "brief",
      kind: "brief",
      promptVersion: this.prompt("studioBrief").version,
    });
  }

  briefUnit(): ModelUnit<BriefAnswer> {
    const prompt = this.prompt("studioBrief");
    return {
      unitId: this.briefUnitId(),
      step: "brief",
      kind: "brief",
      purpose: "build",
      system: prompt.body,
      user: this.guided(
        briefMessage({
          words: this.words(),
          spec: this.working,
          content: this.input.mode === "create" ? this.input.content : undefined,
          attached: this.attached,
        }),
      ),
      schema: BriefAnswerSchema,
      maxTokens: STUDIO_LIMITS.unitOutputTokens,
      accept: (answer) => this.acceptBrief(answer),
      fallback: () => {
        const brief = this.defaultBrief();
        const context = this.contextOp(brief);
        return { ops: context === null ? [] : [context], brief };
      },
    };
  }

  private acceptBrief(answer: BriefAnswer): Acceptance {
    const spec = this.working;
    const brief: ProductBrief = {
      name: answer.name,
      archetype: spec.archetype,
      language: answer.language,
      audience: answer.audience,
      purpose: answer.purpose,
      tone: answer.tone,
      requirements: answer.requirements.map((requirement, index) => ({
        id: `r-${String(index + 1)}`,
        kind: requirement.kind,
        text: requirement.text,
        status: "planned",
      })),
      unsupported: answer.unsupported,
      fit: answer.fit,
      source: "model",
    };
    const context = this.contextOp(brief);
    const ops: SpecOp[] = [
      { op: "set_meta", name: brief.name, language: brief.language },
      { op: "set_requirements", requirements: brief.requirements, unsupported: brief.unsupported },
      ...(context === null ? [] : [context]),
    ];
    return checkOps(spec, ops, this.kit.catalogue).ok
      ? { ok: true, ops, brief }
      : { ok: false, code: "op_invalid" };
  }

  composeUnits(): (() => ModelUnit<unknown> | null)[] {
    const prompt = this.prompt("studioCompose");
    const structureId = studioUnitId({
      runKey: this.runKey,
      step: "compose",
      kind: "compose",
      extra: "structure",
      promptVersion: prompt.version,
    });
    const collectionsId = studioUnitId({
      runKey: this.runKey,
      step: "compose",
      kind: "compose",
      extra: "collections",
      promptVersion: prompt.version,
    });
    const catalogue = this.kit.catalogue;
    const structure = (): ModelUnit<unknown> => {
      const schema = composeAnswerSchema(blockTypesFor(catalogue, this.working));
      return {
        unitId: structureId,
        step: "compose",
        kind: "compose",
        purpose: "build",
        system: prompt.body,
        user: this.guided(
          `Task: pages and blocks.\n${composeMessage({ brief: this.brief, spec: this.working, catalogue, attached: this.attached })}`,
        ),
        schema,
        maxTokens: STUDIO_LIMITS.unitOutputTokens,
        accept: (value) => {
          const answer = schema.parse(value);
          const ops = structureOps(this.working, answer, this.kit, this.brief);
          return this.acceptOps(ops === null ? null : withCoverage(this.working, ops, catalogue));
        },
        fallback: () => ({ ops: [coverageOp(this.working, catalogue)] }),
      };
    };
    const collections = (): ModelUnit<unknown> => ({
      unitId: collectionsId,
      step: "compose",
      kind: "compose",
      purpose: "build",
      system: prompt.body,
      user: this.guided(
        `Task: collections.\n${collectionsMessage({ brief: this.brief, spec: this.working })}`,
      ),
      schema: CollectionsAnswerSchema,
      maxTokens: STUDIO_LIMITS.unitOutputTokens,
      accept: (value) => {
        const answer = CollectionsAnswerSchema.parse(value);
        return this.acceptOps(withCoverage(this.working, collectionOps(answer), catalogue));
      },
      fallback: () => ({ ops: [coverageOp(this.working, catalogue)] }),
    });
    return isAppArchetype(this.working) ? [structure, collections] : [structure];
  }

  private acceptOps(ops: SpecOp[] | null): Acceptance {
    if (ops === null) return { ok: false, code: "op_invalid" };
    return checkOps(this.working, ops, this.kit.catalogue).ok
      ? { ok: true, ops }
      : { ok: false, code: "op_invalid" };
  }

  userUnitId(): string {
    return studioUnitId({
      runKey: this.runKey,
      step: "compose",
      kind: "user",
      extra: "user",
      promptVersion: 0,
    });
  }

  async settleUserUnit(ops: SpecOp[]): Promise<void> {
    const unitId = this.userUnitId();
    if (this.settled.has(unitId)) return;
    if (ops.length > 0) {
      const checked = checkOps(this.working, ops, this.kit.catalogue);
      if (!checked.ok) throw new FatalStepError("edits_invalid", STUDIO_RUN_COPY.editsInvalid);
    }
    await this.settle(userUnit({ unitId, step: "compose", ops }));
  }

  editUnitId(): string {
    return studioUnitId({
      runKey: this.runKey,
      step: "compose",
      kind: "edit",
      extra: "edit",
      promptVersion: this.prompt("studioEdit").version,
    });
  }

  editUnit(request: string): ModelUnit<unknown> {
    const prompt = this.prompt("studioEdit");
    const catalogue = this.kit.catalogue;
    const schema = editAnswerSchema(
      blockTypesFor(catalogue, this.working),
      catalogue.themes.map((theme) => theme.id),
    );
    return {
      unitId: this.editUnitId(),
      step: "compose",
      kind: "edit",
      purpose: "build",
      system: prompt.body,
      user: this.guided(
        editMessage({
          request,
          target: this.input.mode === "change" ? this.input.target : undefined,
          spec: this.working,
          catalogue,
          attached: this.attached,
        }),
      ),
      schema,
      maxTokens: STUDIO_LIMITS.unitOutputTokens,
      accept: (value) =>
        this.acceptOps(editOps(this.working, schema.parse(value), this.kit, this.brief)),
      fallback: () => ({ ops: [] }),
    };
  }

  fillTargets(): BlockRef[] {
    const spec = this.working;
    const catalogue = this.kit.catalogue;
    const eligible = (ref: BlockRef) => {
      const block = spec.pages
        .find((page) => page.id === ref.pageId)
        ?.blocks.find((candidate) => candidate.id === ref.blockId);
      return block !== undefined && needsModel(blockDefinition(catalogue, block.type));
    };
    if (this.input.mode === "create")
      return spec.pages
        .flatMap((page) =>
          page.blocks
            .filter((block) => block.source !== "user")
            .map((block) => ({ pageId: page.id, blockId: block.id })),
        )
        .filter(eligible)
        .slice(0, STUDIO_LIMITS.createBlocks);
    const edit = this.settled.get(this.editUnitId());
    if (edit === undefined) return [];
    return changeFillTargets(edit.ops).filter(eligible).slice(0, STUDIO_LIMITS.opsPerChange);
  }

  fillUnit(
    ref: BlockRef,
    round: { kind: "fill" } | { kind: "fix"; round: number; report: Reported },
  ): ModelUnit<unknown> | null {
    const spec = this.working;
    const catalogue = this.kit.catalogue;
    const block = spec.pages
      .find((page) => page.id === ref.pageId)
      ?.blocks.find((candidate) => candidate.id === ref.blockId);
    const definition = block === undefined ? undefined : blockDefinition(catalogue, block.type);
    if (block === undefined || definition === undefined || !needsModel(definition)) return null;
    const fix = round.kind === "fix";
    const prompt = this.prompt(fix ? "studioFix" : "studioFill");
    const failing = fix ? this.failingFor(round.report, ref) : [];
    const unitId = studioUnitId({
      runKey: this.runKey,
      step: fix ? "fix" : "fill",
      kind: fix ? "fix" : "fill",
      target: ref,
      extra: fix
        ? {
            type: block.type,
            round: round.round,
            after: round.report.payload.specHash,
            checks: failing.map((item) => item.check).sort(),
          }
        : { type: block.type },
      promptVersion: prompt.version,
    });
    const user = fillMessage({
      brief: this.brief,
      spec,
      catalogue,
      target: ref,
      words: this.words(),
      ...(this.input.mode === "change" && this.input.request !== undefined
        ? { instruction: this.input.request }
        : {}),
      content: this.input.mode === "create" ? this.input.content : undefined,
      stored: this.storedFacts(),
      attached: this.attached,
      scrub: this.scrubber(),
      showCurrent: fix || this.inBase(ref),
      ...(fix ? { failing } : {}),
    });
    if (user === null) return null;
    const schema = fillAnswerSchema(definition);
    const guided = this.guided(user);
    return {
      unitId,
      step: fix ? "fix" : "fill",
      kind: fix ? "fix" : "fill",
      target: ref,
      purpose: (fix ? "fix" : "build") satisfies CallPurpose,
      system: prompt.body,
      user: guided,
      schema,
      maxTokens: STUDIO_LIMITS.unitOutputTokens,
      accept: (value) => this.acceptSlots(ref, definition, value as Slots),
      fallback: () => ({ ops: this.defaultFill(ref, definition) }),
    };
  }

  private inBase(ref: BlockRef): boolean {
    return (
      this.base.spec.pages
        .find((page) => page.id === ref.pageId)
        ?.blocks.some((block) => block.id === ref.blockId) === true
    );
  }

  private currentBlock(ref: BlockRef): Block | undefined {
    return this.working.pages
      .find((page) => page.id === ref.pageId)
      ?.blocks.find((candidate) => candidate.id === ref.blockId);
  }

  private acceptSlots(ref: BlockRef, definition: BlockDefinition, written: Slots): Acceptance {
    const block = this.currentBlock(ref);
    if (block === undefined) return { ok: false, code: "slot_invalid" };
    const slots = mergeSlots(definition, block.slots, written);
    const scope = { spec: this.working, catalogue: this.kit.catalogue };
    if (validateSlots(definition, slots, scope).length > 0)
      return { ok: false, code: "slot_invalid" };
    const ops: SpecOp[] = [
      {
        op: "set_slots",
        pageId: ref.pageId,
        blockId: ref.blockId,
        slots,
        source: "model",
        ...(proofBlock(definition) ? { sample: true } : {}),
      },
    ];
    return checkOps(this.working, ops, this.kit.catalogue).ok
      ? { ok: true, ops }
      : { ok: false, code: "slot_invalid" };
  }

  private defaultFill(ref: BlockRef, definition: BlockDefinition): SpecOp[] {
    const block = this.currentBlock(ref);
    if (block === undefined) return [];
    const scope = { spec: this.working, catalogue: this.kit.catalogue };
    if (validateSlots(definition, block.slots, scope).length === 0) return [];
    const made = this.studio.scaffolder.defaultBlock({
      spec: this.working,
      brief: this.brief,
      type: block.type,
      blockId: block.id,
    });
    if (made === null) return [];
    const ops: SpecOp[] = [
      {
        op: "set_slots",
        pageId: ref.pageId,
        blockId: ref.blockId,
        slots: made.slots,
        source: "default",
        ...(made.sample === true || proofBlock(definition) ? { sample: true } : {}),
      },
    ];
    return checkOps(this.working, ops, this.kit.catalogue).ok ? ops : [];
  }

  private failingFor(report: Reported, ref: BlockRef) {
    const results = report.report?.results ?? [];
    const named = report.payload.failing.filter(
      (item) => item.pageId === ref.pageId && item.blockId === ref.blockId,
    );
    return named.map((item) => {
      const detail = results.find(
        (result) =>
          result.id === item.checkId &&
          result.pageId === item.pageId &&
          result.blockId === item.blockId,
      );
      return {
        check: item.checkId,
        title: detail?.title ?? item.checkId,
        evidence: detail?.evidence ?? "",
      };
    });
  }

  private async datasetTables(): Promise<Map<string, DatasetTable>> {
    const wanted = new Set(this.working.datasets.map((dataset) => dataset.blobSha256));
    if (this.tables !== undefined && [...wanted].every((sha) => this.tables?.has(sha)))
      return this.tables;
    const input = this.input;
    const read = async (sha: string) =>
      (await this.studio.store.getBlob(input.projectId, sha)) ??
      (input.mode === "branch"
        ? await this.studio.store.getBlob(input.sourceProjectId, sha)
        : null);
    const loaded = await loadDatasetTables(this.working, read);
    this.tables = loaded.tables;
    return loaded.tables;
  }

  async compile(): Promise<Compiled> {
    const spec = this.working;
    const hash = specHash(spec);
    const known = this.compiled.get(hash);
    if (known !== undefined) return known;
    const datasets = await this.datasetTables();
    const result: CompileResult = this.studio.compiler.compile(spec, "preview", { datasets });
    if (!result.ok) throw new FatalStepError("compile_failed", STUDIO_RUN_COPY.compileFailed);
    const compiled = { files: result.files, manifest: result.manifest };
    this.compiled.set(hash, compiled);
    return compiled;
  }

  latestReport(): Reported | undefined {
    return this.reports.at(-1);
  }

  async check(round: number): Promise<Reported> {
    const spec = this.working;
    const hash = specHash(spec);
    const known = this.reports.find(
      (entry) => entry.payload.round === round && entry.payload.specHash === hash,
    );
    if (known !== undefined) return known;
    const compiled = await this.compile();
    const report = this.studio.checker.check({
      spec,
      files: compiled.files,
      manifest: compiled.manifest,
      datasets: await this.datasetTables(),
      brief: this.brief,
      round,
    });
    const artifactId = await this.publish(STUDIO_ARTIFACT_KINDS.checks, "check", "Checks", report);
    const payload = StudioChecksReportedPayloadSchema.parse({
      specHash: report.specHash,
      outputHash: report.outputHash,
      round,
      summary: report.summary,
      gate: report.gate,
      failing: report.results
        .filter((result) => result.tier === "static" && result.status === "fail")
        .slice(0, 40)
        .map((result) => ({
          checkId: result.id,
          ...(result.pageId === undefined ? {} : { pageId: result.pageId }),
          ...(result.blockId === undefined ? {} : { blockId: result.blockId }),
        })),
      artifactId,
    });
    await this.ctx.emitter.emit({
      runId: this.ctx.runId,
      type: "studio.checks.reported",
      stepId: round === 0 ? "check" : "fix",
      payload,
    });
    const entry = { payload, report };
    this.reports.push(entry);
    return entry;
  }

  fixTargets(report: Reported): BlockRef[] {
    const spec = this.working;
    const catalogue = this.kit.catalogue;
    const fixable = new Set(
      (report.report?.results ?? [])
        .filter((result) => result.status === "fail" && result.fixable)
        .map((result) => `${result.id}|${result.pageId ?? ""}|${result.blockId ?? ""}`),
    );
    const targets = new Map<string, BlockRef>();
    for (const item of report.payload.failing) {
      if (item.pageId === undefined || item.blockId === undefined) continue;
      if (
        report.report !== undefined &&
        !fixable.has(`${item.checkId}|${item.pageId}|${item.blockId}`)
      )
        continue;
      const block = spec.pages
        .find((page) => page.id === item.pageId)
        ?.blocks.find((candidate) => candidate.id === item.blockId);
      if (block === undefined || block.source === "user") continue;
      if (!needsModel(blockDefinition(catalogue, block.type))) continue;
      targets.set(`${item.pageId}/${item.blockId}`, {
        pageId: item.pageId,
        blockId: item.blockId,
      });
    }
    return [...targets.values()];
  }

  budgetRanOut(): boolean {
    return [...this.settled.values()].some((unit) => unit.failures.includes("budget_exhausted"));
  }

  private latestArtifact(kind: string): ExistingArtifact | undefined {
    return [...this.artifacts.values()].filter((artifact) => artifact.kind === kind).at(-1);
  }

  async publish(kind: string, stepId: string, title: string, content: unknown): Promise<string> {
    const previous = this.latestArtifact(kind);
    if (previous !== undefined) {
      const version = previous.version + 1;
      this.artifacts.set(previous.artifactId, { ...previous, version, content });
      await this.ctx.emitter.emit({
        runId: this.ctx.runId,
        type: "artifact.updated",
        stepId,
        payload: { artifactId: previous.artifactId, version, title, content },
      });
      return previous.artifactId;
    }
    const artifactId = crypto.randomUUID();
    this.artifacts.set(artifactId, { artifactId, kind, version: 1, content, stepId });
    await this.ctx.emitter.emit({
      runId: this.ctx.runId,
      type: "artifact.created",
      stepId,
      payload: { artifactId, kind, title, version: 1, content },
    });
    return artifactId;
  }

  hasArtifact(kind: string): boolean {
    return this.latestArtifact(kind) !== undefined;
  }

  private label(): string {
    const input = this.input;
    if (input.mode === "create") return "First build";
    if (input.mode === "branch") return `Branched from version ${String(this.base.number)}`;
    if (input.restoreVersionId !== undefined) return `Restored v${String(this.base.number)}`;
    if (input.ops !== undefined)
      return `Direct edits (${String(input.ops.length)} change${input.ops.length === 1 ? "" : "s"})`;
    const request = (input.request ?? "").replace(/\s+/g, " ").trim();
    return `Change: ${request.length > 110 ? `${request.slice(0, 109)}…` : request}`;
  }

  private parentVersionId(): string | null {
    const input = this.input;
    if (input.mode === "create") return input.scaffoldVersionId;
    if (input.mode === "branch") return null;
    return input.parentVersionId;
  }

  async finalise(): Promise<StudioOutcome> {
    const spec = this.working;
    const rebuilt = rebuildRunSpec(this.input, this.log, this.base.spec).spec;
    if (specHash(rebuilt) !== specHash(spec))
      throw new FatalStepError(
        "rebuild_mismatch",
        "The version rebuilt from this run's units differs from the working version",
      );
    if (this.input.mode === "change" && this.loaded?.parentSpecHash === specHash(spec))
      return this.unchanged();
    const compiled = await this.compile();
    const latest = this.latestReport();
    const report =
      latest?.payload.specHash === compiled.manifest.specHash
        ? latest
        : await this.check(this.reports.length);
    const status: VersionStatus =
      report.payload.gate === "pass" && !this.budgetRanOut() ? "checked" : "partial";
    const counts = fillCounts(spec);
    const mode = generationMode(counts);
    const projectId = this.input.projectId;
    const prior = (await this.studio.store.listVersions(projectId)).find(
      (version) => version.runId === this.ctx.runId && version.id !== this.base.id,
    );
    let committed = prior;
    if (committed === undefined) {
      const result = await this.studio.store.commitVersion({
        id: this.studio.newId(),
        projectId,
        parentVersionId: this.parentVersionId(),
        runId: this.ctx.runId,
        label: this.label(),
        spec,
        specHash: compiled.manifest.specHash,
        outputHash: compiled.manifest.outputHash,
        kitVersion: compiled.manifest.kitVersion,
        mode,
        status,
        checks: report.payload.summary,
      });
      if (!result.ok) {
        if (result.refusal === "unchanged") return this.unchanged();
        return {
          kind: "refused",
          code: result.refusal,
          message: REFUSAL_COPY[result.refusal] ?? STUDIO_RUN_COPY.refused,
        };
      }
      committed = result.value;
    }
    const version = committed;
    const artifact = StudioVersionArtifactSchema.parse({
      projectId,
      versionId: version.id,
      number: version.number,
      parentVersionId: version.parentVersionId,
      name: spec.name,
      archetype: spec.archetype,
      label: version.label,
      specHash: version.specHash,
      outputHash: version.outputHash,
      kitVersion: version.kitVersion,
      mode: version.mode,
      status: version.status,
      pages: spec.pages.map((page) => ({
        id: page.id,
        path: page.path,
        title: page.title,
        blocks: page.blocks.length,
      })),
      blocks: counts,
      requirements: spec.requirements,
      unsupported: spec.unsupported,
      checks: version.checks,
      usage: {
        modelCalls: this.ledger.used.calls,
        tokens: this.ledger.used.tokens,
        yields: this.yields,
        fixRounds: this.fixRounds,
      },
      studioPath: studioPath(projectId, version.id),
    });
    const alreadyLogged = this.log.some(
      (event) =>
        event.type === "studio.version.committed" &&
        (event.payload as StudioVersionCommittedPayload).versionId === version.id,
    );
    if (!alreadyLogged) {
      const artifactId = await this.publish(
        STUDIO_ARTIFACT_KINDS.version,
        "finalise",
        `${spec.name}, version ${String(version.number)}`,
        artifact,
      );
      const payload: StudioVersionCommittedPayload = {
        projectId,
        versionId: version.id,
        number: version.number,
        parentVersionId: version.parentVersionId,
        specHash: version.specHash,
        outputHash: version.outputHash,
        kitVersion: version.kitVersion,
        mode: version.mode,
        status: version.status,
        blocks: counts,
        artifactId,
      };
      const event = {
        runId: this.ctx.runId,
        type: "studio.version.committed" as const,
        stepId: "finalise",
        payload,
      };
      this.log.push(event);
      await this.ctx.emitter.emit(event);
    }
    return {
      kind: "committed",
      summary:
        this.input.mode === "change" && this.input.restoreVersionId !== undefined
          ? this.restoreSummary(version, report)
          : this.summary(version, counts, report),
    };
  }

  private unchanged(): StudioOutcome {
    const edit = this.settled.get(this.editUnitId());
    const modelFailed = edit?.source === "default" && edit.failures.length > 0;
    return {
      kind: "unchanged",
      summary: modelFailed
        ? `${STUDIO_COPY.modelCapacity} ${STUDIO_COPY.unchanged}`
        : STUDIO_COPY.unchanged,
    };
  }

  private restoreSummary(version: { number: number }, report: Reported): string {
    const summary = report.payload.summary;
    const total = summary.passed + summary.failed;
    return `Restored v${String(this.base.number)} of ${this.working.name} as version ${String(version.number)}, with no model call; ${String(summary.passed)} of ${String(total)} checks passed.`;
  }

  private summary(
    version: { number: number; mode: string; status: VersionStatus },
    counts: ReturnType<typeof fillCounts>,
    report: Reported,
  ): string {
    const badge =
      version.mode === "fallback"
        ? `${STUDIO_COPY.fallback.badge}. `
        : version.mode === "mixed"
          ? `${STUDIO_COPY.mixed.badge}. `
          : "";
    const open = version.status === "partial" ? ` ${STUDIO_COPY.partial.badge}.` : "";
    const summary = report.payload.summary;
    const total = summary.passed + summary.failed;
    return `${badge}Version ${String(version.number)} of ${this.working.name}: ${String(counts.total)} block${counts.total === 1 ? "" : "s"} (${String(counts.model)} written by a model, ${String(counts.default)} by code, ${String(counts.user)} by you); ${String(summary.passed)} of ${String(total)} checks passed.${open}`;
  }
}

export type { Reported };
