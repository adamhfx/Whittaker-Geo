begin;

create table public.calculation_retention (
  user_id uuid primary key references auth.app_users(id) on delete cascade,
  enabled boolean not null default false,
  amount integer not null default 30,
  unit text not null default 'days' check (unit in ('days', 'months', 'years')),
  updated_at timestamptz not null default now(),
  constraint calculation_retention_amount_check check (
    (unit = 'days' and amount between 1 and 36500) or
    (unit = 'months' and amount between 1 and 1200) or
    (unit = 'years' and amount between 1 and 100)
  )
);

comment on table public.calculation_retention is
  'Per-account opt-in expiry for saved calculations. No row means keep calculations until the account owner deletes them.';

-- Serialize account saves, run submissions, and removal with the account lock
-- already used by submit_run. This prevents a concurrent save from escaping a
-- bulk deletion or having its history partially removed during expiry cleanup.
create or replace function public.save_calculation(
  p_user uuid, p_id uuid, p_calculator text, p_version text,
  p_name text, p_inputs jsonb, p_revision integer default null
)
returns public.calculations
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare rec public.calculations;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  if not public.has_paid_access(p_user) then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
  if p_revision is null then
    insert into public.calculations(id,user_id,calculator_id,calculator_version,name,inputs)
    values(p_id,p_user,p_calculator,p_version,p_name,p_inputs) returning * into rec;
  else
    update public.calculations
    set name=p_name,inputs=p_inputs,revision=revision+1,updated_at=now()
    where id=p_id and user_id=p_user and revision=p_revision
      and calculator_id=p_calculator and calculator_version=p_version
    returning * into rec;
    if not found then raise exception 'REVISION_CONFLICT'; end if;
  end if;
  return rec;
end;
$$;

-- Runs are immutable on update and have no cascading delete. Remove only the
-- selected account's jobs, runs, and directly referenced exports with a safe
-- user/run prefix. Unreferenced private files are left alone.
create function public.delete_calculations_for_account(
  p_user uuid,
  p_cutoff timestamptz default null
)
returns table(calculation_count integer, run_count integer, export_count integer)
language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  v_calculations integer := 0;
  v_runs integer := 0;
  v_exports integer := 0;
  v_calculation_ids uuid[];
begin
  if p_user is null then raise exception 'ACCOUNT_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));

  -- Keep the worker publisher's job-first lock order. Its fenced transaction
  -- either finishes first, or sees the deleted lease and cannot publish.
  perform j.id
    from public.jobs j
    join public.runs r on r.id = j.run_id
    join public.calculations c on c.id = r.calculation_id and c.user_id = r.user_id
   where c.user_id = p_user
     and (p_cutoff is null or c.updated_at <= p_cutoff)
   order by j.id
   for update of j;

  -- Lock and capture the target set once. All later deletes use these ids so a
  -- calculation cannot retain its row after losing only some of its history.
  perform c.id
    from public.calculations c
   where c.user_id = p_user
     and (p_cutoff is null or c.updated_at <= p_cutoff)
   order by c.id
   for update of c;

  select coalesce(array_agg(c.id order by c.id), array[]::uuid[])
    into v_calculation_ids
    from public.calculations c
   where c.user_id = p_user
     and (p_cutoff is null or c.updated_at <= p_cutoff);

  delete from public.private_files f
   using public.runs r, public.calculations c
   where f.bucket = 'calculation-exports'
     and f.object_key = r.export_path
     and r.calculation_id = c.id
     and r.user_id = c.user_id
     and c.id = any(v_calculation_ids)
     and r.export_path ~ (
       '^' || p_user::text || '/' || r.id::text ||
       '/[A-Za-z0-9][A-Za-z0-9._-]{0,199}[.]xlsx$'
     );
  get diagnostics v_exports = row_count;

  delete from public.jobs j
   using public.runs r, public.calculations c
   where j.run_id = r.id
     and r.calculation_id = c.id
     and r.user_id = c.user_id
     and c.id = any(v_calculation_ids);

  delete from public.runs r
   using public.calculations c
   where r.calculation_id = c.id
     and r.user_id = c.user_id
     and c.id = any(v_calculation_ids);
  get diagnostics v_runs = row_count;

  delete from public.calculations c
   where c.id = any(v_calculation_ids)
     and c.user_id = p_user;
  get diagnostics v_calculations = row_count;

  return query select v_calculations, v_runs, v_exports;
end;
$$;

create function public.delete_saved_calculations(p_user uuid)
returns table(calculation_count integer, run_count integer, export_count integer)
language sql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
  select * from public.delete_calculations_for_account(p_user, null)
$$;

create function public.cleanup_expired_calculations(p_user uuid default null)
returns table(calculation_count integer, run_count integer, export_count integer)
language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  policy record;
  cutoff timestamptz;
  removed record;
  v_calculations integer := 0;
  v_runs integer := 0;
  v_exports integer := 0;
begin
  for policy in
    select r.user_id, r.amount, r.unit
      from public.calculation_retention r
     where r.enabled and (p_user is null or r.user_id = p_user)
     order by r.user_id
     for update
  loop
    cutoff := now() - make_interval(
      years => case when policy.unit = 'years' then policy.amount else 0 end,
      months => case when policy.unit = 'months' then policy.amount else 0 end,
      days => case when policy.unit = 'days' then policy.amount else 0 end
    );
    select * into removed
      from public.delete_calculations_for_account(policy.user_id, cutoff);
    v_calculations := v_calculations + coalesce(removed.calculation_count, 0);
    v_runs := v_runs + coalesce(removed.run_count, 0);
    v_exports := v_exports + coalesce(removed.export_count, 0);
  end loop;

  return query select v_calculations, v_runs, v_exports;
end;
$$;

revoke all on function public.save_calculation(uuid, uuid, text, text, text, jsonb, integer) from public;
revoke all on function public.delete_calculations_for_account(uuid, timestamptz) from public;
revoke all on function public.delete_saved_calculations(uuid) from public;
revoke all on function public.cleanup_expired_calculations(uuid) from public;
grant execute on function public.save_calculation(uuid, uuid, text, text, text, jsonb, integer) to current_user;
grant execute on function public.delete_calculations_for_account(uuid, timestamptz) to current_user;
grant execute on function public.delete_saved_calculations(uuid) to current_user;
grant execute on function public.cleanup_expired_calculations(uuid) to current_user;

commit;
