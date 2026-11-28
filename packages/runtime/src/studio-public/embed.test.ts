import { type BuildFile } from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { createEmbedScanner, PUBLIC_SCANNER_VERSION, scanEmbedFiles } from "./index";

function file(path: string, content: string, mediaType = "text/html; charset=utf-8"): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const page = (body: string) =>
  `<!doctype html><html><head><title>Todos</title><link rel="stylesheet" href="./assets/index-1a2b.css"></head><body>${body}<script defer src="./assets/index-3c4d.js"></script></body></html>`;

const assets = [
  file("assets/index-1a2b.css", "body{margin:0}", "text/css; charset=utf-8"),
  file("assets/index-3c4d.js", "document.body.dataset.ready='1'", "text/javascript; charset=utf-8"),
];

const rules = (files: BuildFile[]) => scanEmbedFiles(files).findings.map((entry) => entry.rule);

describe("scanEmbedFiles", () => {
  it("passes a clean static build and binds the verdict to its exact bytes", async () => {
    const files = [file("index.html", page('<main id="root"><h1>My todos</h1></main>')), ...assets];
    const result = await createEmbedScanner().scan({ files });
    expect(result).toEqual({
      scannerVersion: PUBLIC_SCANNER_VERSION,
      outputHash: embedOutputHash(files),
      verdict: "publish",
      findings: [],
    });
  });

  it("blocks credential fields, remote and inline scripts, and lures", () => {
    expect(
      rules([
        file("index.html", page('<label>Password<input type="password"></label>')),
        ...assets,
      ]),
    ).toContain("credential-input");
    expect(
      rules([
        file("index.html", page('<script src="https://cdn.evil.example/x.js"></script>')),
        ...assets,
      ]),
    ).toContain("remote-script");
    expect(rules([file("index.html", page("<script>fetch('/x')</script>")), ...assets])).toContain(
      "remote-script",
    );
    expect(
      rules([
        file("index.html", page("<p>PayPal: your account is locked, sign in to verify</p>")),
        ...assets,
      ]),
    ).toContain("brand-impersonation");
  });

  it("blocks scripts outside the build's assets and bytes that do not match their digest", () => {
    expect(
      rules([
        file("index.html", page("<p>Hi</p>")),
        ...assets,
        file("app.js", "1", "text/javascript; charset=utf-8"),
      ]),
    ).toContain("not-kit-output");
    const forged = { ...file("index.html", page("<p>Hi</p>")), sha256: "a".repeat(64) };
    expect(rules([forged, ...assets])).toContain("not-kit-output");
    expect(rules([...assets])).toContain("not-kit-output");
    expect(scanEmbedFiles([forged, ...assets]).verdict).toBe("blocked");
  });
});
