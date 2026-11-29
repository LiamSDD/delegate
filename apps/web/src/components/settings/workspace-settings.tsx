"use client";

import { GUIDANCE_LIMITS, STUDIO_SETTINGS_API, type Skill } from "@delegate/studio";
import { ChevronRight, Pencil, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type ReactNode } from "react";

import { settingsClient, type WorkspaceView } from "@/lib/studio/settings-client";

import { ConfirmStrip } from "./confirm-strip";
import {
  callout,
  fieldGrid,
  fieldStack,
  SettingsBody,
  SettingsEmpty,
  SettingsFooter,
  settingsList,
  SettingsSection,
} from "./section";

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

export function deleteSkillWarning(skill: Pick<Skill, "name">): string {
  return `Delete /${skill.name}? Chats and builds stop using it, and typing /${skill.name} no longer works. This cannot be undone.`;
}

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
  const router = useRouter();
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
  const [confirmingSkill, setConfirmingSkill] = useState<string | null>(null);
  const [deletingSkill, setDeletingSkill] = useState(false);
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
        router.refresh();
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
    setDeletingSkill(true);
    void settingsClient.deleteSkill(skill.id).then((result) => {
      setDeletingSkill(false);
      if (!result.ok) {
        setSkillError(result.message);
        return;
      }
      setConfirmingSkill(null);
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

  const atSkillLimit = view.skills.length >= GUIDANCE_LIMITS.skillsPerWorkspace;

  return (
    <>
      <SettingsSection
        id="workspace-profile"
        title="Workspace"
        lede="The name shown for this workspace, and instructions every Studio project and agent follows unless a project's own instructions say otherwise."
      >
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty && !saving) saveProfile();
          }}
        >
          <SettingsBody>
            <div className={fieldGrid}>
              <div className={fieldStack}>
                <label htmlFor={ids.name} className="field-label">
                  Workspace name
                </label>
                <input
                  id={ids.name}
                  className="field"
                  value={name}
                  maxLength={80}
                  onChange={(event) => {
                    setName(event.target.value);
                    setSaved(null);
                  }}
                />
              </div>
              <div className={`${fieldStack} @md:col-span-2`}>
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor={ids.instructions} className="field-label">
                    Workspace instructions
                  </label>
                  <span className="field-hint tabular">
                    {instructions.length}/{GUIDANCE_LIMITS.instructionsChars}
                  </span>
                </div>
                <textarea
                  id={ids.instructions}
                  className="field field-area min-h-32"
                  value={instructions}
                  maxLength={GUIDANCE_LIMITS.instructionsChars}
                  placeholder="Our brand voice is calm and direct. Use British spelling. Never promise delivery times."
                  onChange={(event) => {
                    setInstructions(event.target.value);
                    setSaved(null);
                  }}
                />
              </div>
            </div>
          </SettingsBody>
          <SettingsFooter
            hint={
              saved === null ? null : (
                <span
                  role={saved.tone === "error" ? "alert" : "status"}
                  className={
                    saved.tone === "error"
                      ? "animate-fade-in text-sm text-danger"
                      : "animate-fade-in text-sm text-text-muted"
                  }
                >
                  {saved.text}
                </span>
              )
            }
          >
            <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          </SettingsFooter>
        </form>
      </SettingsSection>

      <SettingsSection
        id="workspace-skills"
        title="Skills"
        lede="Saved how-tos. Type / and the skill's name in a Studio prompt to use one, or give it trigger words so it applies by itself when a prompt mentions them."
        actions={
          form === null ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={atSkillLimit}
              onClick={() => {
                setSkillError(null);
                setForm(EMPTY_FORM);
              }}
            >
              New skill
            </button>
          ) : undefined
        }
      >
        {view.skills.length === 0 ? (
          form === null ? (
            <SettingsBody>
              <SettingsEmpty>
                No skills yet: write one with New skill or import one below.
              </SettingsEmpty>
            </SettingsBody>
          ) : null
        ) : (
          <ul className={`stagger ${settingsList}`} aria-label="Skills">
            {view.skills.map((skill) => (
              <li key={skill.id} className="flex min-w-0 flex-col gap-1 px-4 py-3 @lg:px-5">
                <div className="flex min-w-0 items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <code className="min-w-0 font-mono text-sm break-all text-text">
                      /{skill.name}
                    </code>
                    {skill.source === "url" ? <span className="badge">Imported</span> : null}
                    {skill.triggers.map((trigger) => (
                      <span key={trigger} className="badge">
                        {trigger}
                      </span>
                    ))}
                  </div>
                  <span className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      aria-label={`Edit /${skill.name}`}
                      className="btn btn-ghost btn-icon btn-sm"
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
                      <Pencil className="size-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete /${skill.name}`}
                      aria-expanded={confirmingSkill === skill.id}
                      className="btn btn-danger-ghost btn-icon btn-sm"
                      onClick={() => {
                        setConfirmingSkill(skill.id);
                      }}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  </span>
                </div>
                {skill.description === "" ? null : (
                  <p className="text-sm break-words text-text-muted">{skill.description}</p>
                )}
                <p className="line-clamp-2 text-xs break-words text-text-subtle">{skill.body}</p>
                {confirmingSkill === skill.id ? (
                  <ConfirmStrip
                    message={deleteSkillWarning(skill)}
                    confirmLabel="Delete skill"
                    busy={deletingSkill}
                    onCancel={() => {
                      setConfirmingSkill(null);
                    }}
                    onConfirm={() => {
                      removeSkill(skill);
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {form === null ? (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (importUrl.trim() !== "" && !importing) importSkill();
            }}
          >
            <SettingsBody divided>
              <div className={fieldStack}>
                <label htmlFor={ids.url} className="field-label">
                  Or import one from a public https page (Markdown, text or HTML)
                </label>
                <div className="flex min-w-0 flex-col gap-2 @md:flex-row">
                  <input
                    id={ids.url}
                    type="url"
                    inputMode="url"
                    className="field font-mono"
                    placeholder="https://example.com/skills/seo.md"
                    value={importUrl}
                    onChange={(event) => {
                      setImportUrl(event.target.value);
                    }}
                  />
                  <button
                    type="submit"
                    className="btn btn-secondary self-start @md:self-auto"
                    disabled={importing || importUrl.trim() === ""}
                  >
                    {importing ? (
                      <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : null}
                    {importing ? "Reading…" : "Import"}
                  </button>
                </div>
              </div>
              {skillError === null ? null : (
                <p role="alert" className={`animate-fade-in ${callout.danger}`}>
                  {skillError}
                </p>
              )}
            </SettingsBody>
          </form>
        ) : (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (!skillBusy) saveSkill();
            }}
          >
            <SettingsBody divided={view.skills.length > 0} className="animate-fade-in">
              <p className="title-card">{form.id === null ? "New skill" : `Edit /${form.name}`}</p>
              {form.note === null ? null : (
                <p className={`break-words ${callout.warning}`}>{form.note}</p>
              )}
              <div className={fieldGrid}>
                <label className={fieldStack}>
                  <span className="field-label">Name (used as /name)</span>
                  <input
                    className="field font-mono"
                    value={form.name}
                    maxLength={40}
                    required
                    pattern="[a-z0-9][a-z0-9-]{0,39}"
                    onChange={(event) => {
                      setForm({ ...form, name: event.target.value.toLowerCase() });
                    }}
                  />
                </label>
                <label className={fieldStack}>
                  <span className="field-label">Trigger words, separated by commas</span>
                  <input
                    className="field"
                    value={form.triggers}
                    placeholder="search engines, seo"
                    onChange={(event) => {
                      setForm({ ...form, triggers: event.target.value });
                    }}
                  />
                </label>
                <label className={`${fieldStack} @md:col-span-2`}>
                  <span className="field-label">Description</span>
                  <input
                    className="field"
                    value={form.description}
                    maxLength={GUIDANCE_LIMITS.skillDescriptionChars}
                    onChange={(event) => {
                      setForm({ ...form, description: event.target.value });
                    }}
                  />
                </label>
                <label className={`${fieldStack} @md:col-span-2`}>
                  <span className="field-label">How-to</span>
                  <textarea
                    className="field field-area min-h-36"
                    value={form.body}
                    required
                    maxLength={GUIDANCE_LIMITS.skillBodyChars}
                    onChange={(event) => {
                      setForm({ ...form, body: event.target.value });
                    }}
                  />
                </label>
              </div>
              {skillError === null ? null : (
                <p role="alert" className={`animate-fade-in ${callout.danger}`}>
                  {skillError}
                </p>
              )}
            </SettingsBody>
            <SettingsFooter>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setForm(null);
                  setSkillError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={skillBusy || form.name.trim() === "" || form.body.trim() === ""}
              >
                {skillBusy ? "Saving…" : form.id === null ? "Save skill" : "Save changes"}
              </button>
            </SettingsFooter>
          </form>
        )}
      </SettingsSection>

      <SettingsSection
        id="workspace-connections"
        title="Connections"
        lede="API tokens, your own MCP servers and GitHub repositories are managed on the Connections page."
      >
        <ul className={`stagger ${settingsList} overflow-hidden rounded-b-lg`}>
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
                className="group flex min-w-0 items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-surface-2/60 @lg:px-5"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm font-medium text-text">{label}</span>
                  <span className="text-sm text-text-muted text-pretty">{summary}</span>
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-text-subtle transition-colors group-hover:text-text"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      </SettingsSection>

      <SettingsSection
        id="workspace-data"
        title="Your data"
        lede="Download what this workspace holds in Studio, or delete everything for good."
      >
        <SettingsFooter>
          <Link href="/settings/data" className="btn btn-secondary">
            Runs and everything else
          </Link>
          <a href={STUDIO_SETTINGS_API.workspaceExport} className="btn btn-primary" download>
            Projects, versions and agents (JSON)
          </a>
        </SettingsFooter>
      </SettingsSection>

      <SettingsSection
        id="workspace-delete"
        tone="danger"
        eyebrow="Danger zone"
        title="Delete my data"
        lede="Permanently removes everything this workspace holds, then signs this browser out. It cannot be undone, and there is no backup to restore from."
      >
        {deleteForm}
      </SettingsSection>
    </>
  );
}
