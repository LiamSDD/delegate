import { catalogProvider, loadProviderCatalog } from "@delegate/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MODELS_COPY } from "@/lib/models-settings";

import { CredentialForm } from "./credential-form";
import { CredentialList, deleteKeyWarning } from "./credential-list";
import { ModelsPanel } from "./models-panel";

const catalog = loadProviderCatalog();

describe("Models settings components", () => {
  it("the Azure form shows Endpoint, Deployment and API key, all required", () => {
    const html = renderToStaticMarkup(
      createElement(CredentialForm, {
        provider: catalogProvider(catalog, "azure-openai"),
        onSaved: () => undefined,
      }),
    );
    for (const label of ["Endpoint", "Deployment name", "API key"]) expect(html).toContain(label);
    expect(html.match(/Required/g)).toHaveLength(3);
    expect(html).toContain('type="password"');
  });

  it("asks Vertex for a service account or an access token", () => {
    const html = renderToStaticMarkup(
      createElement(CredentialForm, {
        provider: catalogProvider(catalog, "vertex"),
        onSaved: () => undefined,
      }),
    );
    expect(html).toContain("Service account JSON");
    expect(html).toContain("Or Access token");
    expect(html).toContain("<textarea");
  });

  it("shows an empty state and never a key value", () => {
    expect(
      renderToStaticMarkup(
        createElement(CredentialList, { credentials: [], onChanged: () => undefined }),
      ),
    ).toContain("No keys saved yet");
    const html = renderToStaticMarkup(
      createElement(CredentialList, {
        credentials: [
          {
            id: "c1",
            providerId: "openai",
            label: "Work",
            keyTail: "1234",
            expiresAt: null,
            lastStatus: "no_credit",
          },
        ],
        onChanged: () => undefined,
      }),
    );
    expect(html).toContain("…1234");
    expect(html).toContain("OpenAI · no credit");
  });

  it("renders the whole panel with the fixed copy", () => {
    const html = renderToStaticMarkup(
      createElement(ModelsPanel, {
        initial: { credentials: [], roles: { planner: [], worker: [], fast: [] }, settings: null },
      }),
    );
    expect(html).toContain("Fall back to free models when mine fail");
    expect(html).toContain("Spend limit per run");
    expect(html).toContain("Unknown-price models: token limit per run");
    expect(html).toContain("Use the free models everywhere instead of my keys");
  });

  it("shows the build sandbox section only when it is switched on, apart from the model keys", () => {
    const sandboxRow = {
      id: "c2",
      providerId: "vercel-sandbox",
      label: "My Vercel",
      keyTail: "9xYz",
      expiresAt: null,
      lastStatus: "valid" as const,
    };
    const render = (ownSandbox: boolean) =>
      renderToStaticMarkup(
        createElement(ModelsPanel, {
          initial: {
            credentials: [sandboxRow],
            roles: { planner: [], worker: [], fast: [] },
            settings: null,
          },
          ownSandbox,
        }),
      );
    const off = render(false);
    expect(off).not.toContain("Build sandbox");
    const on = render(true);
    expect(on).toContain("Build sandbox");
    expect(on).toContain("Vercel Sandbox (your own)");
    const saved = on.slice(on.indexOf('id="saved-keys"'), on.indexOf('id="roles"'));
    expect(saved).not.toContain("My Vercel");
    expect(on.slice(on.indexOf('id="build-sandbox"'))).toContain("My Vercel");
    expect(on).not.toContain("Access token");
    const empty = renderToStaticMarkup(
      createElement(ModelsPanel, {
        initial: { credentials: [], roles: { planner: [], worker: [], fast: [] }, settings: null },
        ownSandbox: true,
      }),
    );
    for (const label of ["Access token", "Team ID", "Project ID"]) expect(empty).toContain(label);
  });

  it("says before any typing that keys cannot be saved, and switches the form off", () => {
    const render = (keysSaveable: boolean, operatorHints = false) =>
      renderToStaticMarkup(
        createElement(ModelsPanel, {
          initial: {
            credentials: [],
            roles: { planner: [], worker: [], fast: [] },
            settings: null,
          },
          keysSaveable,
          operatorHints,
        }),
      );
    const on = render(true);
    expect(on).not.toContain(MODELS_COPY.savingOff);
    expect(on).not.toContain("<fieldset disabled");
    const off = render(false);
    expect(off).toContain(MODELS_COPY.savingOff);
    expect(off).toContain("<fieldset disabled");
    expect(off).not.toContain("DELEGATE_ENCRYPTION_KEY");
    expect(render(false, true)).toContain("DELEGATE_ENCRYPTION_KEY");
  });

  it("deletes a key only after a confirmation that says what changes", () => {
    const html = renderToStaticMarkup(
      createElement(CredentialList, {
        credentials: [
          {
            id: "c1",
            providerId: "openai",
            label: "Work",
            keyTail: "1234",
            expiresAt: null,
            lastStatus: "valid",
          },
        ],
        onChanged: () => undefined,
      }),
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Delete key");
    expect(deleteKeyWarning({ label: "Work", keyTail: "1234" })).toBe(
      "Delete Work (…1234)? Every role that uses it drops it, and a role left without a key uses the free models. This cannot be undone.",
    );
  });
});
