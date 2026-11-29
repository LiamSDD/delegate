"use client";

import {
  GUIDANCE_LIMITS,
  PROJECT_CATEGORIES,
  STUDIO_API,
  type PageViews,
  type ProjectCategory,
  type ProjectSettings,
  type ProjectSettingsUpdate,
} from "@delegate/studio";
import { Copy, Download, Link2Off, RefreshCw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";

import { settingsClient, type Unpublished } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

import { actionButton, Eyebrow, primaryButton } from "../run/primitives";
import { StudioNotice } from "./notice";

export const CATEGORY_LABELS: Readonly<Record<ProjectCategory, string>> = {
  business: "Business",
  personal: "Personal",
  portfolio: "Portfolio",
  "internal-tool": "Internal tool",
  community: "Community",
  education: "Education",
  events: "Events",
  other: "Other",
};

const field =
  "w-full rounded-md border border-border bg-surface px-2.5 py-1.5 text-sm text-text outline-none placeholder:text-text-subtle focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] disabled:opacity-60";

type Loaded =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; settings: ProjectSettings };

export interface KitActions {
  rename: (name: string) => Promise<string | null>;
  duplicate: () => void;
  duplicating: boolean;
  canChange: string | null;
}

export function ProjectSettingsPanel({ projectId, kit }: { projectId: string; kit?: KitActions }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [draft, setDraft] = useState<ProjectSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [views, setViews] = useState<PageViews | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const [unpublished, setUnpublished] = useState<Unpublished | null>(null);
  const [unpublishing, setUnpublishing] = useState(false);
  const ids = { name: useId(), description: useId(), category: useId(), instructions: useId() };

  const load = useCallback(() => {
    void settingsClient.projectSettings(projectId).then((result) => {
      if (!result.ok) {
        setLoaded({ kind: "error", message: result.message });
        return;
      }
      setLoaded({ kind: "ready", settings: result.data });
      setDraft(result.data);
    });
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const settings = loaded.kind === "ready" ? loaded.settings : null;
  const analyticsOn = settings?.analytics === true;
  const tier = settings?.tier ?? null;
  useEffect(() => {
    if (!analyticsOn || tier !== "kit") return;
    void settingsClient.views(projectId).then((result) => {
      if (result.ok) setViews(result.data);
    });
  }, [analyticsOn, projectId, tier]);

  if (loaded.kind === "loading" || draft === null)
    return loaded.kind === "error" ? (
      <StudioNotice
        role="alert"
        tone="danger"
        title="Settings did not load"
        action={
          <button type="button" className={actionButton} onClick={load}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Try again
          </button>
        }
      >
        {loaded.message}
      </StudioNotice>
    ) : (
      <div aria-busy="true" className="flex flex-col gap-3">
        {[0, 1, 2].map((row) => (
          <span key={row} className="h-14 rounded-md bg-surface-2 motion-safe:animate-pulse" />
        ))}
      </div>
    );

  const current = settings ?? draft;
  const isKit = draft.tier === "kit";
  const changes: ProjectSettingsUpdate = {
    ...(draft.description !== current.description ? { description: draft.description } : {}),
    ...(draft.category !== current.category ? { category: draft.category } : {}),
    ...(draft.instructions !== current.instructions ? { instructions: draft.instructions } : {}),
    ...(draft.linkVisibility !== current.linkVisibility
      ? { linkVisibility: draft.linkVisibility }
      : {}),
    ...(draft.analytics !== current.analytics ? { analytics: draft.analytics } : {}),
    ...(!isKit && draft.name.trim() !== current.name ? { name: draft.name.trim() } : {}),
  };
  const renamed = isKit && draft.name.trim() !== current.name && draft.name.trim() !== "";
  const dirty = Object.keys(changes).length > 0 || renamed;

  const save = async () => {
    setSaving(true);
    setNotice(null);
    let message: string | null = null;
    if (Object.keys(changes).length > 0) {
      const result = await settingsClient.saveProjectSettings(projectId, changes);
      if (result.ok) {
        setLoaded({ kind: "ready", settings: result.data });
        setDraft((existing) =>
          existing === null ? result.data : { ...result.data, name: existing.name },
        );
      } else message = result.message;
    }
    if (message === null && renamed && kit !== undefined) {
      message = await kit.rename(draft.name.trim());
      if (message === null)
        setLoaded((existing) =>
          existing.kind === "ready"
            ? { kind: "ready", settings: { ...existing.settings, name: draft.name.trim() } }
            : existing,
        );
    }
    setSaving(false);
    setNotice(
      message === null
        ? {
            tone: "success",
            text: renamed ? "Saved. The new name is being saved as a version." : "Saved.",
          }
        : { tone: "danger", text: message },
    );
  };

  const remove = () => {
    setDeleting(true);
    void settingsClient.deleteProject(projectId).then((result) => {
      if (result.ok) {
        router.push("/studio");
        return;
      }
      setDeleting(false);
      setConfirmDelete(false);
      setNotice({ tone: "danger", text: result.message });
    });
  };

  const unpublish = () => {
    setUnpublishing(true);
    void settingsClient.unpublishAll(projectId).then((result) => {
      setUnpublishing(false);
      setConfirmUnpublish(false);
      if (result.ok) setUnpublished(result.data);
      else setNotice({ tone: "danger", text: result.message });
    });
  };

  const update = (change: Partial<ProjectSettings>) => {
    setDraft((existing) => (existing === null ? existing : { ...existing, ...change }));
    setNotice(null);
  };

  return (
    <form
      className="flex flex-col gap-6"
      aria-label="Project settings"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !saving) void save();
      }}
    >
      <Section title="Project">
        <label htmlFor={ids.name} className="text-xs text-text-muted">
          Name
        </label>
        <input
          id={ids.name}
          className={field}
          value={draft.name}
          maxLength={80}
          disabled={isKit && kit !== undefined && kit.canChange !== null}
          onChange={(event) => {
            update({ name: event.target.value });
          }}
        />
        {isKit ? (
          <p className="text-2xs text-text-subtle">
            {kit?.canChange ?? "A new name is saved as a direct edit, so it becomes a version."}
          </p>
        ) : null}
        <label htmlFor={ids.description} className="mt-2 text-xs text-text-muted">
          Description
        </label>
        <textarea
          id={ids.description}
          className={cn(field, "resize-y")}
          rows={2}
          maxLength={GUIDANCE_LIMITS.descriptionChars}
          value={draft.description}
          placeholder="What this project is for, in a sentence"
          onChange={(event) => {
            update({ description: event.target.value });
          }}
        />
        <label htmlFor={ids.category} className="mt-2 text-xs text-text-muted">
          Category
        </label>
        <select
          id={ids.category}
          className={field}
          value={draft.category}
          onChange={(event) => {
            const category = PROJECT_CATEGORIES.find((entry) => entry === event.target.value);
            if (category !== undefined) update({ category });
          }}
        >
          {PROJECT_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {CATEGORY_LABELS[category]}
            </option>
          ))}
        </select>
      </Section>

      <Section title="Project instructions">
        <label htmlFor={ids.instructions} className="text-xs text-text-muted text-pretty">
          Applied to every build, change, chat and plan of this project. They win over the
          workspace&apos;s instructions where the two disagree.
        </label>
        <textarea
          id={ids.instructions}
          className={cn(field, "min-h-28 resize-y font-mono text-xs")}
          maxLength={GUIDANCE_LIMITS.instructionsChars}
          value={draft.instructions}
          placeholder="Always write in British English. The audience is first-time dog owners."
          onChange={(event) => {
            update({ instructions: event.target.value });
          }}
        />
        <span className="self-end font-mono text-2xs text-text-subtle tabular">
          {draft.instructions.length}/{GUIDANCE_LIMITS.instructionsChars}
        </span>
      </Section>

      {isKit ? (
        <Section title="Links">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs text-text-muted">Share and public links</legend>
            {(
              [
                ["anyone", "Anyone with the link can open them"],
                ["paused", "Paused: links answer “not available” until you switch them back"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-start gap-2 text-sm text-text">
                <input
                  type="radio"
                  name={`visibility-${projectId}`}
                  className="mt-1 accent-[var(--accent)]"
                  checked={draft.linkVisibility === value}
                  onChange={() => {
                    update({ linkVisibility: value });
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <label className="mt-3 flex items-start gap-2 text-sm text-text">
            <input
              type="checkbox"
              className="mt-1 accent-[var(--accent)]"
              checked={draft.analytics}
              onChange={(event) => {
                update({ analytics: event.target.checked });
              }}
            />
            <span className="flex flex-col">
              Count visits to share and public links
              <span className="text-2xs text-text-subtle">
                One counter per day. No cookies, no addresses, nothing about the visitor is kept.
              </span>
            </span>
          </label>
          {analyticsOn && views !== null ? <ViewsChart views={views} /> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {confirmUnpublish ? (
              <>
                <span className="text-xs text-text-muted">
                  Revoke every share link, public page and embed of this project?
                </span>
                <button
                  type="button"
                  className={actionButton}
                  disabled={unpublishing}
                  onClick={unpublish}
                >
                  {unpublishing ? "Unpublishing…" : "Unpublish all"}
                </button>
                <button
                  type="button"
                  className={actionButton}
                  onClick={() => {
                    setConfirmUnpublish(false);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className={actionButton}
                onClick={() => {
                  setConfirmUnpublish(true);
                  setUnpublished(null);
                }}
              >
                <Link2Off className="size-3.5" aria-hidden="true" />
                Unpublish all links
              </button>
            )}
            {unpublished === null ? null : (
              <span role="status" className="text-xs text-text-muted">
                Revoked {unpublished.shareLinks} share, {unpublished.publicLinks} public and{" "}
                {unpublished.embeds} embed links.
              </span>
            )}
          </div>
        </Section>
      ) : null}

      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-surface py-3">
        <button type="submit" className={primaryButton} disabled={!dirty || saving}>
          {saving ? (
            <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
          ) : null}
          {saving ? "Saving…" : "Save settings"}
        </button>
        {dirty && !saving ? (
          <button
            type="button"
            className={actionButton}
            onClick={() => {
              setDraft(current);
              setNotice(null);
            }}
          >
            Undo changes
          </button>
        ) : null}
        {notice === null ? null : (
          <span
            role={notice.tone === "danger" ? "alert" : "status"}
            className={cn("text-xs", notice.tone === "danger" ? "text-danger" : "text-text-muted")}
          >
            {notice.text}
          </span>
        )}
      </div>

      <Section title="Project data">
        <div className="flex flex-wrap gap-2">
          {kit === undefined ? null : (
            <button
              type="button"
              className={actionButton}
              disabled={kit.duplicating}
              onClick={kit.duplicate}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              {kit.duplicating ? "Duplicating…" : "Duplicate"}
            </button>
          )}
          {isKit ? (
            <a href={STUDIO_API.export(projectId)} className={actionButton} download>
              <Download className="size-3.5" aria-hidden="true" />
              Export as a zip
            </a>
          ) : null}
        </div>
        <div className="mt-3 flex flex-col gap-2 rounded-md border border-danger/40 p-3">
          <p className="text-sm text-text">Delete this project</p>
          <p className="text-xs text-text-muted text-pretty">
            Removes every version, its share links, public pages, embeds and uploaded data. This
            cannot be undone.
          </p>
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={remove}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-danger bg-danger-soft px-3 text-sm font-medium text-danger hover:bg-danger-soft/70 disabled:opacity-60"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                {deleting ? "Deleting…" : `Delete “${current.name}” for good`}
              </button>
              <button
                type="button"
                className={actionButton}
                onClick={() => {
                  setConfirmDelete(false);
                }}
              >
                Keep it
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={cn(actionButton, "self-start text-danger")}
              onClick={() => {
                setConfirmDelete(true);
              }}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              Delete project…
            </button>
          )}
        </div>
      </Section>
    </form>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <Eyebrow className="mb-1">{title}</Eyebrow>
      {children}
    </section>
  );
}

function ViewsChart({ views }: { views: PageViews }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = lastDays(views, 30);
  const max = Math.max(1, ...days.map((day) => day.views));
  const focused = hover === null ? null : days[hover];
  return (
    <figure className="mt-3 flex flex-col gap-2" aria-label="Visits per day, last 30 days">
      <figcaption className="flex items-baseline justify-between gap-2 text-xs text-text-muted">
        <span>Visits per day, last 30 days</span>
        <span className="font-mono text-text tabular">
          {focused === null || focused === undefined
            ? `${String(views.total)} in total`
            : `${focused.day}: ${String(focused.views)}`}
        </span>
      </figcaption>
      <div
        className="flex h-20 items-end gap-0.5 border-b border-border"
        onMouseLeave={() => {
          setHover(null);
        }}
      >
        {days.map((day, index) => (
          <button
            key={day.day}
            type="button"
            aria-label={`${day.day}: ${String(day.views)} visits`}
            onMouseEnter={() => {
              setHover(index);
            }}
            onFocus={() => {
              setHover(index);
            }}
            onBlur={() => {
              setHover(null);
            }}
            className="flex h-full flex-1 items-end focus-visible:outline-none"
          >
            <span
              className={cn(
                "w-full rounded-t-[4px] transition-colors",
                hover === index ? "bg-accent" : "bg-accent/70",
              )}
              style={{
                height: day.views === 0 ? 1 : `${String(Math.max(4, (day.views / max) * 100))}%`,
              }}
            />
          </button>
        ))}
      </div>
      <div className="flex justify-between font-mono text-2xs text-text-subtle">
        <span>{days[0]?.day}</span>
        <span>{days.at(-1)?.day}</span>
      </div>
      <table className="sr-only">
        <caption>Visits per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Visits</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.day}>
              <td>{day.day}</td>
              <td>{day.views}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function lastDays(views: PageViews, count: number): { day: string; views: number }[] {
  const byDay = new Map(views.days.map((entry) => [entry.day, entry.views]));
  const today = new Date();
  const out: { day: string; views: number }[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const date = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - back),
    );
    const day = date.toISOString().slice(0, 10);
    out.push({ day, views: byDay.get(day) ?? 0 });
  }
  return out;
}
