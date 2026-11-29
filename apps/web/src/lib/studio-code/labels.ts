import type { CodeTemplateId, CodeVersionStatus } from "@delegate/studio";

export const CODE_TEMPLATE_LABELS: Readonly<Record<CodeTemplateId, string>> = {
  "vite-react": "Vite and React",
  "next-app": "Next.js",
  "next-fullstack": "Next.js with sign-in and a database",
  "node-api": "Node.js API",
  "node-cli": "Node.js command-line tool",
  "browser-extension": "Browser extension",
};

export const CODE_TEMPLATE_NOTES: Readonly<Record<CodeTemplateId, string>> = {
  "vite-react": "A browser app that previews here.",
  "next-app": "A server-rendered app with pages and routes.",
  "next-fullstack": "Sign-in, a database, API routes and test-mode checkout.",
  "node-api": "A JSON API with routes and tests.",
  "node-cli": "A command-line tool you run with Node.js.",
  "browser-extension": "A Manifest V3 extension for Chrome.",
};

export type CodeStatusTone = "neutral" | "success" | "warning" | "danger";

export function codeStatus(head: { status: CodeVersionStatus; stubs: number } | null): {
  label: string;
  tone: CodeStatusTone;
} {
  if (head === null) return { label: "Not built yet", tone: "neutral" };
  if (head.status === "scaffold") return { label: "Starting template", tone: "neutral" };
  if (head.status === "failed") return { label: "Build failed", tone: "danger" };
  if (head.stubs > 0)
    return {
      label: `${String(head.stubs)} ${head.stubs === 1 ? "stub" : "stubs"}`,
      tone: "warning",
    };
  if (head.status === "partial") return { label: "Checks open", tone: "warning" };
  return { label: "Checks passed", tone: "success" };
}

export function codeHeadLine(
  head: { number: number; status: CodeVersionStatus; stubs: number } | null,
): string {
  if (head === null) return "No version yet.";
  const label = `Version ${String(head.number)}`;
  if (head.status === "scaffold") return `${label}: the starting template, not built yet.`;
  if (head.status === "failed") return `${label}: the build failed.`;
  if (head.stubs > 0)
    return `${label}: built; ${String(head.stubs)} ${head.stubs === 1 ? "file is a code stub" : "files are code stubs"}.`;
  if (head.status === "partial") return `${label}: built, some checks still open.`;
  return `${label}: built, checks passed.`;
}
