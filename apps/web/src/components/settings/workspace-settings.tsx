"use client";

import { GUIDANCE_LIMITS, STUDIO_SETTINGS_API, type Skill } from "@delegate/studio";
import { ArrowUpRight, Download, Link2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { actionButton, Chip, primaryButton } from "@/components/run/primitives";
import { settingsClient, type WorkspaceView } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text outline-none placeholder:text-text-subtle focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)]";

interface SkillForm {
  id: string | null;
  name: string;
  description: string;
  triggers: string;
  body: string;
  sourceUrl: string | null;
  note: string | null;
}

const EMPTY_FORM: SkillForm = {
  id: null,
  name: "",
  description: "",
  triggers: "",
  body: "",
  sourceUrl: null,
  note: null,
};

function triggersOf(text: string): string[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length >= 2),
    ),
  ].slice(0, GUIDANCE_LIMITS.skillTriggers);
}

export function WorkspaceSettings({
  initial,
  deleteForm,
}: {
  initial: WorkspaceView;
  deleteForm: ReactNode;
}) {
  const [view, setView] = useState(initial);
  const [name, setName] = useState(initial.profile.name);
  const [instructions, setInstructions] = useState(initial.profile.instructions);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [form, setForm] = useState<SkillForm | null>(null);
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const ids = { name: useId(), instructions: useId(), url: useId() };
  const dirty =
    name.trim() !== view.profile.name || instructions.trim() !== view.profile.instructions.trim();

  const saveProfile = () => {
    setSaving(true);
    setSaved(null);
    void settingsClient
      .saveWorkspace({
        ...(name.trim() !== view.profile.name ? { name: name.trim() } : {}),
        instructions: instructions.trim(),
      })
      .then((result) => {
        setSaving(false);
        if (!result.ok) {
          setSaved({ tone: "error", text: result.message });
          return;
        }
        setView(result.data);
        setName(result.data.profile.name);
        setInstructions(result.data.profile.instructions);
        setSaved({ tone: "ok", text: "Saved." });
      });
  };

  const saveSkill = () => {
    if (form === null) return;
    setSkillBusy(true);
    setSkillError(null);
    const input = {
      name: form.name.trim().toLowerCase(),
      description: form.description.trim(),
      triggers: triggersOf(form.triggers),
      body: form.body.trim(),
    };
    const call =
      form.id === null
        ? settingsClient.createSkill({
            ...input,
            ...(form.sourceUrl === null ? {} : { sourceUrl: form.sourceUrl }),
          })
        : settingsClient.updateSkill(form.id, input);
    void call.then((result) => {
      setSkillBusy(false);
      if (!result.ok) {
        setSkillError(result.message);
        return;
      }
      setView((current) => ({
        ...current,
        skills: [
          ...current.skills.filter((skill) => skill.id !== result.data.id),
          result.data,
        ].sort((a, b) => a.name.localeCompare(b.name)),
      }));
      setForm(null);
    });
  };

  const removeSkill = (skill: Skill) => {
    setSkillError(null);
    void settingsClient.deleteSkill(skill.id).then((result) => {
      if (!result.ok) {
        setSkillError(result.message);
        return;
      }
      setView((current) => ({
        ...current,
        skills: current.skills.filter((entry) => entry.id !== skill.id),
      }));
    });
  };

  const importSkill = () => {
    setImporting(true);
    setSkillError(null);
    void settingsClient.importSkill(importUrl.trim()).then((result) => {
      setImporting(false);
      if (!result.ok) {
        setSkillError(result.message);
        return;
      }
      setForm({
        id: null,
        name: result.data.name,
        description: result.data.description,
        triggers: "",
        body: result.data.body,
        sourceUrl: result.data.sourceUrl,
        note: `Read from ${result.data.sourceUrl}${result.data.truncated ? ", cut to the first 4,000 characters" : ""}. It is outside text: read it before saving, because a skill is followed in every build it applies to.`,
      });
      setImportUrl("");
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-12">
      <Section
        title="Workspace"
        summary="The name shown for this workspace, and instructions every Studio project and agent follows unless a project's own instructions say otherwise."
      >
        <form
          className="flex max-w-2xl flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty && !saving) saveProfile();
          }}
        >
          <label htmlFor={ids.name} className="text-sm text-text">
            Workspace name
          </label>
          <input
            id={ids.name}
            className={field}
            value={name}
            maxLength={80}
            onChange={(event) => {
              setName(event.target.value);
              setSaved(null);
            }}
          />
          <label htmlFor={ids.instructions} className="mt-2 text-sm text-text">
            Workspace instructions
          </label>
          <textarea
            id={ids.instructions}
            className={cn(field, "min-h-32 resize-y font-mono text-xs")}
            value={instructions}
            maxLength={GUIDANCE_LIMITS.instructionsChars}
            placeholder="Our brand voice is calm and direct. Use British spelling. Never promise delivery times."
            onChange={(event) => {
              setInstructions(event.target.value);
              setSaved(null);
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={primaryButton} disabled={!dirty || saving}>
              {saving ? "Saving…" : "Save"}
            </button>
            <span className="font-mono text-2xs text-text-subtle tabular">
              {instructions.length}/{GUIDANCE_LIMITS.instructionsChars}
            </span>
            {saved === null ? null : (
              <span
                role={saved.tone === "error" ? "alert" : "status"}
                className={cn(
                  "text-sm",
                  saved.tone === "error" ? "text-danger" : "text-text-muted",
                )}
              >
                {saved.text}
              </span>
            )}
          </div>
        </form>
      </Section>

      <Section
        title="Skills"
        summary="Saved how-tos. Type / and the skill's name in a Studio prompt to use one, or give it trigger words so it applies by itself when a prompt mentions them."
      >
        <div className="flex max-w-3xl flex-col gap-4">
          {view.skills.length === 0 && form === null ? (
            <p className="text-sm text-text-muted">No skills yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border border-y border-border">
              {view.skills.map((skill) => (
                <li key={skill.id} className="flex flex-col gap-1.5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm text-text">/{skill.name}</span>
                    {skill.source === "url" ? (
                      <Chip>
                        <Link2 className="size-3" aria-hidden="true" />
                        Imported
                      </Chip>
                    ) : null}
                    {skill.triggers.map((trigger) => (
                      <Chip key={trigger}>{trigger}</Chip>
                    ))}
                    <span className="ml-auto flex gap-1">
                      <button
                        type="button"
                        aria-label={`Edit /${skill.name}`}
                        className="inline-flex size-8 items-center justify-center rounded-md text-text-muted hover:bg-surface-2 hover:text-text"
                        onClick={() => {
                          setSkillError(null);
                          setForm({
                            id: skill.id,
                            name: skill.name,
                            description: skill.description,
                            triggers: skill.triggers.join(", "),
                            body: skill.body,
                            sourceUrl: skill.sourceUrl,
                            note: null,
                          });
                        }}
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete /${skill.name}`}
                        className="inline-flex size-8 items-center justify-center rounded-md text-text-muted hover:bg-surface-2 hover:text-danger"
                        onClick={() => {
                          removeSkill(skill);
                        }}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                  {skill.description === "" ? null : (
                    <p className="text-sm text-text-muted">{skill.description}</p>
                  )}
                  <p className="line-clamp-2 font-mono text-xs text-text-subtle">{skill.body}</p>
                </li>
              ))}
            </ul>
          )}
          {form === null ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <button
                type="button"
                className={cn(actionButton, "self-start")}
                disabled={view.skills.length >= GUIDANCE_LIMITS.skillsPerWorkspace}
                onClick={() => {
                  setSkillError(null);
                  setForm(EMPTY_FORM);
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                New skill
              </button>
              <form
                className="flex min-w-0 flex-1 flex-col gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (importUrl.trim() !== "" && !importing) importSkill();
                }}
              >
                <label htmlFor={ids.url} className="text-xs text-text-muted">
                  Or import one from a public https page (Markdown, text or HTML)
                </label>
                <div className="flex gap-2">
                  <input
                    id={ids.url}
                    type="url"
                    inputMode="url"
                    className={field}
                    placeholder="https://example.com/skills/seo.md"
                    value={importUrl}
                    onChange={(event) => {
                      setImportUrl(event.target.value);
                    }}
                  />
                  <button
                    type="submit"
                    className={actionButton}
                    disabled={importing || importUrl.trim() === ""}
                  >
                    {importing ? (
                      <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : null}
                    {importing ? "Reading…" : "Import"}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <form
              className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!skillBusy) saveSkill();
              }}
            >
              {form.note === null ? null : (
                <p className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning">
                  {form.note}
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-text-muted">
                  Name (used as /name)
                  <input
                    className={cn(field, "font-mono")}
                    value={form.name}
                    maxLength={40}
                    required
                    pattern="[a-z0-9][a-z0-9-]{0,39}"
                    onChange={(event) => {
                      setForm({ ...form, name: event.target.value.toLowerCase() });
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-text-muted">
                  Trigger words, separated by commas
                  <input
                    className={field}
                    value={form.triggers}
                    placeholder="search engines, seo"
                    onChange={(event) => {
                      setForm({ ...form, triggers: event.target.value });
                    }}
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-xs text-text-muted">
                Description
                <input
                  className={field}
                  value={form.description}
                  maxLength={GUIDANCE_LIMITS.skillDescriptionChars}
                  onChange={(event) => {
                    setForm({ ...form, description: event.target.value });
                  }}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-text-muted">
                How-to
                <textarea
                  className={cn(field, "min-h-36 resize-y font-mono text-xs")}
                  value={form.body}
                  required
                  maxLength={GUIDANCE_LIMITS.skillBodyChars}
                  onChange={(event) => {
                    setForm({ ...form, body: event.target.value });
                  }}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className={primaryButton}
                  disabled={skillBusy || form.name.trim() === "" || form.body.trim() === ""}
                >
                  {skillBusy ? "Saving…" : form.id === null ? "Save skill" : "Save changes"}
                </button>
                <button
                  type="button"
                  className={actionButton}
                  onClick={() => {
                    setForm(null);
                    setSkillError(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
          {skillError === null ? null : (
            <p role="alert" className="text-sm text-danger">
              {skillError}
            </p>
          )}
        </div>
      </Section>

      <Section title="Connections" summary="Where this workspace connects to other tools.">
        <ul className="flex max-w-2xl flex-col divide-y divide-border border-y border-border">
          {(
            [
              [
                "/settings/connections#mcp-server",
                "API tokens and MCP server",
                "Tokens, and Delegate as a remote MCP server for Claude Code, Codex and other clients.",
              ],
              [
                "/settings/connections#connectors",
                "Your MCP servers",
                "Remote MCP servers whose tools your runs may use.",
              ],
              [
                "/settings/connections#github",
                "GitHub",
                "Repositories Delegate may open pull requests on.",
              ],
            ] as const
          ).map(([href, label, summary]) => (
            <li key={label}>
              <Link
                href={href}
                className="flex items-center gap-3 py-3 text-sm hover:bg-surface-2/50"
              >
                <span className="font-medium text-text">{label}</span>
                <span className="min-w-0 flex-1 truncate text-text-muted">{summary}</span>
                <ArrowUpRight className="size-3.5 text-text-subtle" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Your data"
        summary="Download what this workspace holds in Studio, or delete everything for good."
      >
        <div className="flex max-w-2xl flex-col gap-6">
          <div className="flex flex-wrap gap-2">
            <a href={STUDIO_SETTINGS_API.workspaceExport} className={actionButton} download>
              <Download className="size-3.5" aria-hidden="true" />
              Projects, versions and agents (JSON)
            </a>
            <Link href="/settings/data" className={actionButton}>
              Runs and everything else
            </Link>
          </div>
          {deleteForm}
        </div>
      </Section>
    </div>
  );
}

function Section({
  title,
  summary,
  children,
}: {
  title: string;
  summary: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-serif text-xl tracking-display">{title}</h2>
        <p className="max-w-2xl text-sm text-text-muted text-pretty">{summary}</p>
      </div>
      {children}
    </section>
  );
}
