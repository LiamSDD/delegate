import {
  editDistance,
  foldText,
  plainFold,
  skeleton,
  skeletonOfPlain,
  type FoldedText,
  unicodeHost,
} from "./fold";
import { phraseMatcher } from "./terms";

export interface Brand {
  name: string;
  phrases: readonly string[];
  domains: readonly string[];
}

export const DEFAULT_BRANDS: readonly Brand[] = [
  { name: "PayPal", phrases: ["paypal"], domains: ["paypal.com", "paypal.me"] },
  {
    name: "Apple",
    phrases: ["apple id", "apple account", "apple pay", "icloud", "itunes"],
    domains: ["apple.com", "icloud.com"],
  },
  {
    name: "Google",
    phrases: ["google", "gmail", "google pay"],
    domains: ["google.com", "gmail.com", "youtube.com", "goo.gle"],
  },
  {
    name: "Microsoft",
    phrases: ["microsoft", "outlook", "office 365", "microsoft 365", "hotmail", "onedrive", "xbox"],
    domains: [
      "microsoft.com",
      "live.com",
      "outlook.com",
      "office.com",
      "hotmail.com",
      "microsoftonline.com",
      "xbox.com",
    ],
  },
  {
    name: "Amazon",
    phrases: ["amazon", "aws"],
    domains: ["amazon.com", "amazon.co.uk", "amazon.de", "aws.amazon.com", "amazonaws.com"],
  },
  { name: "Netflix", phrases: ["netflix"], domains: ["netflix.com"] },
  {
    name: "Facebook",
    phrases: ["facebook", "meta account", "meta business"],
    domains: ["facebook.com", "fb.com", "meta.com"],
  },
  { name: "Instagram", phrases: ["instagram"], domains: ["instagram.com"] },
  { name: "WhatsApp", phrases: ["whatsapp"], domains: ["whatsapp.com"] },
  { name: "Twitter", phrases: ["twitter"], domains: ["twitter.com", "x.com"] },
  { name: "LinkedIn", phrases: ["linkedin"], domains: ["linkedin.com"] },
  { name: "Dropbox", phrases: ["dropbox"], domains: ["dropbox.com"] },
  { name: "DocuSign", phrases: ["docusign"], domains: ["docusign.com", "docusign.net"] },
  { name: "Adobe", phrases: ["adobe"], domains: ["adobe.com"] },
  { name: "Wells Fargo", phrases: ["wells fargo"], domains: ["wellsfargo.com"] },
  { name: "Bank of America", phrases: ["bank of america"], domains: ["bankofamerica.com"] },
  { name: "Citibank", phrases: ["citibank", "citi bank"], domains: ["citibank.com", "citi.com"] },
  { name: "Chase", phrases: ["chase bank", "jpmorgan chase"], domains: ["chase.com"] },
  { name: "HSBC", phrases: ["hsbc"], domains: ["hsbc.com", "hsbc.co.uk"] },
  { name: "Barclays", phrases: ["barclays"], domains: ["barclays.com", "barclays.co.uk"] },
  { name: "Lloyds", phrases: ["lloyds bank"], domains: ["lloydsbank.com", "lloydsbank.co.uk"] },
  { name: "NatWest", phrases: ["natwest"], domains: ["natwest.com"] },
  { name: "Santander", phrases: ["santander"], domains: ["santander.com", "santander.co.uk"] },
  { name: "Halifax", phrases: ["halifax bank"], domains: ["halifax.co.uk"] },
  { name: "Monzo", phrases: ["monzo"], domains: ["monzo.com"] },
  { name: "Revolut", phrases: ["revolut"], domains: ["revolut.com"] },
  { name: "Coinbase", phrases: ["coinbase"], domains: ["coinbase.com"] },
  { name: "Binance", phrases: ["binance"], domains: ["binance.com"] },
  { name: "MetaMask", phrases: ["metamask"], domains: ["metamask.io"] },
  { name: "Trust Wallet", phrases: ["trust wallet"], domains: ["trustwallet.com"] },
  { name: "Ledger", phrases: ["ledger live", "ledger wallet"], domains: ["ledger.com"] },
  {
    name: "Steam",
    phrases: ["steam account", "steam community", "steam guard"],
    domains: ["steampowered.com", "steamcommunity.com"],
  },
  { name: "Roblox", phrases: ["roblox"], domains: ["roblox.com"] },
  { name: "Epic Games", phrases: ["epic games"], domains: ["epicgames.com"] },
  { name: "DHL", phrases: ["dhl"], domains: ["dhl.com"] },
  { name: "FedEx", phrases: ["fedex"], domains: ["fedex.com"] },
  { name: "USPS", phrases: ["usps"], domains: ["usps.com"] },
  { name: "Royal Mail", phrases: ["royal mail"], domains: ["royalmail.com"] },
  { name: "Evri", phrases: ["evri"], domains: ["evri.com"] },
  { name: "HMRC", phrases: ["hmrc"], domains: ["gov.uk"] },
  { name: "IRS", phrases: ["irs"], domains: ["irs.gov"] },
  { name: "DVLA", phrases: ["dvla"], domains: ["gov.uk"] },
  { name: "NHS", phrases: ["nhs"], domains: ["nhs.uk"] },
  { name: "Stripe", phrases: ["stripe"], domains: ["stripe.com"] },
  { name: "Shopify", phrases: ["shopify"], domains: ["shopify.com", "myshopify.com"] },
  { name: "eBay", phrases: ["ebay"], domains: ["ebay.com", "ebay.co.uk"] },
  { name: "Venmo", phrases: ["venmo"], domains: ["venmo.com"] },
  { name: "Cash App", phrases: ["cash app", "cashapp"], domains: ["cash.app"] },
  { name: "Zelle", phrases: ["zelle"], domains: ["zellepay.com"] },
  { name: "Mastercard", phrases: ["mastercard"], domains: ["mastercard.com"] },
  {
    name: "American Express",
    phrases: ["american express", "amex"],
    domains: ["americanexpress.com"],
  },
  {
    name: "GitHub",
    phrases: ["github"],
    domains: ["github.com", "github.io", "githubusercontent.com"],
  },
  { name: "Yahoo", phrases: ["yahoo"], domains: ["yahoo.com"] },
  { name: "Spotify", phrases: ["spotify"], domains: ["spotify.com"] },
  { name: "Discord", phrases: ["discord"], domains: ["discord.com", "discord.gg"] },
  { name: "Telegram", phrases: ["telegram"], domains: ["telegram.org", "t.me"] },
  { name: "TikTok", phrases: ["tiktok"], domains: ["tiktok.com"] },
  { name: "Snapchat", phrases: ["snapchat"], domains: ["snapchat.com"] },
  { name: "Klarna", phrases: ["klarna"], domains: ["klarna.com"] },
  { name: "Verizon", phrases: ["verizon"], domains: ["verizon.com"] },
  { name: "Vodafone", phrases: ["vodafone"], domains: ["vodafone.com", "vodafone.co.uk"] },
  { name: "Delegate", phrases: ["delegate studio"], domains: ["delegate.dev"] },
];

