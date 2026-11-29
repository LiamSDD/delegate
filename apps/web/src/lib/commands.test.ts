import { describe, expect, it } from "vitest";

import { primaryLinks, secondaryLinks } from "@/components/app-shell/nav-model";
import { visibleSettingsPages } from "@/components/settings/settings-frame";

import {
  COMMANDS,
  commandsFor,
  docsCommands,
  filterCommands,
  isTypingTarget,
  moveIndex,
  type PaletteContext,
  paletteCommands,
  shortcutGroups,
  workspaceCommands,
} from "./commands";
import { navItems } from "./nav";

function context(studio = true): PaletteContext {
  const items = navItems({ studio });
  return {
    features: { studio },
    navigation: [...primaryLinks(items), ...secondaryLinks(true)].map(({ href, label }) => ({
      href,
      label,
    })),
    settings: visibleSettingsPages({ NODE_ENV: "development", DELEGATE_BYOK: "1" }).map(
      ({ href, label, summary }) => ({ href, label, summary }),
    ),
  };
}

const ids = (commands: readonly { id: string }[]) => commands.map((command) => command.id);

describe("palette commands", () => {
  it("offers every page the sidebar links to, including Home, Workflows and Model status", () => {
    const all = ids(paletteCommands(context(), "/runs"));
    for (const href of ["/", "/projects", "/studio", "/runs", "/agents", "/workflows", "/status"])
      expect(all).toContain(`go:${href}`);
    expect(all).not.toContain("go:/docs");
    expect(all).toContain("open-docs");
  });

  it("offers every visible Settings page by name", () => {
    const settings = paletteCommands(context(), "/").filter(
      (command) => command.group === "Settings",
    );
    expect(settings.map((command) => command.label)).toEqual(
      expect.arrayContaining(["Settings", "Settings: Models", "Settings: Connections"]),
    );
    expect(settings.every((command) => command.detail !== undefined)).toBe(true);
  });

  it("finds a Settings page by its name or what it holds", () => {
    const all = paletteCommands(context(), "/");
    expect(ids(filterCommands(all, "models"))).toContain("settings:/settings/models");
    expect(ids(filterCommands(all, "api tokens"))).toContain("settings:/settings/connections");
  });

  it("no longer claims a members page", () => {
    expect(ids(filterCommands(paletteCommands(context(), "/"), "members"))).toEqual([]);
  });

  it("hides Studio entries when Studio is off on the server", () => {
    const all = ids(paletteCommands(context(false), "/"));
    expect(all).not.toContain("new-project");
    expect(all).not.toContain("go:/studio");
  });

  it("matches labels and keywords, every term required", () => {
    const all = paletteCommands(context(), "/");
    expect(ids(filterCommands(all, "dark"))).toEqual(["toggle-theme"]);
    expect(ids(filterCommands(all, "go approvals"))).toEqual(["go:/control"]);
    expect(filterCommands(all, "go nowhere")).toEqual([]);
  });

  it("shows actions and places, not every settings page, before anything is typed", () => {
    const groups = new Set(filterCommands(paletteCommands(context(), "/"), "").map((c) => c.group));
    expect([...groups]).toEqual(["Actions", "Go to", "Help"]);
  });

  it("offers assistant commands only on an assistant page", () => {
    const at = (path: string) => ids(commandsFor(COMMANDS, path, { studio: true }));
    expect(at("/runs")).not.toContain("agent-reset");
    expect(at("/agents/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10")).toEqual(
      expect.arrayContaining(["agent-reset", "agent-focus", "agent-copy-embed"]),
    );
  });
});

describe("workspace and docs results", () => {
  const results = [
    {
      kind: "project" as const,
      id: "p1",
      title: "Bakery site",
      detail: "Site project",
      href: "/studio/p1",
    },
    {
      kind: "run" as const,
      id: "r1",
      title: "acme.com",
      detail: "Company X-ray",
      href: "/runs/r1",
    },
  ];

  it("groups server results by kind and keeps them, already ranked, while typing", () => {
    const shown = filterCommands(
      [...workspaceCommands(results, false), ...paletteCommands(context(), "/")],
      "bakery",
    );
    expect(shown.map((command) => [command.group, command.label])).toEqual([
      ["Projects", "Bakery site"],
      ["Runs", "acme.com"],
    ]);
  });

  it("lists them as Recent when nothing is typed, first", () => {
    const shown = filterCommands(
      [...paletteCommands(context(), "/"), ...workspaceCommands(results, true)],
      "",
    );
    expect(shown[0]).toMatchObject({ group: "Recent", label: "Bakery site", href: "/studio/p1" });
  });

  it("links docs hits to the page or the heading", () => {
    const docs = docsCommands([
      {
        href: "/docs/guides/webhooks",
        title: "Webhooks",
        section: "Guides",
        heading: null,
        score: 2,
      },
      {
        href: "/docs/guides/webhooks#retries",
        title: "Webhooks",
        section: "Guides",
        heading: "Retries",
        score: 1,
      },
    ]);
    expect(docs.map((command) => [command.label, command.detail, command.href])).toEqual([
      ["Webhooks", "Guides", "/docs/guides/webhooks"],
      ["Retries", "Webhooks", "/docs/guides/webhooks#retries"],
    ]);
  });
});

describe("keyboard", () => {
  it("wraps in both directions", () => {
    expect(moveIndex(0, -1, 4)).toBe(3);
    expect(moveIndex(3, 1, 4)).toBe(0);
    expect(moveIndex(2, 5, 0)).toBe(0);
  });

  it("documents the palette, the shortcuts sheet and the composer keys", () => {
    const labels = shortcutGroups("⌘").flatMap((group) =>
      group.shortcuts.map((shortcut) => `${shortcut.keys.join("+")} ${shortcut.label}`),
    );
    expect(labels).toEqual(
      expect.arrayContaining([
        "⌘+K Search projects, runs, agents, settings and docs",
        "? Show these shortcuts",
        "Shift+↵ New line",
      ]),
    );
  });

  it("never treats a key typed into a field as a shortcut", () => {
    expect(isTypingTarget(null)).toBe(false);
  });
});
