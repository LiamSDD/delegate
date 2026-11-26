import { foldText, type FoldedText, plainFold, skeletonOfPlain } from "./fold";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface PhraseMatcher {
  find(text: FoldedText): string | null;
}

export function phraseMatcher(
  phrases: readonly string[],
  options: { patterns?: readonly RegExp[]; exempt?: string } = {},
): PhraseMatcher {
  const exempt = options.exempt === undefined ? "" : `(?!${options.exempt})`;
  const build = (fold: (phrase: string) => string) => {
    const alternatives = [...new Set(phrases.map(fold))]
      .filter((phrase) => phrase !== "")
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp);
    return new RegExp(
      `(?<![a-z0-9])(?:${alternatives.join("|")})(?:e?s)?(?![a-z0-9])${exempt}`,
      "u",
    );
  };
  const plain = build(plainFold);
  const skeleton = build((phrase) => skeletonOfPlain(plainFold(phrase)));
  const patterns = options.patterns ?? [];
  return {
    find(text) {
      const direct = plain.exec(text.plain) ?? skeleton.exec(text.skeleton);
      if (direct !== null) return direct[0];
      for (const pattern of patterns) {
        const match = pattern.exec(text.plain);
        if (match !== null) return match[0];
      }
      return null;
    },
  };
}

export const FIELD_KINDS = ["credential", "payment", "identity", "one-time-code"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

const PRODUCT_EXEMPTION = "\\s*-?\\s*(?:manager|managers|less|free|generator|generators)(?![a-z])";

export const CREDENTIAL_TERMS: readonly string[] = [
  "password",
  "pass word",
  "passwd",
  "passcode",
  "passphrase",
  "pass phrase",
  "pin code",
  "pin number",
  "memorable word",
  "memorable information",
  "secret word",
  "security question",
  "security answer",
  "mother's maiden name",
  "maiden name",
  "seed phrase",
  "recovery phrase",
  "secret recovery phrase",
  "mnemonic phrase",
  "wallet phrase",
  "private key",
  "wallet key",
  "access token",
  "api key",
  "login details",
  "login credentials",
  "sign-in details",
  "credentials",
];

export const PAYMENT_TERMS: readonly string[] = [
  "card number",
  "card no",
  "credit card",
  "debit card",
  "cc number",
  "cvv",
  "cvv2",
  "cvc",
  "cv2",
  "csc",
  "card security code",
  "card verification",
  "card verification code",
  "expiry date",
  "expiration date",
  "exp date",
  "valid thru",
  "valid through",
  "mm/yy",
  "name on card",
  "cardholder",
  "card holder",
  "card details",
  "payment card",
  "iban",
  "sort code",
  "account number",
  "routing number",
  "bank account",
  "bank details",
  "bank login",
  "swift code",
  "bic code",
];

export const IDENTITY_TERMS: readonly string[] = [
  "social security number",
  "social security",
  "ssn",
  "national insurance number",
  "national insurance",
  "ni number",
  "passport number",
  "passport no",
  "driver's license number",
  "driver's license",
  "drivers license",
  "driving licence",
  "driving licence number",
  "driver's licence",
  "license number",
  "licence number",
  "tax id",
  "tax identification number",
  "taxpayer id",
  "tin number",
  "national id",
  "national id number",
  "identity card number",
  "id card number",
  "aadhaar",
  "medicare number",
];

export const ONE_TIME_CODE_TERMS: readonly string[] = [
  "one-time code",
  "one time code",
  "onetime code",
  "one-time password",
  "one time password",
  "one-time pin",
  "otp",
  "otp code",
  "verification code",
  "security code",
  "authentication code",
  "auth code",
  "2fa",
  "2fa code",
  "two-factor code",
  "two factor code",
  "two-factor",
  "mfa code",
  "sms code",
  "text message code",
  "authenticator code",
  "login code",
  "sign-in code",
  "code we sent",
  "code we texted",
  "code sent to your phone",
];

const BARE_PIN = /^(?:your |enter (?:your )?|bank |card |atm |security )?pin\s*[:*?.]?$/u;
const DIGIT_CODE = /\b(?:\d|four|five|six|eight)[- ]digit (?:code|pin|number)\b/u;

export const FIELD_MATCHERS: Readonly<Record<FieldKind, PhraseMatcher>> = {
  credential: phraseMatcher(CREDENTIAL_TERMS, { exempt: PRODUCT_EXEMPTION, patterns: [BARE_PIN] }),
  payment: phraseMatcher(PAYMENT_TERMS),
  identity: phraseMatcher(IDENTITY_TERMS),
  "one-time-code": phraseMatcher(ONE_TIME_CODE_TERMS, { patterns: [DIGIT_CODE] }),
};

export interface FieldMatch {
  kind: FieldKind;
  term: string;
}

export function classifyFieldLabel(text: string | FoldedText): FieldMatch | null {
  const folded = typeof text === "string" ? foldText(text) : text;
  if (folded.plain === "") return null;
  for (const kind of FIELD_KINDS) {
    const term = FIELD_MATCHERS[kind].find(folded);
    if (term !== null) return { kind, term };
  }
  return null;
}

const REQUEST_VERBS = [
  "enter",
  "type",
  "type in",
  "re-enter",
  "reenter",
  "confirm",
  "verify",
  "provide",
  "update",
  "input",
  "submit",
  "give us",
  "send us",
  "share",
  "tell us",
  "fill in",
  "reply with",
  "unlock with",
];

const REQUESTED_TERMS = [
  ...CREDENTIAL_TERMS.filter((term) => term !== "credentials"),
  ...PAYMENT_TERMS.filter((term) => !["csc", "iban"].includes(term)),
  ...IDENTITY_TERMS,
  ...ONE_TIME_CODE_TERMS.filter((term) => term !== "2fa" && term !== "two-factor"),
  "bank card",
  "credentials",
];

function requestPattern(fold: (phrase: string) => string): RegExp {
  const verbs = [...new Set(REQUEST_VERBS.map(fold))].map(escapeRegExp).join("|");
  const terms = [...new Set(REQUESTED_TERMS.map(fold))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  return new RegExp(
    `(?<![a-z0-9])(?:${verbs})(?:\\s+[^\\s]+){0,3}?\\s+(?:${terms}|pin)(?:e?s)?(?![a-z0-9])(?!${PRODUCT_EXEMPTION})`,
    "u",
  );
}

const REQUEST_PLAIN = requestPattern(plainFold);
const REQUEST_SKELETON = requestPattern((phrase) => skeletonOfPlain(plainFold(phrase)));

export function findSensitiveRequest(text: FoldedText): string | null {
  return (REQUEST_PLAIN.exec(text.plain) ?? REQUEST_SKELETON.exec(text.skeleton))?.[0] ?? null;
}

export const AUTOCOMPLETE_KINDS: Readonly<Record<string, FieldKind>> = {
  "current-password": "credential",
  "new-password": "credential",
  "one-time-code": "one-time-code",
  "cc-name": "payment",
  "cc-given-name": "payment",
  "cc-family-name": "payment",
  "cc-number": "payment",
  "cc-exp": "payment",
  "cc-exp-month": "payment",
  "cc-exp-year": "payment",
  "cc-csc": "payment",
  "cc-type": "payment",
  "transaction-amount": "payment",
  webauthn: "credential",
};

export function autocompleteKind(value: string | null): FieldKind | null {
  if (value === null) return null;
  for (const token of value.toLowerCase().split(/\s+/))
    if (token in AUTOCOMPLETE_KINDS) return AUTOCOMPLETE_KINDS[token] ?? null;
  return null;
}
