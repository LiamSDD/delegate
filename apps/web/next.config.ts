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

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  transpilePackages: [
    "@delegate/runtime",
    "@delegate/db",
    "@delegate/evals",
    "@delegate/mcp-server",
    "@delegate/sdk",
    "@delegate/policy",
    "@delegate/studio",
    "@delegate/studio-kit",
    "@delegate/studio-checks",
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
    return Promise.resolve([{ source: "/:path*", headers: [...STATIC_SECURITY_HEADERS] }]);
  },
};

export default nextConfig;
