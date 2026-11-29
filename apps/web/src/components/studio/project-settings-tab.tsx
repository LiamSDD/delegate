"use client";

import {
  GUIDANCE_LIMITS,
  SITE_DESCRIPTION_CHARS,
  PROJECT_CATEGORIES,
  STUDIO_API,
  type ProjectCategory,
  type ProjectSettings,
  type ProjectSettingsUpdate,
} from "@delegate/studio";
import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";

import { hostedClient } from "@/lib/studio/hosted-client";
import { settingsClient, type Unpublished } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

import { AppAnalyticsView } from "./analytics-view";
import { StudioNotice } from "./notice";

export const UNPUBLISH_COPY = {
  hostedNote: "A hosted app and its custom domains stay online; unhost them here or in Deploy.",
  hostedStays: "Your hosted app stays online at",
  alsoUnhost: "Also unhost it: delete its Vercel project and take the address offline",
} as const;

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

type Loaded =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; settings: ProjectSettings };

export interface KitActions {
  saveMeta: (meta: { name?: string; description?: string }) => Promise<string | null>;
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const [unpublished, setUnpublished] = useState<Unpublished | null>(null);
  const [unpublishing, setUnpublishing] = useState(false);
  const [hostedUrl, setHostedUrl] = useState<string | null>(null);
  const [alsoUnhost, setAlsoUnhost] = useState(false);
  const [unhosted, setUnhosted] = useState<string | null>(null);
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

