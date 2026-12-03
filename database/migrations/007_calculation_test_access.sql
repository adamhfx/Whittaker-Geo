begin;

create table public.calculation_test_access (
  email_normalized text primary key
    check (email_normalized <> '' and email_normalized = lower(btrim(email_normalized)))
);

revoke all on table public.calculation_test_access from public;

create or replace function public.has_paid_access(p_user uuid)
returns boolean
language sql stable security definer
set search_path=pg_catalog,public,auth
as $$
  select exists(
    select 1 from public.subscriptions
    where user_id=p_user and status in ('active','past_due') and paid_until>now()
  ) or exists(
    select 1 from auth.app_users as account
    join public.calculation_test_access as access using (email_normalized)
    where account.id=p_user
      and account.email_verified_at is not null and account.deleted_at is null
      and not account.is_anonymous and not account.is_sso_user
      and (account.banned_until is null or account.banned_until<=now())
  );
$$;

commit;
