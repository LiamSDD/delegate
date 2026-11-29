"use client";

import {
  blockDefinition,
  LINK_MAX_CHARS,
  parseStudioLink,
  STUDIO_LIMITS,
  type Block,
  type KitCatalogue,
  type ProjectSpec,
  type ScalarSlotDefinition,
  type SlotDefinition,
} from "@delegate/studio";
import { ArrowDown, ArrowUp, Redo2, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useId, useState, type Dispatch } from "react";

import { describeOp, draftOps, type DraftAction, type EditDraft } from "@/lib/studio/draft";
import { WORKBENCH_COPY } from "@/lib/studio/notices";
import { cn } from "@/lib/utils";

import { badgeClass } from "./notice";

const EDITABLE_KINDS = new Set([
  "text",
  "longtext",
  "link",
  "enum",
  "number",
  "boolean",
  "icon",
  "page-ref",
]);

type Value = string | number | boolean;

interface ScalarField {
  slot: string;
  label: string;
  kind: ScalarSlotDefinition["kind"];
  maxChars: number;
  options: readonly string[];
  min?: number;
  max?: number;
}

function editable(definition: SlotDefinition): definition is ScalarSlotDefinition {
  return definition.kind !== "list" && EDITABLE_KINDS.has(definition.kind);
}

function looksLikeText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !/^(?:#|\/|https?:|mailto:)/.test(value) &&
    !/^[a-z][a-z0-9-]*$/.test(value)
  );
}

