import { describe, expect, test } from "vitest";

import { briefFromOpportunity, type BuildBrief } from "./build-from";
import { CODE_TEMPLATE_IDS, type CodeTemplateId } from "./code";
import { pickTemplate } from "./pick-template";

const ALL: readonly CodeTemplateId[] = CODE_TEMPLATE_IDS;

function pick(brief: string, envNames: readonly string[] = [], allowed = ALL) {
  const built: BuildBrief = {
    brief,
    envNames,
    source: { kind: "plan-step", runId: "run-1", stepId: "s1" },
    title: brief,
  };
  return pickTemplate(built, allowed);
}

describe("pickTemplate", () => {
  test("a browser extension brief picks browser-extension", () => {
    expect(pick("A Chrome extension that highlights prices")).toEqual({
      templateId: "browser-extension",
      reason: "mentions a browser extension",
    });
    expect(pick("A Firefox helper for tabs").templateId).toBe("browser-extension");
    expect(pick("A browser add-on that saves quotes").templateId).toBe("browser-extension");
  });

  test("a command-line brief picks node-cli", () => {
    expect(pick("A CLI that renames invoices").templateId).toBe("node-cli");
    expect(pick("A command line tool to export leads").templateId).toBe("node-cli");
    expect(pick("A terminal tool for reports").templateId).toBe("node-cli");
  });

  test("an API brief without pages picks node-api", () => {
    expect(pick("A webhook that forwards new orders")).toEqual({
      templateId: "node-api",
      reason: "mentions an API or a backend with no pages",
    });
    expect(pick("A REST API for stock levels").templateId).toBe("node-api");
    expect(pick("An integration service that syncs contacts").templateId).toBe("node-api");
  });

  test("an API brief with a dashboard is not node-api", () => {
    expect(pick("An API and a dashboard for stock levels").templateId).toBe("vite-react");
  });

  test("sign-in, payments or users pick next-fullstack", () => {
    expect(pick("Users sign in and pay with Stripe")).toEqual({
      templateId: "next-fullstack",
      reason: "mentions sign-in, accounts, payments or a database",
    });
    expect(pick("A SaaS dashboard with a login").templateId).toBe("next-fullstack");
    expect(pick("Store bookings in a database page").templateId).toBe("next-fullstack");
  });

  test("integration names alone do not pick next-fullstack", () => {
    expect(pick("Show new leads on a page", ["HUBSPOT_CRM_API_KEY"])).toEqual({
      templateId: "vite-react",
      reason: "a browser-only app is enough",
    });
    const brief = briefFromOpportunity("run-1", {
      id: "o1",
      title: "Lead digest",
      department: "Sales",
      workflow: "Reps copy new leads into a sheet",
      automation: "Show new leads on one page",
      integrations: ["HubSpot CRM", "Gmail"],
      firstStep: "List this week's leads",
    });
    expect(pickTemplate(brief, ALL).templateId).toBe("vite-react");
  });

  test("server rendering or SEO picks next-app", () => {
    expect(pick("A landing page with good SEO").templateId).toBe("next-app");
    expect(pick("Pages rendered with SSR").templateId).toBe("next-app");
  });

  test("anything else picks vite-react", () => {
    expect(pick("A todo board for the team")).toEqual({
      templateId: "vite-react",
      reason: "a browser-only app is enough",
    });
  });

  test("matches whole words only", () => {
    expect(pick("A client portal for a clinic").templateId).toBe("vite-react");
    expect(pick("A rapid capital tracker").templateId).toBe("vite-react");
  });

  test("falls back to vite-react when next-fullstack is not allowed for guests", () => {
    expect(pick("Our users sign in to book", [], ["vite-react"])).toMatchObject({
      templateId: "vite-react",
    });
  });

  test("falls back to next-app before vite-react", () => {
    const picked = pick("Users sign in to book", [], ["vite-react", "next-app"]);
    expect(picked.templateId).toBe("next-app");
    expect(picked.reason).toContain("mentions sign-in, accounts, payments or a database");
  });

  test("the brief preamble alone triggers no rule", () => {
    const brief = briefFromOpportunity("run-1", {
      id: "o1",
      title: "Team todo board",
      department: "Operations",
      workflow: "Tasks live in a shared spreadsheet.",
      automation: "Track tasks on a board.",
      integrations: [],
      firstStep: "List the columns.",
    });
    expect(pickTemplate(brief, ALL).templateId).toBe("vite-react");
  });

  test("refuses an empty allow-list", () => {
    expect(() => pick("anything", [], [])).toThrow(RangeError);
  });
});
