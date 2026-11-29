import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { verifyInboundSignature } from "./signature";

const BODY = '{"type":"invoice.paid","id":"evt_1"}';
const NOW = 1_764_400_000;

function hex(key: string, content: string): string {
  return createHmac("sha256", key).update(content).digest("hex");
}

describe("verifyInboundSignature", () => {
  it("accepts a GitHub X-Hub-Signature-256 and refuses a changed body", () => {
    const secret = "github-shared-secret";
    const headers = new Headers({ "x-hub-signature-256": `sha256=${hex(secret, BODY)}` });
    const check = (body: string) =>
      verifyInboundSignature({ scheme: "github", secret, body, headers, nowSeconds: NOW });
    expect(check(BODY)).toEqual({ ok: true });
    expect(check(`${BODY} `)).toEqual({ ok: false, reason: "The signature does not match." });
    expect(
      verifyInboundSignature({
        scheme: "github",
        secret,
        body: BODY,
        headers: new Headers(),
        nowSeconds: NOW,
      }).ok,
    ).toBe(false);
  });

  it("accepts a Stripe-Signature within five minutes and refuses a replay", () => {
    const secret = "whsec_stripe_test_secret";
    const signed = (timestamp: number) =>
      new Headers({
        "stripe-signature": `t=${String(timestamp)},v1=${"0".repeat(64)},v1=${hex(secret, `${String(timestamp)}.${BODY}`)}`,
      });
    expect(
      verifyInboundSignature({
        scheme: "stripe",
        secret,
        body: BODY,
        headers: signed(NOW - 60),
        nowSeconds: NOW,
      }),
    ).toEqual({ ok: true });
    expect(
      verifyInboundSignature({
        scheme: "stripe",
        secret,
        body: BODY,
        headers: signed(NOW - 3_600),
        nowSeconds: NOW,
      }),
    ).toEqual({ ok: false, reason: "The delivery was signed more than 5 minutes from now." });
  });

  it("accepts Standard Webhooks signatures with a whsec_ secret", () => {
    const raw = Buffer.from("standard-webhooks-key-32-bytes!!");
    const secret = `whsec_${raw.toString("base64")}`;
    const id = "msg_2Kq";
    const signature = createHmac("sha256", raw)
      .update(`${id}.${String(NOW)}.${BODY}`)
      .digest("base64");
    const headers = new Headers({
      "webhook-id": id,
      "webhook-timestamp": String(NOW),
      "webhook-signature": `v1,AAAA v1,${signature}`,
    });
    expect(
      verifyInboundSignature({ scheme: "standard", secret, body: BODY, headers, nowSeconds: NOW }),
    ).toEqual({ ok: true });
    expect(
      verifyInboundSignature({
        scheme: "standard",
        secret: "whsec_d3Jvbmc=",
        body: BODY,
        headers,
        nowSeconds: NOW,
      }).ok,
    ).toBe(false);
  });

  it("refuses every request when a scheme is set but no secret is saved", () => {
    expect(
      verifyInboundSignature({
        scheme: "github",
        secret: null,
        body: BODY,
        headers: new Headers(),
        nowSeconds: NOW,
      }),
    ).toEqual({
      ok: false,
      reason: "This workflow checks signatures but has no signing secret saved.",
    });
  });
});
