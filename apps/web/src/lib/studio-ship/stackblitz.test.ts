import { STACKBLITZ_RUN_URL } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { STACKBLITZ_SHIPPED_TEMPLATE, stackblitzForm } from "./stackblitz";

const files = [
  { path: "index.html", encoding: "utf8" as const, content: "<!doctype html><p>Hi</p>" },
  { path: "about/index.html", encoding: "utf8" as const, content: "<p>About</p>" },
  { path: "assets/kit.js", encoding: "utf8" as const, content: "void 0;" },
  { path: "README.md", encoding: "utf8" as const, content: "# Paws" },
  { path: "data.bin", encoding: "base64" as const, content: "AAEC" },
];

describe("StackBlitz hand-off", () => {
  it("posts every text file under project[files] with the html template by default", () => {
    const form = stackblitzForm(files, { title: "Paws\nof Leeds", description: "A site" });
    expect(STACKBLITZ_SHIPPED_TEMPLATE).toBe("html");
    expect(form).toMatchObject({ action: STACKBLITZ_RUN_URL, method: "post", target: "_blank" });
    expect(form.fields).toEqual({
      "project[title]": "Paws of Leeds",
      "project[description]": "A site",
      "project[template]": "html",
      "project[files][index.html]": "<!doctype html><p>Hi</p>",
      "project[files][about/index.html]": "<p>About</p>",
      "project[files][assets/kit.js]": "void 0;",
      "project[files][README.md]": "# Paws",
    });
  });

  it("falls back to the javascript template with an empty index.js", () => {
    const form = stackblitzForm(files, { title: "Paws", description: "" }, "javascript");
    expect(form.fields["project[template]"]).toBe("javascript");
    expect(form.fields["project[files][index.js]"]).toBe("");
  });

  it("refuses a project without index.html and never names a field outside project[files]", () => {
    expect(() =>
      stackblitzForm([{ path: "about.html", encoding: "utf8", content: "x" }], {
        title: "t",
        description: "d",
      }),
    ).toThrow();
    const form = stackblitzForm(
      [...files, { path: "../evil.html", encoding: "utf8", content: "x" }],
      { title: "t", description: "d" },
    );
    expect(Object.keys(form.fields).some((key) => key.includes(".."))).toBe(false);
  });
});
