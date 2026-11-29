import { describe, expect, it } from "vitest";

import { GROUNDING_COPY, groundReply, numbersIn } from "./grounding";

const HOUSE = {
  text: "Fleur Bakery's secret weekend special is the Pistachio Kouign-amann at 4.90 EUR, sold only on Saturdays. Orders by phone: +33 4 00 00 00 00.",
};

describe("groundReply", () => {
  it("drops an invented, falsely cited claim, fixes a wrong citation and removes the made-up reference list", () => {
    const result = groundReply({
      reply:
        "Yes, we're open Monday from 7:00 AM to 7:00 PM [1]. The Saturday special is the Pistachio Kouign-amann at 4.90 EUR [2].\n\n— Mila\n\n[1] Fleur Bakery Opening Hours\n[2] Fleur Bakery Menu and Prices",
      passages: [HOUSE],
      evidence: ["Are you open on Monday, and what is the Saturday special?"],
      strict: true,
    });
    expect(result.removed).toEqual(["Yes, we're open Monday from 7:00 AM to 7:00 PM [1]."]);
    expect(result.remapped).toBe(1);
    expect(result.text).toBe(
      `The Saturday special is the Pistachio Kouign-amann at 4.90 EUR [1].\n\n— Mila\n\n${GROUNDING_COPY.leftOut}`,
    );
  });

  it("leaves a grounded, correctly cited answer untouched", () => {
    const reply = "Our weekend special is the Pistachio Kouign-amann at 4.90 EUR [1].\n\n— Mila";
    expect(groundReply({ reply, passages: [HOUSE], evidence: [], strict: true })).toEqual({
      text: reply,
      removed: [],
      remapped: 0,
    });
  });

  it("says plainly when nothing in the reply is supported", () => {
    const result = groundReply({
      reply: "We open at 6:30 every day [1].\n\n— Mila",
      passages: [HOUSE],
      evidence: [],
      strict: true,
    });
    expect(result.text).toBe(GROUNDING_COPY.nothing);
  });

  it("drops uncited invented numbers only for agents grounded in knowledge", () => {
    const reply = "A loaf costs 12 EUR. Come by any time.";
    expect(groundReply({ reply, passages: [HOUSE], evidence: [], strict: true }).text).toBe(
      `Come by any time.\n\n${GROUNDING_COPY.leftOut}`,
    );
    expect(groundReply({ reply, passages: [], evidence: [], strict: false }).text).toBe(reply);
  });

  it("accepts numbers the visitor gave, remembered facts and tool results", () => {
    const reply = "Your order of 3 cakes is noted for 14:30.";
    expect(
      groundReply({
        reply,
        passages: [HOUSE],
        evidence: ["I want 3 cakes", "Pickup time saved: 14:30"],
        strict: true,
      }).text,
    ).toBe(reply);
  });

  it("drops citation markers that point to no passage but keeps a sentence without numbers", () => {
    expect(
      groundReply({
        reply: "We bake everything in house [4].",
        passages: [HOUSE],
        evidence: [],
        strict: true,
      }).text,
    ).toBe("We bake everything in house.");
  });

  it("normalises prices, times and phone numbers before comparing", () => {
    expect(numbersIn("4,90 EUR at 07:00 [2], call +33 4")).toEqual(["4.9", "7:0", "33", "4"]);
  });

  it("keeps a cited fact found in text knowledge given in the instructions, without the bogus marker", () => {
    expect(
      groundReply({
        reply: "Refunds are accepted within 30 days of purchase [1].",
        passages: [],
        evidence: ["Refunds are accepted within 30 days."],
        strict: true,
      }).text,
    ).toBe("Refunds are accepted within 30 days of purchase.");
  });
});
