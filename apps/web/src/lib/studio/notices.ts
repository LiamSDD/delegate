import { STUDIO_COPY } from "@delegate/studio";

import type { StudioClientError } from "./api-client";

export const WORKBENCH_COPY = {
  projectLimit: (used: number, limit: number) =>
    `You have ${String(used)} of ${String(limit)} projects. Download or wait for one to expire before starting another.`,
  expired:
    "This project has passed its retention and is being deleted. Nothing can be changed; download it while it is still listed.",
  runFailed: "The last build stopped with an error. Your earlier versions are untouched.",
  runActive: "A build is running. Changes open again when it finishes.",
  notFound: "No project with this link exists in this browser's workspace.",
  editsDisabledRun: "Direct edits wait until the running build finishes.",
  draftPreview:
    "The preview shows the saved version. Your unsaved changes appear in it after Save.",
  noModelYet: "No AI yet: this is the scaffold assembled by code from your words.",
} as const;

export type NoticeTone = "neutral" | "warning" | "danger";

export interface Notice {
  tone: NoticeTone;
  title: string;
  body: string;
  retryAfterSeconds: number | null;
  retryable: boolean;
}

export type ErrorContext = "list" | "project" | "create" | "change" | "branch" | "dataset";

function notice(
  tone: NoticeTone,
  title: string,
  body: string,
  error: StudioClientError,
  retryable: boolean,
): Notice {
  return { tone, title, body, retryAfterSeconds: error.retryAfterSeconds, retryable };
}

export function errorNotice(error: StudioClientError, context: ErrorContext): Notice {
  switch (error.code) {
    case "storage_full":
      return notice("warning", "Storage is full", STUDIO_COPY.storageFull, error, false);
    case "rate_limited":
      return notice(
        "warning",
        "Please wait",
        context === "create" || context === "branch"
          ? STUDIO_COPY.buildQuota
          : context === "change"
            ? STUDIO_COPY.changeQuota
            : error.message,
        error,
        true,
      );
    case "limit_reached":
      return notice(
        "warning",
        "Limit reached",
        context === "change" ? STUDIO_COPY.versionLimit : error.message,
        error,
        false,
      );
    case "unchanged":
      return notice("neutral", "Nothing to save", STUDIO_COPY.unchanged, error, false);
    case "run_active":
      return notice("neutral", "A build is running", WORKBENCH_COPY.runActive, error, true);
    case "not_found":
      return notice("danger", "Not found", WORKBENCH_COPY.notFound, error, false);
    case "not_available":
      return notice("neutral", STUDIO_COPY.notAvailable.title, error.message, error, false);
    case "not_implemented":
      return notice("neutral", "Not built yet", error.message, error, false);
    case "invalid_request":
      return notice(
        "danger",
        context === "dataset" ? "This CSV cannot be used" : "This request cannot be sent",
        context === "dataset"
          ? `${error.message} ${STUDIO_COPY.datasetRules}`
          : [error.message, ...error.issues.slice(0, 3)].join(" "),
        error,
        false,
      );
    case "forbidden_origin":
    case "not_authorised":
      return notice("danger", "Not allowed", error.message, error, false);
    case "network":
      return notice("danger", "Offline", error.message, error, true);
    default:
      return notice("danger", "Something went wrong", error.message, error, true);
  }
}
