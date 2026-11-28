const DISPLAY_IDS: Readonly<Record<string, string>> = {
  "guest-demo": "hosted-research",
  "ship-demo": "ship-patch-only",
  "studio-ship-guest": "studio-ship-unconnected",
  "studio-code-ship-guest": "studio-code-ship-unconnected",
  "public-demo-providers": "hosted-providers",
  "public-demo-ok": "public-ok",
};

const INTERNAL_ID = new RegExp(
  `(?<![\\w-])(?:${Object.keys(DISPLAY_IDS).join("|")})(?![\\w-])`,
  "g",
);

export function policyLabel(text: string): string {
  return text.replace(INTERNAL_ID, (id) => DISPLAY_IDS[id] ?? id);
}
