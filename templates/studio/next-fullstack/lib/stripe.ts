import Stripe from "stripe";

import { isPreview, stripeEnv } from "./env";

export type CheckoutResult =
  | { status: "stub-success"; url: string }
  | { status: "redirect"; url: string }
  | { status: "unavailable"; message: string };

export async function createCheckout(input: {
  origin: string;
  name: string;
  amountCents: number;
}): Promise<CheckoutResult> {
  const env = stripeEnv();
  if (isPreview(env.secretKey))
    return { status: "stub-success", url: `${input.origin}/?checkout=stub-success` };
  if (env.secretKey === null)
    return {
      status: "unavailable",
      message: "Payments are not set up: add STRIPE_SECRET_KEY to turn on checkout.",
    };
  const stripe = new Stripe(env.secretKey);
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: input.amountCents,
          product_data: { name: input.name },
        },
      },
    ],
    success_url: `${input.origin}/?checkout=success`,
    cancel_url: `${input.origin}/?checkout=cancelled`,
  });
  if (session.url === null) throw new Error("Stripe returned no checkout address");
  return { status: "redirect", url: session.url };
}
