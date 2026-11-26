"use client";

import {
  blockDefinition,
  STUDIO_LIMITS,
  type Block,
  type KitCatalogue,
  type ScalarSlotDefinition,
  type SlotDefinition,
} from "@delegate/studio";
import { ArrowDown, ArrowUp, RefreshCw, Save, Trash2, Undo2 } from "lucide-react";
import { useId, type Dispatch } from "react";

import { describeOp, draftOps, type DraftAction, type EditDraft } from "@/lib/studio/draft";
import { WORKBENCH_COPY } from "@/lib/studio/notices";
import { cn } from "@/lib/utils";

import { actionButton, Chip, Eyebrow, primaryButton } from "../run/primitives";

const TEXT_KINDS = new Set(["text", "longtext"]);

interface TextField {
  slot: string;
  label: string;
  long: boolean;
  maxChars: number;
}

function isText(definition: SlotDefinition): definition is ScalarSlotDefinition {
  return definition.kind !== "list" && TEXT_KINDS.has(definition.kind);
}

function looksLikeText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !/^(?:#|\/|https?:|mailto:)/.test(value) &&
    !/^[a-z][a-z0-9-]*$/.test(value)
  );
}

function slotText(block: Block, slot: string): string {
  const value = block.slots[slot];
  return typeof value === "string" ? value : "";
}

