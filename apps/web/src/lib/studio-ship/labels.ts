import { type PublishRule, type ReportReason } from "@delegate/studio";

export const PUBLISH_RULE_LABELS: Readonly<Record<PublishRule, string>> = {
  "executable-set": "A script outside the kit's pinned set",
  "remote-resource": "Loads something from another site",
  "credential-field": "Asks for a password",
  "payment-field": "Asks for card or bank details",
  "identity-field": "Asks for an identity number",
  "one-time-code-field": "Asks for a one-time code",
  "external-form-action": "A form that sends data to another site",
  "brand-login": "A brand name beside sign-in or account wording",
  "link-scheme": "A link that is not https, mailto or tel",
  "link-shortener": "A link through a URL shortener",
  "link-lookalike": "A link that looks like a different site",
  "hidden-text": "Text visitors cannot see",
  "static-checks-failed": "Checks on these files are failing",
  "model-flag": "Flagged by a model for a closer look",
};

export const REPORT_REASON_LABELS: Readonly<Record<ReportReason, string>> = {
  phishing: "It asks for passwords or account details",
  scam: "It is a scam or a fake offer",
  malware: "It tries to install something harmful",
  impersonation: "It pretends to be a person or a company",
  illegal: "It is illegal or harmful content",
  other: "Something else",
};

export function linkExpiry(expiresAt: string, now: number): string {
  const left = Date.parse(expiresAt) - now;
  if (!Number.isFinite(left) || left <= 0) return "Expired";
  const hours = Math.floor(left / 3_600_000);
  if (hours < 1) return `Expires in ${String(Math.max(1, Math.floor(left / 60_000)))} min`;
  if (hours < 48) return `Expires in ${String(hours)} hour${hours === 1 ? "" : "s"}`;
  return `Expires in ${String(Math.floor(hours / 24))} days`;
}

export function expiryDate(expiresAt: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(expiresAt));
}
