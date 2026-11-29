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
      computed: [],
      unverified: [],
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

  it("never removes lines from a JSON reply, and reports numbers it cannot place", () => {
    const reply =
      '{\n  "customer": "Ana",\n  "orders": 3,\n  "total_eur": 57.5,\n  "note": "pickup 9:30"\n}';
    const message = "Ana ordered 20 EUR, 30 EUR and 7.50 EUR of pastries. Pickup 9:30.";
    const result = groundReply({
      reply,
      passages: [HOUSE],
      evidence: [message],
      operands: [message],
      strict: true,
      format: "json",
    });
    expect(result.text).toBe(reply);
    expect(result.removed).toEqual([]);
    expect(JSON.parse(result.text)).toEqual({
      customer: "Ana",
      orders: 3,
      total_eur: 57.5,
      note: "pickup 9:30",
    });
    expect(result.computed).toEqual(["total_eur: 57.5"]);
    expect(result.unverified).toEqual(["orders: 3"]);
  });

  it("parses a fenced JSON reply even when the caller did not ask for JSON", () => {
    const reply = '```json\n{ "price": 12 }\n```';
    const result = groundReply({ reply, passages: [HOUSE], evidence: [], strict: true });
    expect(result.text).toBe(reply);
    expect(result.unverified).toEqual(["price: 12"]);
  });

  it("keeps an answer that is invalid JSON untouched when JSON was asked for", () => {
    const reply = '{ "orders": 3, ';
    expect(
      groundReply({ reply, passages: [HOUSE], evidence: [], strict: true, format: "json" }).text,
    ).toBe(reply);
  });

  it("keeps totals computed from the visitor's numbers and flags them instead of deleting them", () => {
    const message = "I want 2 croissants at 4.90 and 1 cake at 48.70. What is my total?";
    const reply = "Two croissants come to 9.80 EUR. With the cake, your total is 58.50 EUR.";
    const result = groundReply({
      reply,
      passages: [HOUSE],
      evidence: [message],
      operands: [message],
      strict: true,
    });
    expect(result.text).toBe(reply);
    expect(result.removed).toEqual([]);
    expect(result.computed).toHaveLength(2);
  });

  it("accepts a total of quantity and price pairs given in one message", () => {
    const message = "Order: 2 x 4.90, 1 x 48.70";
    const result = groundReply({
      reply: "That comes to 58.50 EUR.",
      passages: [HOUSE],
      evidence: [message],
      operands: [message],
      strict: true,
    });
    expect(result.removed).toEqual([]);
  });

  it("still removes a price that no input supports or derives", () => {
    const message = "How much is a loaf?";
    const result = groundReply({
      reply: "A loaf costs 12 EUR.",
      passages: [HOUSE],
      evidence: [message],
      operands: [message],
      strict: true,
    });
    expect(result.removed).toEqual(["A loaf costs 12 EUR."]);
  });
});
