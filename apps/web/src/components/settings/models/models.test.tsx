import { catalogProvider, loadProviderCatalog } from "@delegate/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CredentialForm } from "./credential-form";
import { CredentialList } from "./credential-list";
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
});