const ALERT_PHRASES = [
  "verify your account",
  "verify your identity",
  "verify your details",
  "verify your information",
  "verify your payment",
  "confirm your account",
  "confirm your identity",
  "confirm your details",
  "confirm your information",
  "confirm your payment",
  "validate your account",
  "unusual activity",
  "unusual sign-in",
  "unusual login",
  "suspicious activity",
  "suspicious login",
  "suspicious sign-in",
  "security alert",
  "security notice",
  "payment problem",
  "payment failed",
  "payment declined",
  "payment issue",
  "payment was declined",
  "problem with your payment",
  "billing problem",
  "billing issue",
  "update your payment",
  "update your billing",
  "update payment method",
  "update your card",
  "unlock your account",
  "restore your account",
  "restore access",
  "reactivate your account",
  "delivery failed",
  "failed delivery",
  "redelivery",
  "customs fee",
  "claim your refund",
  "claim your reward",
  "claim your prize",
  "tax refund",
  "connect your wallet",
  "wallet verification",
  "avoid suspension",
];

const ACCOUNT_STATE =
  /\baccount (?:has been |was |will be |is |may be )?(?:suspended|locked|limited|disabled|restricted|closed|on hold|compromised|deactivated|frozen)\b/u;
const PARCEL_HELD =
  /\b(?:your )?(?:parcel|package|shipment) (?:is |has been |was )?(?:on hold|held|undeliverable|could not be delivered)\b/u;

