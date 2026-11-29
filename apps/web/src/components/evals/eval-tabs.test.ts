import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EvalTabs, viewForHash, type EvalView } from "./eval-tabs";

const views: EvalView[] = [
  { id: "scoreboard", label: "Scoreboard", panel: createElement("p", null, "first panel") },
  {
    id: "training",
    label: "Training",
    anchors: ["evolution"],
    panel: createElement("p", null, "second panel"),
  },
];

describe("eval tabs", () => {
  it("maps a hash to the view that holds it", () => {
    expect(viewForHash(views, "training")).toBe("training");
    expect(viewForHash(views, "evolution")).toBe("training");
    expect(viewForHash(views, "scoreboard")).toBe("scoreboard");
    expect(viewForHash(views, "")).toBeUndefined();
    expect(viewForHash(views, "unknown")).toBeUndefined();
  });

  it("server-renders every panel and hides all but the first", () => {
    const html = renderToStaticMarkup(createElement(EvalTabs, { label: "Eval views", views }));
    expect(html).toContain('role="tablist" aria-label="Eval views"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html.match(/role="tabpanel"/g)).toHaveLength(2);
    expect(html).toContain("first panel");
    expect(html).toContain("second panel");
    expect(html).toMatch(/id="evals-tab-scoreboard"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="evals-tab-training"[^>]*aria-selected="false"/);
    expect(html).toMatch(/id="evals-panel-scoreboard"[^>]*aria-labelledby="evals-tab-scoreboard"/);
    expect(html).not.toMatch(/id="evals-panel-scoreboard"[^>]*hidden/);
    expect(html).toMatch(/id="evals-panel-training"[^>]*hidden=""/);
  });
});
