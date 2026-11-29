import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HeadInitScript } from "@/components/head-init-script";

import nextConfig from "../../next.config";
import { HEAD_INIT_SCRIPTS, type HeadInitVariant } from "./head-scripts";
import { buildContentSecurityPolicy, createNonce, INLINE_SCRIPT_HASHES } from "./security-headers";

function directives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name !== undefined && name !== "") map.set(name, values);
  }
  return map;
}

function renderedScript(variant: HeadInitVariant): string {
  const html = renderToStaticMarkup(<HeadInitScript variant={variant} />);
  const match = /^<script>([\s\S]*)<\/script>$/.exec(html);
  if (match?.[1] === undefined) throw new Error(`unexpected markup: ${html}`);
  return match[1];
}

function sha256(source: string): string {
  return `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;
}

describe("inline head scripts", () => {
  const scriptSrc =
    directives(buildContentSecurityPolicy({ nonce: "bm9uY2U=", isDev: false })).get("script-src") ??
    [];

  it.each(Object.keys(HEAD_INIT_SCRIPTS) as HeadInitVariant[])(
    "the %s script exactly as rendered is allowed by its hash",
    (variant) => {
      expect(scriptSrc).toContain(sha256(renderedScript(variant)));
    },
  );

  it("the shell script restores both the theme and the collapsed sidebar", () => {
    const shell = renderedScript("shell");
    expect(shell).toContain("delegate-theme");
    expect(shell).toContain("delegate-sidebar");
  });

  it.each(["app/layout.tsx", "app/global-error.tsx"])(
    "%s renders inline scripts only through HeadInitScript",
    (file) => {
      const source = readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
      expect(source).not.toContain("dangerouslySetInnerHTML");
      expect(source).toContain("<HeadInitScript");
    },
  );
});

describe("buildContentSecurityPolicy", () => {
  const nonce = "bm9uY2UtdmFsdWU=";
  const policy = directives(buildContentSecurityPolicy({ nonce, isDev: false }));

  it("allows scripts only by nonce and the head script hashes", () => {
    expect(policy.get("script-src")).toEqual([
      "'self'",
      `'nonce-${nonce}'`,
      ...INLINE_SCRIPT_HASHES,
      "'strict-dynamic'",
    ]);
    expect(INLINE_SCRIPT_HASHES).toHaveLength(2);
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.get("script-src")).not.toContain("'unsafe-eval'");
  });

  it("locks down every other source", () => {
    expect(policy.get("default-src")).toEqual(["'self'"]);
    expect(policy.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(policy.get("img-src")).toEqual(["'self'", "data:"]);
    expect(policy.get("font-src")).toEqual(["'self'"]);
    expect(policy.get("connect-src")).toEqual(["'self'"]);
    expect(policy.get("frame-src")).toEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
    expect(policy.get("form-action")).toEqual(["'self'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
  });

  it("adds unsafe-eval only in development, for React's dev tooling", () => {
    const dev = directives(buildContentSecurityPolicy({ nonce, isDev: true }));
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
  });

  it("rejects a nonce that could break out of the directive", () => {
    expect(() => buildContentSecurityPolicy({ nonce: "x'; script-src *", isDev: false })).toThrow();
  });
});

describe("createNonce", () => {
  it("is base64 and unique per call", () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(a.length).toBeGreaterThanOrEqual(22);
    expect(a).not.toBe(b);
  });
});

describe("next.config headers", () => {
  it("sets transport, sniffing, referrer, permissions and opener policies on every path", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules.map((rule) => rule.source)).toEqual(["/:path*"]);
    const headers = rules[0]?.headers ?? [];
    expect(Object.fromEntries(headers.map((h) => [h.key, h.value]))).toEqual({
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Cross-Origin-Opener-Policy": "same-origin",
    });
  });
});
