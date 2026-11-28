import { type PublicScanRule } from "@delegate/studio";

export const RULE_LABELS: Readonly<Record<PublicScanRule, string>> = {
  "credential-input": "Asks for a password or a one-time code",
  "payment-input": "Asks for card or bank details",
  "identity-input": "Asks for an identity number",
  "external-form-action": "A form that sends data to another site",
  "remote-script": "Loads a script, style or image from outside the kit",
  "inline-handler": "Runs code from an attribute or a script link",
  "brand-impersonation": "A brand name beside sign-in or payment wording",
  "external-link-lookalike": "A link that looks like a different site",
  "hidden-text": "Text visitors cannot see",
  "not-kit-output": "Not the kit's own output",
};

export function expiryLabel(expiresAt: string, now: number): string {
  const left = Date.parse(expiresAt) - now;
  if (!Number.isFinite(left) || left <= 0) return "Expired";
  const minutes = Math.floor(left / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 1) return `Deleted in ${String(hours)} h ${String(minutes % 60)} min`;
  return `Deleted in ${String(Math.max(1, minutes))} min`;
}
