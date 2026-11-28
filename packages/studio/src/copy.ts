export const STUDIO_COPY = {
  notAvailable: {
    title: "Studio is not available yet",
    body: "Studio turns a description into a working website or web app you can preview, change, check and ship. It is being built and is switched off on this deployment.",
  },
  scaffold: {
    badge: "Scaffold",
    body: "This first version was assembled by code from your own words. No model has written anything yet.",
  },
  fallback: {
    badge: "Built without a model",
    body: "The free models were unavailable, so this version uses the scaffold and your own words. Ask for a change to try again.",
  },
  mixed: {
    badge: "Partly filled by code",
    body: "Some blocks could not be written by a model and keep their default text. They are marked on the page.",
  },
  sample: {
    badge: "Sample content",
    body: "Delegate does not invent testimonials, statistics or customer names. Replace sample content with your own before you ship.",
  },
  partial: {
    badge: "Checks still open",
    body: "The build stopped at its budget with checks still failing. They are listed under Checks.",
  },
  browserChecks: {
    badge: "Checked in your browser",
    body: "These results were reported by your own browser. They are shown for information and never unlock publishing.",
  },
  previewForm: "Preview: nothing was sent.",
  hostedForm: "This is a shared preview. Nothing was sent.",
  hostedBanner:
    "Made by a Delegate user, not by Delegate. Do not enter passwords or payment details.",
  aiAtCapacity: "AI is at capacity. Free model capacity is shared; try again in a minute.",
  aiQuota: "This project has used its AI allowance for today.",
  storageFull:
    "Studio is busy right now. Existing projects still open; try a new project again later.",
  modelCapacity: "Free model capacity is used up for now. Your project and its scaffold are saved.",
  shareNeedsGithub:
    "A share link on this site is tied to a GitHub account, so every page here has an accountable author. Connect GitHub to create one; Download and Open in StackBlitz work without it.",
  retention:
    "Projects are kept for 90 days in this browser's workspace. Download a project to keep it longer.",
  buildQuota: "You have started as many builds as one hour allows. Your projects are saved.",
  changeQuota: "This project has had as many changes as one hour allows. Try again shortly.",
  versionLimit:
    "This project has reached its version limit. Download it, or branch it into a new project to keep going.",
  unchanged: "Nothing changed, so no new version was made.",
  continuing:
    "Still building. It continues while this page is open, and finishes on its own within a day if you leave.",
  kitUpdated:
    "Studio's kit was updated after this version was built. The preview shows the current rendering.",
  shareReports:
    "A share link is taken down when visitors report it. Only Delegate's operator can restore it.",
  shareIsConsent:
    "Your approval confirms these are the pages you want public. It is not a safety review.",
  aiKeyFollowsHead:
    "A key follows the project's latest version: features you remove stop working on exported sites.",
  datasetRules:
    "CSV only, up to 256 KB, 2,000 rows and 24 columns. Cells are kept as text or numbers; formulas are never run.",
  outOfScope:
    "Studio builds static sites and browser-only apps. It does not build accounts, payments, server databases, file uploads or custom backends.",
} as const;

export type StudioCopyKey = keyof typeof STUDIO_COPY;

export const BANNED_COPY_PATTERNS: readonly RegExp[] = [
  /\blorem ipsum\b/i,
  /\byour (?:company|business|product) name here\b/i,
  /\[(?:insert|placeholder|todo)[^\]]*\]/i,
  /\b(?:trusted by|used by|loved by) (?:over )?\d[\d,.]*\+? /i,
  /\b\d{1,3}(?:\.\d+)?% (?:of customers|satisfaction|uptime)\b/i,
];
