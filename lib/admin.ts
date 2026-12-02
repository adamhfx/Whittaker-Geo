import "server-only";
import { actor, ApiError } from "./server";

type Actor = Awaited<ReturnType<typeof actor>>;
export async function isAdministrator(db: Actor["db"], user: Actor["user"]) {
  if (!user.emailVerified) return false;
  const { rowCount } = await db.query("select 1 from public.app_administrators where user_id = $1", [user.id]);
  return rowCount === 1;
}

export async function adminActor(request: Request) {
  const account = await actor(request);
  if (!(await isAdministrator(account.db, account.user))) throw new ApiError(403, "Administrator access is required.");
  return account;
}
