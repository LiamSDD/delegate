import path from "node:path";
import type { NextConfig } from "next";

const monorepoRoot = path.join(import.meta.dirname, "..", "..");

export const EVERY_RESPONSE: readonly { key: string; value: string }[] = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@delegate/studio", "@delegate/studio-kit", "@delegate/studio-checks"],
  outputFileTracingRoot: monorepoRoot,
  turbopack: { root: monorepoRoot },
  headers() {
    return Promise.resolve([{ source: "/:path*", headers: [...EVERY_RESPONSE] }]);
  },
};

export default nextConfig;
