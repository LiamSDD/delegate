import { createCheckout } from "../../../lib/stripe";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  const result = await createCheckout({ origin, name: "Pro plan", amountCents: 1500 });
  return Response.json(result, { status: result.status === "unavailable" ? 503 : 200 });
}