function humanise(name: string): string {
  const spaced = name
    .replace(/([A-Z])/g, " $1")
    .replace(/-/g, " ")
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function scalarOf(slot: ScalarSlotDefinition, catalogue: KitCatalogue | null): ScalarField {
  return {
    slot: slot.name,
    label: slot.label,
    kind: slot.kind,
    maxChars:
      slot.maxChars ?? (slot.kind === "link" ? LINK_MAX_CHARS : STUDIO_LIMITS.slotTextChars),
    options: slot.kind === "icon" ? (catalogue?.icons ?? []) : (slot.options ?? []),
    ...(slot.min === undefined ? {} : { min: slot.min }),
    ...(slot.max === undefined ? {} : { max: slot.max }),
  };
}

function scalarFields(block: Block, catalogue: KitCatalogue | null): ScalarField[] {
  const definition = catalogue === null ? undefined : blockDefinition(catalogue, block.type);
  if (definition !== undefined)
    return definition.slots
      .filter(editable)
      .filter((slot) => slot.name !== "recipient")
      .map((slot) => scalarOf(slot, catalogue));
  return Object.entries(block.slots)
    .filter(([, value]) => looksLikeText(value))
    .map(([slot]) => ({
      slot,
      label: humanise(slot),
      kind: "text" as const,
      maxChars: STUDIO_LIMITS.slotTextChars,
      options: [],
    }));
}

interface ListField {
  slot: string;
  label: string;
  fields: ScalarField[];
}

function listFields(block: Block, catalogue: KitCatalogue | null): ListField[] {
  const definition = catalogue === null ? undefined : blockDefinition(catalogue, block.type);
  if (definition !== undefined)
    return definition.slots
      .filter((slot) => slot.kind === "list")
      .map((slot) => ({
        slot: slot.name,
        label: slot.label,
        fields: slot.item.filter(editable).map((field) => scalarOf(field, catalogue)),
      }))
      .filter((slot) => slot.fields.length > 0);
  const lists: ListField[] = [];
  for (const [slot, value] of Object.entries(block.slots)) {
    if (!Array.isArray(value)) continue;
    const names = [...new Set(value.flatMap((item) => Object.keys(item)))];
    const fields = names
      .filter((field) => value.some((item) => looksLikeText(item[field])))
      .map((field): ScalarField => ({
        slot: field,
        label: humanise(field),
        kind: "text",
        maxChars: 400,
        options: [],
      }));
    if (fields.length > 0) lists.push({ slot, label: humanise(slot), fields });
  }
  return lists;
}

function hasRecipient(block: Block, catalogue: KitCatalogue | null): boolean {
  const definition = catalogue === null ? undefined : blockDefinition(catalogue, block.type);
  return (
    definition?.slots.some((slot) => slot.name === "recipient" && slot.kind === "link") === true
  );
}

export function linkProblem(raw: string, spec: ProjectSpec): string | null {
  const value = raw.trim();
  if (value === "") return null;
  const parsed = parseStudioLink(value);
  if (!parsed.ok) return "Use a page of this site, an https:// address, mailto: or tel:.";
  if (parsed.link.kind === "page") {
    const pageId = parsed.link.pageId;
    if (!spec.pages.some((page) => page.id === pageId)) return "That page is not in this project.";
  }
  return null;
}

export function recipientProblem(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  return parseStudioLink(`mailto:${value}`).ok
    ? null
    : "Enter an e-mail address like name@example.com.";
}

function TextInput({
  label,
  value,
  long,
  maxChars,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  long: boolean;
  maxChars: number;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {long ? (
        <textarea
          id={id}
          value={value}
          maxLength={maxChars}
          rows={2}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className="field field-area min-h-16"
        />
      ) : (
        <input
          id={id}
          value={value}
          maxLength={maxChars}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className="field"
        />
      )}
    </div>
  );
}

function useEcho(value: string): [string, (next: string) => void] {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  return [text, setText];
}

function LinkInput({
  label,
  value,
  spec,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  spec: ProjectSpec;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const listId = useId();
  const hintId = useId();
  const [text, setText] = useEcho(value);
  const problem = linkProblem(text, spec);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        id={id}
        value={text}
        list={listId}
        maxLength={LINK_MAX_CHARS}
        disabled={disabled}
        spellCheck={false}
        aria-invalid={problem !== null}
        aria-describedby={hintId}
        placeholder="page:contact, https://… or mailto:…"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (next.trim() !== "" && linkProblem(next, spec) === null) onChange(next.trim());
        }}
        className="field font-mono text-xs"
      />
      <datalist id={listId}>
        {spec.pages.map((page) => (
          <option key={page.id} value={`page:${page.id}`}>
            {page.title}
          </option>
        ))}
      </datalist>
      <p id={hintId} className={cn("field-hint", problem === null ? "" : "text-danger")}>
        {problem ?? "A page of this site, an https:// address, mailto: or tel:."}
      </p>
    </div>
  );
}