  if (loaded.kind === "loading" || draft === null)
    return loaded.kind === "error" ? (
      <StudioNotice
        role="alert"
        tone="danger"
        title="Settings did not load"
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={load}>
            Try again
          </button>
        }
      >
        {loaded.message}
      </StudioNotice>
    ) : (
      <div aria-busy="true" className="flex flex-col gap-4">
        {[3, 1, 2].map((rows, block) => (
          <div key={block} className="card flex flex-col gap-4 p-4">
            <span className="skeleton h-4 w-28" />
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} className="flex flex-col gap-2">
                <span className="skeleton h-3.5 w-20" />
                <span className="skeleton h-9 rounded-md" />
              </div>
            ))}
          </div>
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
  const described = isKit && kit !== undefined && draft.description !== current.description;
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
    if (message === null && (renamed || described) && kit !== undefined) {
      message = await kit.saveMeta({
        ...(renamed ? { name: draft.name.trim() } : {}),
        ...(described
          ? { description: draft.description.trim().slice(0, SITE_DESCRIPTION_CHARS) }
          : {}),
      });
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
            text:
              renamed || described
                ? "Saved. The site's new name and description are being saved as a version."
                : "Saved.",
          }
        : { tone: "danger", text: message },
    );
  };

  const remove = () => {
    setDeleting(true);
    void settingsClient.deleteProject(projectId).then((result) => {
      if (result.ok) {
        router.push("/projects");
        return;
      }
      setDeleting(false);
      setConfirmDelete(false);
      setNotice({ tone: "danger", text: result.message });
    });
  };

  const unpublish = () => {
    setUnpublishing(true);
    void settingsClient.unpublishAll(projectId).then(async (result) => {
      if (!result.ok) {
        setUnpublishing(false);
        setConfirmUnpublish(false);
        setNotice({ tone: "danger", text: result.message });
        return;
      }
      if (alsoUnhost && hostedUrl !== null && tier !== null) {
        const gone = await hostedClient.unhost(tier, projectId);
        setUnhosted(
          gone.ok
            ? `The hosted app at ${hostedUrl.replace(/^https:\/\//, "")} is offline.`
            : `The hosted app is still online: ${gone.message}`,
        );
      }
      setUnpublishing(false);
      setConfirmUnpublish(false);
      setUnpublished(result.data);
    });
  };

  const update = (change: Partial<ProjectSettings>) => {
    setDraft((existing) => (existing === null ? existing : { ...existing, ...change }));
    setNotice(null);
  };

  return (
    <form
      className="@container stagger flex min-w-0 flex-col gap-4"
      aria-label="Project settings"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !saving) void save();
      }}
    >
      <Section title="Project">
        <div className="grid min-w-0 grid-cols-1 gap-4 @md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={ids.name} className="field-label">
              Name
            </label>
            <input
              id={ids.name}
              className="field"
              value={draft.name}
              maxLength={80}
              disabled={isKit && kit !== undefined && kit.canChange !== null}
              onChange={(event) => {
                update({ name: event.target.value });
              }}
            />
            {isKit ? (
              <p className="field-hint text-pretty">
                {kit?.canChange ?? "A new name is saved as a direct edit, so it becomes a version."}
              </p>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={ids.category} className="field-label">
              Category
            </label>
            <select
              id={ids.category}
              className="field"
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
          </div>
          <div className="flex min-w-0 flex-col gap-1.5 @md:col-span-2">
            <label htmlFor={ids.description} className="field-label">
              Description
            </label>
            <textarea
              id={ids.description}
              className="field field-area"
              rows={2}
              maxLength={GUIDANCE_LIMITS.descriptionChars}
              value={draft.description}
              placeholder="What this project is for, in a sentence"
              onChange={(event) => {
                update({ description: event.target.value });
              }}
            />
            {isKit && kit !== undefined ? (
              <p className="field-hint text-pretty">
                Also the site&apos;s description in search results and link previews (the first{" "}
                {SITE_DESCRIPTION_CHARS} characters). Saving it makes a new version.
              </p>
            ) : null}
          </div>
        </div>
      </Section>

      <Section title="Project instructions">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={ids.instructions} className="field-hint text-pretty">
            Applied to every build, change, chat and plan of this project. They win over the
            workspace&apos;s instructions where the two disagree.
          </label>
          <textarea
            id={ids.instructions}
            className="field field-area min-h-28"
            maxLength={GUIDANCE_LIMITS.instructionsChars}
            value={draft.instructions}
            placeholder="Always write in British English. The audience is first-time dog owners."
            onChange={(event) => {
              update({ instructions: event.target.value });
            }}
          />
          <span className="self-end text-2xs text-text-subtle tabular">
            {draft.instructions.length}/{GUIDANCE_LIMITS.instructionsChars}
          </span>
        </div>
      </Section>

      {isKit ? (
        <Section title="Links">
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="field-label mb-2">Share and public links</legend>
            {(
              [
                ["anyone", "Anyone with the link can open them"],
                ["paused", "Paused: links answer “not available” until you switch them back"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border px-3 py-2.5 text-sm text-text transition-colors hover:bg-surface-2 has-checked:border-border-strong has-checked:bg-surface-2"
              >
                <input
                  type="radio"
                  name={`visibility-${projectId}`}
                  className="mt-0.5 size-4 shrink-0 accent-accent"
                  checked={draft.linkVisibility === value}
                  onChange={() => {
                    update({ linkVisibility: value });
                  }}
                />
                <span className="min-w-0 text-pretty">{label}</span>
              </label>
            ))}
          </fieldset>
        </Section>
      ) : null}

      <Section title="Analytics">
        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-text">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-accent"
            checked={draft.analytics}
            onChange={(event) => {
              update({ analytics: event.target.checked });
            }}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            Count visits to this project&apos;s links, hosted app, embeds and static deploys
            <span className="field-hint text-pretty">
              No cookies and no third-party tracker. Delegate counts page views, pages and script
              errors, and each visitor once a day from a hash of their address and browser that
              changes every day; the address itself is never stored. Off: nothing is counted. A
              deploy to your own Vercel counts visits only if this was on when it was deployed.
            </span>
          </span>
        </label>
        {analyticsOn ? <AppAnalyticsView projectId={projectId} /> : null}
      </Section>

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!dirty || saving}>
          {saving ? <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" /> : null}
          {saving ? "Saving…" : "Save settings"}
        </button>
        {dirty && !saving ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setDraft(current);
              setNotice(null);
            }}
          >
            Undo changes
          </button>
        ) : null}
        {notice === null ? (
          dirty && !saving ? (
            <span className="text-xs text-text-subtle">Unsaved changes</span>
          ) : null
        ) : (
          <span
            role={notice.tone === "danger" ? "alert" : "status"}
            className={cn(
              "min-w-0 text-xs break-words",
              notice.tone === "danger" ? "text-danger" : "text-text-muted",
            )}
          >
            {notice.text}
          </span>
        )}
      </div>

      {kit === undefined && !isKit ? null : (
        <Section title="Project data">
          <div className="flex flex-wrap gap-2">
            {kit === undefined ? null : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={kit.duplicating}
                onClick={kit.duplicate}
              >
                {kit.duplicating ? "Duplicating…" : "Duplicate"}
              </button>
            )}
            {isKit ? (
              <a href={STUDIO_API.export(projectId)} className="btn btn-secondary btn-sm" download>
                Export as a zip
              </a>
            ) : null}
          </div>
        </Section>
      )}

      <section
        aria-labelledby={`${ids.name}-danger`}
        className="@container flex min-w-0 flex-col overflow-hidden rounded-lg border border-danger/30 bg-surface"
      >
        <h3 id={`${ids.name}-danger`} className="title-card border-b border-danger/20 px-4 py-3">
          Danger zone
        </h3>
        <div className="flex min-w-0 flex-col divide-y divide-danger/15">
          {tier !== null ? (
            <div className="flex min-w-0 flex-col gap-3 px-4 py-4 @lg:flex-row @lg:items-start @lg:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-sm font-medium text-text">Unpublish all links</p>
                <p className="field-hint text-pretty">
                  {isKit
                    ? "Revokes every share link, public page and embed of this project."
                    : "Revokes every embed of this project."}{" "}
                  {UNPUBLISH_COPY.hostedNote}
                </p>
                {unpublished === null ? null : (
                  <span role="status" className="text-xs text-text-muted">
                    Revoked {unpublished.shareLinks} share, {unpublished.publicLinks} public and{" "}
                    {unpublished.embeds} embed links.
                    {unhosted === null ? "" : ` ${unhosted}`}
                  </span>
                )}
              </div>
              {confirmUnpublish ? (
                <div className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-danger/30 bg-danger-soft p-3 @lg:max-w-xs">
                  <span className="text-sm text-text text-pretty">
                    {isKit
                      ? "Revoke every share link, public page and embed of this project?"
                      : "Revoke every embed of this project?"}
                  </span>
                  {hostedUrl === null ? null : (
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <p className="text-xs text-text text-pretty">
                        {UNPUBLISH_COPY.hostedStays}{" "}
                        <span className="font-mono break-all">
                          {hostedUrl.replace(/^https:\/\//, "")}
                        </span>
                      </p>
                      <label className="flex cursor-pointer items-start gap-2 text-xs text-text">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0 accent-accent"
                          checked={alsoUnhost}
                          onChange={(event) => {
                            setAlsoUnhost(event.target.checked);
                          }}
                        />
                        {UNPUBLISH_COPY.alsoUnhost}
                      </label>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={unpublishing}
                      onClick={unpublish}
                    >
                      {unpublishing ? "Unpublishing…" : "Unpublish all"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setConfirmUnpublish(false);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm self-start"
                  onClick={() => {
                    setConfirmUnpublish(true);
                    setUnpublished(null);
                    setUnhosted(null);
                    setAlsoUnhost(false);
                    void hostedClient.state(tier, projectId).then((result) => {
                      const app = result.ok ? result.data.app : null;
                      setHostedUrl(
                        app !== null &&
                          app.url !== null &&
                          (app.status === "live" || app.status === "failed")
                          ? app.url
                          : null,
                      );
                    });
                  }}
                >
                  Unpublish all links
                </button>
              )}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-col gap-3 px-4 py-4 @lg:flex-row @lg:items-start @lg:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-sm font-medium text-text">Delete this project</p>
              <p className="field-hint text-pretty">
                Removes every version, its share links, public pages, embeds and uploaded data. This
                cannot be undone.
              </p>
            </div>
            {confirmDelete ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={remove}
                  className="btn btn-danger btn-sm max-w-full"
                >
                  <span className="truncate">
                    {deleting ? "Deleting…" : `Delete “${current.name}” for good`}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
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
                className="btn btn-danger-ghost btn-sm self-start"
                onClick={() => {
                  setConfirmDelete(true);
                }}
              >
                Delete project…
              </button>
            )}
          </div>
        </div>
      </section>
    </form>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="@container card flex min-w-0 flex-col gap-4 p-4 @lg:p-5"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={id} className="title-card">
          {title}
        </h3>
        {description === undefined ? null : <p className="field-hint text-pretty">{description}</p>}
      </div>
      {children}
    </section>
  );
}