function humanise(name: string): string {
  const spaced = name.replace(/([A-Z])/g, " $1").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function scalarFields(block: Block, catalogue: KitCatalogue | null): TextField[] {
  const definition = catalogue === null ? undefined : blockDefinition(catalogue, block.type);
  if (definition !== undefined)
    return definition.slots.filter(isText).map((slot) => ({
      slot: slot.name,
      label: slot.label,
      long: slot.kind === "longtext",
      maxChars: slot.maxChars ?? STUDIO_LIMITS.slotTextChars,
    }));
  return Object.entries(block.slots)
    .filter(([, value]) => looksLikeText(value))
    .map(([slot, value]) => ({
      slot,
      label: humanise(slot),
      long: typeof value === "string" && value.length > 80,
      maxChars: STUDIO_LIMITS.slotTextChars,
    }));
}

interface ListField {
  slot: string;
  label: string;
  fields: TextField[];
}

function listFields(block: Block, catalogue: KitCatalogue | null): ListField[] {
  const definition = catalogue === null ? undefined : blockDefinition(catalogue, block.type);
  if (definition !== undefined)
    return definition.slots
      .filter((slot) => slot.kind === "list")
      .map((slot) => ({
        slot: slot.name,
        label: slot.label,
        fields: slot.item.filter(isText).map((field) => ({
          slot: field.name,
          label: field.label,
          long: field.kind === "longtext",
          maxChars: field.maxChars ?? STUDIO_LIMITS.slotTextChars,
        })),
      }))
      .filter((slot) => slot.fields.length > 0);
  const lists: ListField[] = [];
  for (const [slot, value] of Object.entries(block.slots)) {
    if (!Array.isArray(value)) continue;
    const names = [...new Set(value.flatMap((item) => Object.keys(item)))];
    const fields = names
      .filter((field) => value.some((item) => looksLikeText(item[field])))
      .map((field): TextField => ({
        slot: field,
        label: humanise(field),
        long: false,
        maxChars: 400,
      }));
    if (fields.length > 0) lists.push({ slot, label: humanise(slot), fields });
  }
  return lists;
}

function Field({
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
  const shared =
    "w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60";
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-2xs text-text-muted">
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
          className={cn(shared, "resize-y")}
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
          className={shared}
        />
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
    <div className="flex flex-col gap-4 px-3 py-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">Edit directly</h2>
        <p className="text-xs text-text-muted text-pretty">
          No model is called. Edits collect as unsaved changes and become one version when you save
          or leave editing. {WORKBENCH_COPY.draftPreview}
        </p>
      </div>
      {disabled ? <p className="text-xs text-warning">{WORKBENCH_COPY.editsDisabledRun}</p> : null}
      <section aria-labelledby="edit-theme" className="flex flex-col gap-2">
        <h3 id="edit-theme">
          <Eyebrow>Theme</Eyebrow>
        </h3>
        {themes.length === 0 ? (
          <p className="text-xs text-text-muted">
            The theme list comes from the kit, which this deployment has not loaded.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor={themeId} className="text-2xs text-text-muted">
                Theme
              </label>
              <select
                id={themeId}
                value={draft.working.theme.themeId}
                disabled={disabled}
                onChange={(event) => {
                  dispatch({ type: "set_theme", theme: { themeId: event.target.value } });
                }}
                className="h-8 rounded-md border border-border bg-surface px-2 text-sm"
              >
                {themes.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name} ({candidate.mode})
                  </option>
                ))}
              </select>
            </div>
            {theme === undefined || theme.accents.length < 2 ? null : (
              <div className="flex flex-col gap-1">
                <label htmlFor={accentId} className="text-2xs text-text-muted">
                  Accent
                </label>
                <select
                  id={accentId}
                  value={draft.working.theme.accent ?? theme.accents[0]}
                  disabled={disabled}
                  onChange={(event) => {
                    dispatch({ type: "set_theme", theme: { accent: event.target.value } });
                  }}
                  className="h-8 rounded-md border border-border bg-surface px-2 text-sm"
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
        <section aria-labelledby="edit-blocks" className="flex flex-col gap-2">
          <h3 id="edit-blocks">
            <Eyebrow>Blocks on {page.title}</Eyebrow>
          </h3>
          {page.blocks.length === 0 ? (
            <p className="text-xs text-text-muted">This page has no blocks left.</p>
          ) : null}
          <ol className="flex flex-col gap-2">
            {page.blocks.map((block, index) => {
              const definition =
                catalogue === null ? undefined : blockDefinition(catalogue, block.type);
              const source = SOURCE_CHIP[block.source];
              return (
                <li
                  key={block.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {definition?.title ?? block.type}
                      <span className="ml-1.5 font-mono text-2xs font-normal text-text-subtle">
                        {block.id}
                      </span>
                    </span>
                    <Chip tone={source.tone}>{source.label}</Chip>
                    {block.sample === true ? <Chip tone="warning">sample</Chip> : null}
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className={cn(actionButton, "h-7 px-2")}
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
                      className={cn(actionButton, "h-7 px-2")}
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
                      className={cn(actionButton, "ml-auto h-7 px-2 text-danger")}
                      disabled={disabled}
                      onClick={() => {
                        dispatch({ type: "remove_block", pageId: page.id, blockId: block.id });
                      }}
                      aria-label={`Delete ${block.id}`}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {scalarFields(block, catalogue).map((field) => (
                    <Field
                      key={field.slot}
                      label={field.label}
                      long={field.long}
                      maxChars={field.maxChars}
                      disabled={disabled}
                      value={slotText(block, field.slot)}
                      onChange={(value) => {
                        dispatch({
                          type: "set_text",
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
                        className="flex flex-col gap-2 border-t border-border pt-2"
                      >
                        <legend className="text-2xs text-text-muted">{list.label}</legend>
                        {items.map((item, itemIndex) => (
                          <div
                            key={itemIndex}
                            className="flex flex-col gap-1.5 border-l-2 border-border pl-2"
                          >
                            {list.fields
                              .filter((field) => typeof item[field.slot] === "string")
                              .map((field) => (
                                <Field
                                  key={field.slot}
                                  label={`${field.label} ${String(itemIndex + 1)}`}
                                  long={field.long}
                                  maxChars={field.maxChars}
                                  disabled={disabled}
                                  value={String(item[field.slot])}
                                  onChange={(value) => {
                                    dispatch({
                                      type: "set_item_text",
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
  saving,
  error,
}: {
  draft: EditDraft;
  onSave: () => void;
  onDiscard: () => void;
  saving: boolean;
  error: string | null;
}) {
  const ops = draftOps(draft);
  if (ops.length === 0 && draft.error === null && error === null) return null;
  return (
    <div
      role="region"
      aria-label="Unsaved changes"
      className="flex flex-col gap-2 border-b border-warning/30 bg-warning-soft px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Unsaved changes</span>
        <span className="font-mono text-2xs text-text-muted tabular">
          {ops.length} of {STUDIO_LIMITS.directEditOps} edits in one save
        </span>
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            className={actionButton}
            onClick={onDiscard}
            disabled={saving || ops.length === 0}
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            Discard
          </button>
          <button
            type="button"
            className={primaryButton}
            onClick={onSave}
            disabled={saving || ops.length === 0}
          >
            {saving ? (
              <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <Save className="size-3.5" aria-hidden="true" />
            )}
            {saving ? "Saving…" : "Save as a version"}
          </button>
        </span>
      </div>
      {ops.length === 0 ? null : (
        <details className="text-xs text-text-muted">
          <summary className="cursor-pointer select-none">What will be saved</summary>
          <ul className="mt-1 flex flex-col gap-0.5 pl-4">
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