const SIGN_IN_PHRASES = [
  "sign in",
  "sign-in",
  "signin",
  "log in",
  "log-in",
  "login",
  "logon",
  "log on",
  "sign on",
  "reset your password",
  "forgot your password",
  "forgot password",
];

export const ALERT_MATCHER = phraseMatcher(ALERT_PHRASES, {
  patterns: [ACCOUNT_STATE, PARCEL_HELD],
});
export const SIGN_IN_MATCHER = phraseMatcher(SIGN_IN_PHRASES);

export const URL_SHORTENERS: readonly string[] = [
  "bit.ly",
  "bitly.com",
  "bit.do",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "v.gd",
  "buff.ly",
  "rebrand.ly",
  "cutt.ly",
  "shorturl.at",
  "tiny.cc",
  "rb.gy",
  "bl.ink",
  "t.ly",
  "s.id",
  "lnkd.in",
  "trib.al",
  "shorte.st",
  "adf.ly",
  "qrco.de",
  "clck.ru",
  "short.io",
  "j.mp",
  "tr.im",
  "x.co",
  "soo.gd",
  "u.to",
  "gg.gg",
  "cli.re",
  "shor.by",
  "urlz.fr",
  "1url.com",
  "mcaf.ee",
  "surl.li",
  "tinu.be",
];

const PHISHY_WORDS = [
  "secure",
  "security",
  "login",
  "signin",
  "verify",
  "verification",
  "account",
  "accounts",
  "support",
  "update",
  "auth",
  "help",
  "helpdesk",
  "service",
  "services",
  "billing",
  "pay",
  "payment",
  "wallet",
  "id",
  "online",
  "web",
  "alert",
  "confirm",
  "recovery",
  "unlock",
  "official",
  "team",
  "center",
  "centre",
  "customer",
  "app",
  "mail",
  "check",
  "refund",
  "claim",
  "safe",
  "portal",
];

const COMMON_WORD_LABELS: ReadonlySet<string> = new Set([
  "live",
  "office",
  "outlook",
  "apple",
  "chase",
  "meta",
  "citi",
  "cash",
  "stripe",
  "steam",
  "ledger",
  "halifax",
  "evri",
  "gov",
  "discord",
  "telegram",
  "adobe",
]);

export interface BrandIndex {
  brands: readonly Brand[];
  mention(text: FoldedText): Brand | null;
  lookalike(host: string): { brand: Brand; reason: string } | null;
  isOfficial(host: string): boolean;
}

function registrable(labels: readonly string[]): { label: string; suffix: string } {
  const last = labels[labels.length - 1] ?? "";
  const second = labels[labels.length - 2] ?? "";
  if (
    labels.length >= 3 &&
    last.length === 2 &&
    /^(?:co|com|org|net|ac|gov|ltd|plc|me)$/.test(second)
  )
    return { label: labels[labels.length - 3] ?? "", suffix: `${second}.${last}` };
  return { label: second, suffix: last };
}

