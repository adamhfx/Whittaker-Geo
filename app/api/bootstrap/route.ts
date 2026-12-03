import { actor, failure, ok } from "../_route";
import { DISPLAY_PRICES, billingEnabled } from "@/lib/billing";
import type { SubscriptionSummary } from "@/lib/billing-helpers";
import { isAdministrator } from "@/lib/admin";
import { savedRunsEnabled } from "@/lib/saved-runs";
export async function GET(request: Request) {
  try {
    const { user, db } = await actor(request);
    const [{ rows: subscriptions }, { rows: calculators }, { rows: calculations }, { rows: access }, isAdmin] =
      await Promise.all([
        db.query<Omit<SubscriptionSummary, "paid_until"> & { paid_until: Date | null }>(
          `select status, paid_until, interval, cancel_at_period_end,
                  stripe_subscription_id is not null as has_billing_subscription
           from public.subscriptions where user_id = $1`,
          [user.id],
        ),
        db.query("select id, name, description, current_version from public.calculators order by name"),
        db.query("select * from public.calculations where user_id = $1 order by updated_at desc", [user.id]),
        db.query<{ allowed: boolean }>("select public.has_paid_access($1) as allowed", [user.id]),
        isAdministrator(db, user),
      ]);
    const sub = subscriptions[0];
    const subscription = sub ? { ...sub, paid_until: sub.paid_until?.toISOString() ?? null } : null;
    return ok({
      user: {
        id: user.id,
        email: user.email,
        isAdmin,
        name: user.name,
        avatarUrl: user.avatarUrl?.startsWith("https://") ? user.avatarUrl : null,
      },
      subscription,
      canWrite: access[0].allowed,
      calculators,
      calculations,
      billingEnabled: billingEnabled(),
      savedRunsEnabled: savedRunsEnabled(),
      prices: DISPLAY_PRICES,
    });
  } catch (e) {
    return failure(e);
  }
}
