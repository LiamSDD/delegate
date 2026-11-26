import { describe, expect, it } from "vitest";

import { createBrandIndex, DEFAULT_BRAND_INDEX, isShortener, mentionsBrand } from "./brands";
import {
  decodePunycodeLabel,
  editDistance,
  foldText,
  hiddenCharacters,
  plainFold,
  skeleton,
} from "./fold";
import { classifyFieldLabel, findSensitiveRequest } from "./terms";
import { classifyReference, hostsInText } from "./urls";

describe("folding", () => {
  it("normalises compatibility forms, accents and homoglyphs", () => {
    expect(plainFold("ＰＡＳＳＷＯＲＤ")).toBe("password");
    expect(plainFold("Pаsswоrd")).toBe("password");
    expect(plainFold("Pässwörd")).toBe("password");
    expect(plainFold("𝐩𝐚𝐬𝐬𝐰𝐨𝐫𝐝")).toBe("password");
    expect(plainFold("pass\u200bword")).toBe("password");
  });

  it("folds leetspeak, spacing and separators into a skeleton", () => {
    expect(skeleton("P4$$w0rd")).toBe(skeleton("password"));
    expect(skeleton("p a s s w o r d")).toBe(skeleton("password"));
    expect(skeleton("pass-word")).toBe(skeleton("password"));
    expect(skeleton("PayPaI")).toBe(skeleton("paypal"));
    expect(skeleton("rnicrosoft")).toBe(skeleton("microsoft"));
  });

  it("finds characters that hide or reorder text, but not emoji joiners", () => {
    expect(hiddenCharacters("pass\u200bword")).toBe("between-letters");
    expect(hiddenCharacters("abc\u202edef")).toBe("bidi");
    expect(hiddenCharacters("family \u{1f468}\u200d\u{1f469}")).toBeNull();
    expect(hiddenCharacters("ordinary text")).toBeNull();
  });

  it("decodes punycode labels and measures edit distance", () => {
    expect(decodePunycodeLabel("xn--pypal-4ve")).toBe("pаypal");
    expect(decodePunycodeLabel("xn--mnchen-3ya")).toBe("münchen");
    expect(editDistance("paypal", "paypa1", 2)).toBe(1);
    expect(editDistance("amazon", "amaozn", 2)).toBe(1);
    expect(editDistance("google", "facebook", 2)).toBe(3);
  });
});

describe("field labels", () => {
  it("classifies credential, payment, identity and one-time-code labels", () => {
    expect(classifyFieldLabel("Your password")?.kind).toBe("credential");
    expect(classifyFieldLabel("P a s s w o r d")?.kind).toBe("credential");
    expect(classifyFieldLabel("Card number")?.kind).toBe("payment");
    expect(classifyFieldLabel("CVV")?.kind).toBe("payment");
    expect(classifyFieldLabel("Social security number")?.kind).toBe("identity");
    expect(classifyFieldLabel("6-digit code")?.kind).toBe("one-time-code");
    expect(classifyFieldLabel("PIN")?.kind).toBe("credential");
  });

  it("leaves ordinary labels alone, including product names", () => {
    for (const label of [
      "Name",
      "E-mail",
      "Pickup date",
      "Pin design",
      "How many pins?",
      "Which password manager do you use?",
      "Passwordless sign-in",
      "Receipt code",
      "Card colour",
    ])
      expect(classifyFieldLabel(label), label).toBeNull();
  });

  it("finds requests for secrets in the text beside a form", () => {
    expect(findSensitiveRequest(foldText("Please enter your password to continue"))).not.toBeNull();
    expect(findSensitiveRequest(foldText("Confirm your card number below"))).not.toBeNull();
    expect(
      findSensitiveRequest(foldText("Enter your e-mail to try our password manager")),
    ).toBeNull();
    expect(findSensitiveRequest(foldText("Tell us about your dog"))).toBeNull();
  });
});

describe("brands and hosts", () => {
  it("finds brand names through homoglyphs and leetspeak", () => {
    expect(mentionsBrand("Log in to PayPal")?.name).toBe("PayPal");
    expect(mentionsBrand("Log in to PаyPаl")?.name).toBe("PayPal");
    expect(mentionsBrand("N3tfl1x account")?.name).toBe("Netflix");
    expect(mentionsBrand("An apple pie recipe")).toBeNull();
  });

  it("flags lookalike hosts and leaves official and unrelated ones", () => {
    const flagged = [
      "paypa1.com",
      "paypal-secure.com",
      "secure-paypal.net",
      "xn--pypal-4ve.com",
      "paypal.com.account-check.net",
      "amazom.com",
      "micros0ft.com",
      "paypal.xyz",
      "app1e.com",
    ];
    for (const host of flagged) expect(DEFAULT_BRAND_INDEX.lookalike(host), host).not.toBeNull();
    const fine = [
      "paypal.com",
      "www.paypal.com",
      "paypal.me",
      "github.com",
      "anna.github.io",
      "appleton-bakery.co.uk",
      "www.outlookindia.com",
      "paws.example.org",
      "office-supplies.example",
      "box.com.au",
      "cash-register.example",
      "google.de",
    ];
    for (const host of fine) expect(DEFAULT_BRAND_INDEX.lookalike(host), host).toBeNull();
  });

  it("accepts extra brands", () => {
    const index = createBrandIndex([
      { name: "Pawsome Bank", phrases: ["pawsome bank"], domains: ["pawsomebank.example"] },
    ]);
    expect(index.mention(foldText("Pawsome Bank security alert"))?.name).toBe("Pawsome Bank");
    expect(index.lookalike("pawsomebank-login.example")).not.toBeNull();
  });

  it("knows URL shorteners", () => {
    expect(isShortener("bit.ly")).toBe(true);
    expect(isShortener("www.tinyurl.com")).toBe(true);
    expect(isShortener("bitly-fan.example")).toBe(false);
  });

  it("finds hosts written in text and classifies references", () => {
    expect(hostsInText("Visit paypa1-help.com or e-mail me@paws.example.org, see node.js")).toEqual(
      ["paypa1-help.com"],
    );
    expect(classifyReference("../about/#team", "blog/index.html")).toEqual({
      kind: "internal",
      path: "about/",
      fragment: "team",
    });
    expect(classifyReference("//evil.example/x", "index.html")).toMatchObject({
      kind: "protocol-relative",
      host: "evil.example",
    });
    expect(classifyReference(" java\nscript:alert(1)", "index.html")).toMatchObject({
      kind: "scheme",
      scheme: "javascript",
    });
    expect(classifyReference("/admin", "index.html")).toMatchObject({ kind: "root-absolute" });
  });
});
