import path from "node:path";
import type { NextConfig } from "next";

const monorepoRoot = path.join(import.meta.dirname, "..", "..");

export const STATIC_SECURITY_HEADERS: readonly { key: string; value: string }[] = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

export const PUBLIC_HOST_SECURITY_HEADERS: readonly { key: string; value: string }[] = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

export function publicHostName(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed === "") return null;
  try {
    return new URL(trimmed).hostname;
  } catch {
    return null;
  }
}

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
  has?: { type: "host"; value: string }[];
  missing?: { type: "host"; value: string }[];
}

export function securityHeaderRules(publicOrigin: string | undefined): HeaderRule[] {
  const host = publicHostName(publicOrigin);
  if (host === null) return [{ source: "/:path*", headers: [...STATIC_SECURITY_HEADERS] }];
  const exact = [{ type: "host" as const, value: host.replaceAll(".", "\\.") }];
  return [
    { source: "/:path*", missing: exact, headers: [...STATIC_SECURITY_HEADERS] },
    { source: "/:path*", has: exact, headers: [...PUBLIC_HOST_SECURITY_HEADERS] },
  ];
}

export const WELL_KNOWN_REWRITES: readonly { source: string; destination: string }[] = [
  { source: "/.well-known/oauth-protected-resource", destination: "/api/oauth/protected-resource" },
  {
    source: "/.well-known/oauth-protected-resource/api/mcp",
    destination: "/api/oauth/protected-resource",
  },
  {
    source: "/.well-known/oauth-authorization-server",
    destination: "/api/oauth/authorization-server",
  },
  { source: "/.well-known/agent-card.json", destination: "/api/a2a/card" },
  {
    source: "/a2a/:agentId/.well-known/agent-card.json",
    destination: "/api/a2a/agents/:agentId/card",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  agentRules: false,
  transpilePackages: [
    "@delegate/runtime",
    "@delegate/db",
    "@delegate/evals",
    "@delegate/interop",
    "@delegate/mcp-server",
    "@delegate/sdk",
    "@delegate/policy",
    "@delegate/studio",
    "@delegate/studio-kit",
    "@delegate/studio-checks",
    "@delegate/public-sites",
  ],
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-pgvector"],
  outputFileTracingRoot: monorepoRoot,
  outputFileTracingIncludes: {
    "/**": ["../../pnpm-workspace.yaml", "../../packages/runtime/prompts/**/*"],
    "/api/studio/code/**": ["../../templates/studio/**/*"],
    "/docs/**": [
      "../../docs/*.md",
      "../../docs/adr/*.md",
      "../../docs/guides/*.md",
      "../../packages/db/README.md",
      "../../packages/evals/datasets/README.md",
      "../../packages/evals/results/redteam.json",
    ],
  },
  turbopack: {
    root: monorepoRoot,
  },
  headers() {
    return Promise.resolve(securityHeaderRules(process.env.STUDIO_PUBLIC_ORIGIN));
  },
  rewrites() {
    return Promise.resolve(WELL_KNOWN_REWRITES.map((rewrite) => ({ ...rewrite })));
  },
};

export default nextConfig;
