import { actor, body, ApiError, failure, ok } from "../../_route";
import {
  billingEnabled,
  priceId,
  stripeClient,
  validatePrice,
  type BillingInterval,
} from "@/lib/billing";
export async function POST(request: Request) {
  try {
    const { user, db } = await actor(request);
    if (!billingEnabled()) throw new ApiError(503, "Billing is not available.");
    const input = await body(request);
    if (input?.interval !== "month" && input?.interval !== "year")
      throw new ApiError(400, "Invalid billing interval.");
    const interval = input.interval as BillingInterval;
    await validatePrice(interval);
    const subscriptionQuery = "select stripe_customer_id from public.subscriptions where user_id = $1";
    const { rows: [sub] } = await db.query<{ stripe_customer_id: string | null }>(subscriptionQuery, [user.id]);
    let customer = sub?.stripe_customer_id;
    if (!customer) {
      const created = await stripeClient().customers.create(
        { email: user.email ?? undefined },
        { idempotencyKey: `customer-${user.id}` },
      );
      const { rows: [attached] } = await db.query<{ stripe_customer_id: string }>(
        `insert into public.subscriptions (user_id, stripe_customer_id, status)
         values ($1, $2, 'none') on conflict (user_id) do update
         set stripe_customer_id = excluded.stripe_customer_id
         where subscriptions.stripe_customer_id is null returning stripe_customer_id`,
        [user.id, created.id],
      );
      const { rows: existing } = attached ? { rows: [] } :
        await db.query<{ stripe_customer_id: string }>(subscriptionQuery, [user.id]);
      customer = attached?.stripe_customer_id ?? existing[0]?.stripe_customer_id;
      if (!customer) throw new ApiError(503, "Billing is not available.");
    }
    const live = await stripeClient().subscriptions.list({
      customer,
      status: "all",
      limit: 100,
    });
    if (
      live.data.some((s) =>
        [
          "active",
          "trialing",
          "past_due",
          "incomplete",
          "unpaid",
          "paused",
        ].includes(s.status),
      )
    )
      throw new ApiError(409, "You already have an active subscription.");
    const { rows: [{ lease }] } = await db.query<{
      lease: { interval?: BillingInterval; url?: string; busy?: boolean; key?: string } | null;
    }>("select public.begin_checkout($1, $2) as lease", [user.id, interval]);
    if (lease?.interval && lease.interval !== interval)
      throw new ApiError(
        409,
        "A checkout for the other billing interval is already open. Return to that plan to continue.",
      );
    if (lease?.url) return ok({ url: lease.url });
    if (lease?.busy)
      throw new ApiError(
        409,
        "Checkout is already being created. Try again shortly.",
      );
    if (typeof lease?.key !== "string")
      throw new ApiError(503, "Checkout is unavailable.");
    const sessionInterval =
      lease.interval === "month" || lease.interval === "year"
        ? lease.interval
        : interval;
    await validatePrice(sessionInterval);
    const session = await stripeClient().checkout.sessions.create(
      {
        mode: "subscription",
        customer,
        line_items: [{ price: priceId(sessionInterval), quantity: 1 }],
        success_url: `${process.env.APP_URL}/subscription?billing=success`,
        cancel_url: `${process.env.APP_URL}/subscription?billing=cancelled`,
        client_reference_id: user.id,
      },
      { idempotencyKey: `checkout-${user.id}-${lease.key}` },
    );
    if (!session.url) throw new ApiError(502, "Checkout is unavailable.");
    await db.query("select public.finish_checkout($1, $2, $3, $4)", [
      user.id,
      lease.key,
      session.url,
      new Date(
        (session.expires_at ?? Math.floor(Date.now() / 1000) + 1800) * 1000,
      ).toISOString(),
    ]);
    return ok({ url: session.url });
  } catch (e) {
    return failure(e);
  }
}