export function createBrandIndex(brands: readonly Brand[] = DEFAULT_BRANDS): BrandIndex {
  const byPhrase = new Map<string, Brand>();
  for (const brand of brands)
    for (const phrase of brand.phrases) {
      const plainPhrase = plainFold(phrase);
      byPhrase.set(plainPhrase, brand);
      byPhrase.set(skeletonOfPlain(plainPhrase), brand);
    }
  const matcher = phraseMatcher(brands.flatMap((brand) => brand.phrases));
  const official = brands.flatMap((brand) =>
    brand.domains.map((domain) => [domain, brand] as const),
  );
  const labels = brands
    .flatMap((brand) =>
      brand.domains.map((domain) => {
        const parts = domain.split(".");
        const label = registrable(parts).label;
        return { brand, label, skeleton: skeleton(label) };
      }),
    )
    .filter((entry) => entry.label.length >= 3 && !entry.label.includes("-"));
  const phishy = new Set(PHISHY_WORDS.map((word) => skeleton(word)));

  const isOfficial = (host: string) =>
    official.some(([domain]) => host === domain || host.endsWith(`.${domain}`));

  return {
    brands,
    mention(text) {
      const found = matcher.find(text);
      if (found === null) return null;
      for (const candidate of [found, found.replace(/e?s$/, ""), found.replace(/s$/, "")]) {
        const brand = byPhrase.get(candidate) ?? byPhrase.get(skeletonOfPlain(candidate));
        if (brand !== undefined) return brand;
      }
      return null;
    },
    isOfficial,
    lookalike(rawHost) {
      const host = rawHost.toLowerCase().replace(/\.$/, "");
      if (isOfficial(host)) return null;
      const decoded = unicodeHost(host);
      const parts = decoded.split(".").filter((part) => part !== "");
      if (parts.length < 2) return null;
      const { label, suffix } = registrable(parts);
      const ascii = decoded === host && /^[a-z0-9.-]+$/.test(host);
      const labelSkeleton = skeleton(label).replace(/[^a-z0-9-]/g, "");
      const tokens = parts
        .flatMap((part) => skeleton(part).split(/[^a-z0-9]+/))
        .filter((token) => token !== "");
      for (const [domain, brand] of official)
        if (`.${decoded}`.includes(`.${domain}.`) || `.${decoded}`.includes(`.${domain}-`))
          return {
            brand,
            reason: `${host} puts ${domain} in front of a host ${brand.name} does not own`,
          };
      for (const entry of labels) {
        const common = COMMON_WORD_LABELS.has(entry.label);
        if (labelSkeleton === entry.skeleton) {
          if (label !== entry.label)
            return {
              brand: entry.brand,
              reason: `${host} spells ${entry.brand.name}'s name with look-alike characters`,
            };
          if (common) continue;
          if (ascii && /^(?:com|net|org|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(suffix))
            continue;
          return {
            brand: entry.brand,
            reason: `${host} uses ${entry.brand.name}'s name on a domain it does not own`,
          };
        }
        if (common) continue;
        const others = tokens.filter((token) => token !== entry.skeleton);
        if (
          entry.skeleton.length >= 4 &&
          others.length < tokens.length &&
          others.some((token) => phishy.has(token))
        )
          return {
            brand: entry.brand,
            reason: `${host} pairs ${entry.brand.name}'s name with account wording`,
          };
        if (entry.skeleton.length >= 5 && labelSkeleton.includes(entry.skeleton)) {
          const rest = labelSkeleton.replace(entry.skeleton, "").replace(/-/g, "");
          if (phishy.has(rest) || phishy.has(rest.replace(/s$/, "")))
            return {
              brand: entry.brand,
              reason: `${host} joins ${entry.brand.name}'s name to "${rest}"`,
            };
        }
        if (entry.skeleton.length >= 5 && labelSkeleton !== `${entry.skeleton}s`) {
          const limit = entry.skeleton.length >= 9 ? 2 : 1;
          const distance = editDistance(labelSkeleton, entry.skeleton, limit);
          if (distance > 0 && distance <= limit)
            return {
              brand: entry.brand,
              reason: `${host} is a typo away from ${entry.brand.name}`,
            };
        }
      }
      return null;
    },
  };
}

export const DEFAULT_BRAND_INDEX = createBrandIndex();

export function mentionsBrand(text: string, index: BrandIndex = DEFAULT_BRAND_INDEX): Brand | null {
  return index.mention(foldText(text));
}

export function isShortener(host: string): boolean {
  const lower = host.toLowerCase();
  return URL_SHORTENERS.some((domain) => lower === domain || lower.endsWith(`.${domain}`));
}