function ChoiceInput({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const known = options.some((option) => option.value === value);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="field"
      >
        {known ? null : <option value={value}>{value === "" ? "Not set" : value}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function NumberInput({
  label,
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  label: string;
  value: number | null;
  min?: number | undefined;
  max?: number | undefined;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(value === null ? "" : String(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (Number(text) !== value) setText(value === null ? "" : String(value));
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        value={text}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
          const next = event.target.valueAsNumber;
          if (!Number.isFinite(next)) return;
          if (min !== undefined && next < min) return;
          if (max !== undefined && next > max) return;
          onChange(next);
        }}
        className="field tabular"
      />
    </div>
  );
}

function ToggleInput({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-text">
      <input
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="size-4 accent-accent"
      />
      {label}
    </label>
  );
}

function ScalarEditor({
  field,
  value,
  label,
  spec,
  disabled,
  onChange,
}: {
  field: ScalarField;
  value: unknown;
  label: string;
  spec: ProjectSpec;
  disabled: boolean;
  onChange: (value: Value) => void;
}) {
  const text = typeof value === "string" ? value : "";
  switch (field.kind) {
    case "text":
    case "longtext":
      return (
        <TextInput
          label={label}
          long={field.kind === "longtext"}
          maxChars={field.maxChars}
          disabled={disabled}
          value={text}
          onChange={onChange}
        />
      );
    case "link":
      return (
        <LinkInput label={label} spec={spec} disabled={disabled} value={text} onChange={onChange} />
      );
    case "enum":
    case "icon":
      return (
        <ChoiceInput
          label={label}
          disabled={disabled}
          value={text}
          options={field.options.map((option) => ({ value: option, label: humanise(option) }))}
          onChange={onChange}
        />
      );
    case "page-ref":
      return (
        <ChoiceInput
          label={label}
          disabled={disabled}
          value={text}
          options={spec.pages.map((page) => ({ value: page.id, label: page.title }))}
          onChange={onChange}
        />
      );
    case "number":
      return (
        <NumberInput
          label={label}
          disabled={disabled}
          value={typeof value === "number" ? value : null}
          min={field.min}
          max={field.max}
          onChange={onChange}
        />
      );
    case "boolean":
      return (
        <ToggleInput label={label} disabled={disabled} value={value === true} onChange={onChange} />
      );
    default:
      return null;
  }
}

function RecipientCallout({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const hintId = useId();
  const current = value.startsWith("mailto:") ? value.slice("mailto:".length) : "";
  const [text, setText] = useEcho(current);
  const problem = recipientProblem(text);
  const connected = current !== "";
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border px-3 py-2.5",
        connected ? "border-border bg-surface-2" : "border-warning/30 bg-warning-soft",
      )}
    >
      <p className={cn("text-xs text-pretty", connected ? "text-text-muted" : "text-warning")}>
        {connected
          ? "On the exported or hosted site, this form opens the visitor's e-mail app addressed to you. The preview never sends anything."
          : "This form is not connected yet: messages go nowhere until you add the e-mail address they should reach."}
      </p>
      <label htmlFor={id} className="field-label">
        Send messages to
      </label>
      <input
        id={id}
        type="email"
        value={text}
        disabled={disabled}
        autoComplete="email"
        spellCheck={false}
        aria-invalid={problem !== null}
        aria-describedby={problem === null ? undefined : hintId}
        placeholder="you@example.com"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (next.trim() !== "" && recipientProblem(next) === null)
            onChange(`mailto:${next.trim()}`);
        }}
        className="field"
      />
      {problem === null ? null : (
        <p id={hintId} className="field-hint text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}

const SOURCE_CHIP = {
  model: { label: "by a model", tone: "accent" },
  default: { label: "by code", tone: "warning" },
  user: { label: "by you", tone: "neutral" },
} as const;

export function EditPanel({
  draft,
  dispatch,
  catalogue,
  pageId,
  disabled,
}: {
  draft: EditDraft;
  dispatch: Dispatch<DraftAction>;
  catalogue: KitCatalogue | null;
  pageId: string | null;
  disabled: boolean;
}) {
  const page =
    draft.working.pages.find((candidate) => candidate.id === pageId) ?? draft.working.pages[0];
  const themes = catalogue?.themes ?? [];
  const theme = themes.find((candidate) => candidate.id === draft.working.theme.themeId);
  const themeId = useId();
  const accentId = useId();
  return (
    <div className="@container mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-7 px-4 pt-6 pb-10 @md:px-6">
      <div className="flex flex-col gap-1">
        <h2 className="title-section">Edit directly</h2>
        <p className="text-sm text-text-muted text-pretty">
          No model is called. Change words, links, the form&apos;s e-mail address, icons, layouts,
          block order and colours; edits collect as unsaved changes and become one version when you
          save or leave editing. {WORKBENCH_COPY.draftPreview}
        </p>
      </div>
      {disabled ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
          {WORKBENCH_COPY.editsDisabledRun}
        </p>
      ) : null}
      <section aria-labelledby="edit-theme" className="flex flex-col gap-3">
        <h3 id="edit-theme" className="eyebrow">
          Theme
        </h3>
        {themes.length === 0 ? (
          <p className="text-xs text-text-muted">
            The theme list comes from the kit, which this deployment has not loaded.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={themeId} className="field-label">
                Theme
              </label>
              <select
                id={themeId}
                value={draft.working.theme.themeId}
                disabled={disabled}
                onChange={(event) => {
                  dispatch({ type: "set_theme", theme: { themeId: event.target.value } });
                }}
                className="field"
              >
                {themes.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name} ({candidate.mode})
                  </option>
                ))}
              </select>
            </div>
            {theme === undefined || theme.accents.length < 2 ? null : (
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={accentId} className="field-label">
                  Accent
                </label>
                <select
                  id={accentId}
                  value={draft.working.theme.accent ?? theme.accents[0]}
                  disabled={disabled}
                  onChange={(event) => {
                    dispatch({ type: "set_theme", theme: { accent: event.target.value } });
                  }}
                  className="field"
                >
                  {theme.accents.map((accent) => (
                    <option key={accent} value={accent}>
                      {accent}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
      </section>
      {page === undefined ? null : (
        <section aria-labelledby="edit-blocks" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="edit-blocks" className="eyebrow">
              Blocks on {page.title}
            </h3>
            {draft.working.pages.length < 2 ? null : (
              <ToggleInput
                label="Show this page in the menu"
                disabled={disabled}
                value={page.showInNav}
                onChange={(showInNav) => {
                  dispatch({ type: "set_page", pageId: page.id, showInNav });
                }}
              />
            )}
          </div>
          {page.blocks.length === 0 ? (
            <p className="text-xs text-text-muted">This page has no blocks left.</p>
          ) : null}
          <ol className="stagger flex flex-col gap-3">
            {page.blocks.map((block, index) => {
              const definition =
                catalogue === null ? undefined : blockDefinition(catalogue, block.type);
              const source = SOURCE_CHIP[block.source];
              return (
                <li key={block.id} className="card flex min-w-0 flex-col gap-3.5 p-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="flex min-w-0 flex-1 basis-32 items-baseline gap-2">
                      <span className="title-card truncate">{definition?.title ?? block.type}</span>
                      <span className="truncate font-mono text-2xs text-text-subtle">
                        {block.id}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className={badgeClass(source.tone)}>{source.label}</span>
                      {block.sample === true ? (
                        <span className={badgeClass("warning")}>sample</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="-mt-1 flex gap-1">
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs btn-icon"
                      disabled={disabled || index === 0}
                      onClick={() => {
                        dispatch({
                          type: "move_block",
                          pageId: page.id,
                          blockId: block.id,
                          delta: -1,
                        });
                      }}
                      aria-label={`Move ${block.id} up`}
                    >
                      <ArrowUp className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs btn-icon"
                      disabled={disabled || index === page.blocks.length - 1}
                      onClick={() => {
                        dispatch({
                          type: "move_block",
                          pageId: page.id,
                          blockId: block.id,
                          delta: 1,
                        });
                      }}
                      aria-label={`Move ${block.id} down`}
                    >
                      <ArrowDown className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-xs btn-icon ml-auto"
                      disabled={disabled}
                      onClick={() => {
                        dispatch({ type: "remove_block", pageId: page.id, blockId: block.id });
                      }}
                      aria-label={`Delete ${block.id}`}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {definition === undefined || definition.variants.length < 2 ? null : (
                    <ChoiceInput
                      label="Layout"
                      disabled={disabled}
                      value={block.variant ?? definition.variants[0] ?? ""}
                      options={definition.variants.map((variant) => ({
                        value: variant,
                        label: humanise(variant),
                      }))}
                      onChange={(variant) => {
                        dispatch({
                          type: "set_variant",
                          pageId: page.id,
                          blockId: block.id,
                          variant,
                        });
                      }}
                    />
                  )}
                  {hasRecipient(block, catalogue) ? (
                    <RecipientCallout
                      disabled={disabled}
                      value={typeof block.slots.recipient === "string" ? block.slots.recipient : ""}
                      onChange={(value) => {
                        dispatch({
                          type: "set_slot",
                          pageId: page.id,
                          blockId: block.id,
                          slot: "recipient",
                          value,
                        });
                      }}
                    />
                  ) : null}
                  {scalarFields(block, catalogue).map((field) => (
                    <ScalarEditor
                      key={field.slot}
                      field={field}
                      label={field.label}
                      spec={draft.working}
                      disabled={disabled}
                      value={block.slots[field.slot]}
                      onChange={(value) => {
                        dispatch({
                          type: "set_slot",
                          pageId: page.id,
                          blockId: block.id,
                          slot: field.slot,
                          value,
                        });
                      }}
                    />
                  ))}
                  {listFields(block, catalogue).map((list) => {
                    const items = block.slots[list.slot];
                    if (!Array.isArray(items)) return null;
                    return (
                      <fieldset
                        key={list.slot}
                        className="flex flex-col gap-3 border-t border-border pt-3"
                      >
                        <legend className="eyebrow pr-2">{list.label}</legend>
                        {items.map((item, itemIndex) => (
                          <div
                            key={itemIndex}
                            className="flex flex-col gap-3 border-l-2 border-border pl-3"
                          >
                            {list.fields
                              .filter((field) => item[field.slot] !== undefined)
                              .map((field) => (
                                <ScalarEditor
                                  key={field.slot}
                                  field={field}
                                  label={`${field.label} ${String(itemIndex + 1)}`}
                                  spec={draft.working}
                                  disabled={disabled}
                                  value={item[field.slot]}
                                  onChange={(value) => {
                                    dispatch({
                                      type: "set_item",
                                      pageId: page.id,
                                      blockId: block.id,
                                      slot: list.slot,
                                      index: itemIndex,
                                      field: field.slot,
                                      value,
                                    });
                                  }}
                                />
                              ))}
                          </div>
                        ))}
                      </fieldset>
                    );
                  })}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

export function DraftBar({
  draft,
  onSave,
  onDiscard,
  onUndo,
  onRedo,
  saving,
  error,
}: {
  draft: EditDraft;
  onSave: () => void;
  onDiscard: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  saving: boolean;
  error: string | null;
}) {
  const ops = draftOps(draft);
  if (ops.length === 0 && draft.future.length === 0 && draft.error === null && error === null)
    return null;
  return (
    <div
      role="region"
      aria-label="Unsaved changes"
      className="flex animate-fade-in flex-col gap-2 border-b border-warning/30 bg-warning-soft px-4 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-sm font-medium text-text">Unsaved changes</span>
        <span className="text-xs text-text-muted tabular">
          {ops.length} of {STUDIO_LIMITS.directEditOps} edits in one save
        </span>
        <span className="ml-auto flex gap-2">
          {onUndo === undefined ? null : (
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              onClick={onUndo}
              disabled={saving || draft.past.length === 0}
              aria-label="Undo the last edit"
              title="Undo the last edit"
            >
              <Undo2 aria-hidden="true" />
            </button>
          )}
          {onRedo === undefined ? null : (
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              onClick={onRedo}
              disabled={saving || draft.future.length === 0}
              aria-label="Redo the edit"
              title="Redo the edit"
            >
              <Redo2 aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onDiscard}
            disabled={saving || ops.length === 0}
          >
            Discard
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onSave}
            disabled={saving || ops.length === 0}
          >
            {saving ? (
              <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : null}
            {saving ? "Saving…" : "Save as a version"}
          </button>
        </span>
      </div>
      {ops.length === 0 ? null : (
        <details className="text-xs text-text-muted">
          <summary className="cursor-pointer font-medium select-none hover:text-text">
            What will be saved
          </summary>
          <ul className="mt-1 flex animate-fade-in flex-col gap-1 pl-4">
            {ops.map((op, index) => (
              <li key={index} className="list-disc">
                {describeOp(op, draft.base)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {draft.error === null ? null : (
        <p role="alert" className="text-xs text-warning">
          {draft.error}
        </p>
      )}
      {error === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
