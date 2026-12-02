begin;

create function public.has_paid_access(p_user uuid)
returns boolean
language sql stable security definer
set search_path=pg_catalog,public,auth
as $$
  select exists(
    select 1 from public.subscriptions
    where user_id=p_user and status in ('active','past_due') and paid_until>now()
  );
$$;

create function public.save_calculation(
  p_user uuid, p_id uuid, p_calculator text, p_version text,
  p_name text, p_inputs jsonb, p_revision integer default null
)
returns public.calculations
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare rec public.calculations;
begin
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

create function public.submit_run(p_user uuid,p_calculation uuid,p_revision integer,p_key uuid)
returns public.runs
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare c public.calculations; r public.runs; approved_model boolean;
begin
  if not public.has_paid_access(p_user) then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  select * into r from public.runs where user_id=p_user and idempotency_key=p_key;
  if found then
    if r.calculation_id<>p_calculation or r.calculation_revision<>p_revision then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return r;
  end if;
  select * into c from public.calculations where id=p_calculation and user_id=p_user for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if c.revision<>p_revision then raise exception 'REVISION_CONFLICT'; end if;
  select approved into approved_model from public.calculator_versions
    where calculator_id=c.calculator_id and version=c.calculator_version;
  if not coalesce(approved_model,false) then raise exception 'MODEL_REVIEW_REQUIRED'; end if;
  if exists(select 1 from public.runs where user_id=p_user and status in ('queued','running')) then
    raise exception 'RUN_IN_PROGRESS';
  end if;
  insert into public.runs(calculation_id,user_id,calculator_id,calculator_version,inputs,calculation_revision,idempotency_key)
  values(c.id,p_user,c.calculator_id,c.calculator_version,c.inputs,c.revision,p_key) returning * into r;
  insert into public.jobs(run_id) values(r.id);
  return r;
end;
$$;

create function public.apply_billing_event(
  p_event text,p_created bigint,p_user uuid,p_customer text,p_subscription text,
  p_status text,p_paid_until timestamptz,p_cancel boolean,p_interval text
)
returns void
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('billing:'||p_user::text,0));
  if exists(select 1 from public.billing_events where id=p_event) then return; end if;
  insert into public.subscriptions(user_id,stripe_customer_id,stripe_subscription_id,status,paid_until,cancel_at_period_end,interval,event_created)
  values(p_user,p_customer,p_subscription,p_status,p_paid_until,p_cancel,p_interval,p_created)
  on conflict(user_id) do update set
    stripe_subscription_id=case when public.subscriptions.event_created<=excluded.event_created then excluded.stripe_subscription_id else public.subscriptions.stripe_subscription_id end,
    status=case when public.subscriptions.event_created<=excluded.event_created then excluded.status else public.subscriptions.status end,
    paid_until=case when public.subscriptions.stripe_subscription_id is null or public.subscriptions.stripe_subscription_id=excluded.stripe_subscription_id then greatest(public.subscriptions.paid_until,excluded.paid_until) when public.subscriptions.event_created<=excluded.event_created then excluded.paid_until else public.subscriptions.paid_until end,
    cancel_at_period_end=case when public.subscriptions.event_created<=excluded.event_created then excluded.cancel_at_period_end else public.subscriptions.cancel_at_period_end end,
    interval=case when public.subscriptions.event_created<=excluded.event_created then excluded.interval else public.subscriptions.interval end,
    event_created=greatest(public.subscriptions.event_created,excluded.event_created),updated_at=now()
  where public.subscriptions.stripe_customer_id=excluded.stripe_customer_id;
  insert into public.billing_events(id,event_created) values(p_event,p_created) on conflict do nothing;
end;
$$;

create function public.begin_checkout(p_user uuid,p_interval text)
returns jsonb
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare r public.checkout_requests;
begin
  if p_interval not in ('month','year') then raise exception 'INVALID_INTERVAL'; end if;
  perform pg_advisory_xact_lock(hashtextextended('checkout:'||p_user::text,0));
  select * into r from public.checkout_requests where user_id=p_user for update;
  if found and r.url is not null and r.expires_at>now() then
    return jsonb_build_object('key',r.request_key,'url',r.url,'interval',r.interval);
  end if;
  if found and r.lease_until>now() then
    return jsonb_build_object('key',r.request_key,'busy',true);
  end if;
  -- Keep the same Stripe idempotency key for uncertain checkout attempts.
  if found and r.url is null and r.created_at>now()-interval '23 hours' then
    update public.checkout_requests set lease_until=now()+interval '120 seconds'
      where user_id=p_user returning * into r;
  else
    insert into public.checkout_requests(user_id,interval,lease_until)
      values(p_user,p_interval,now()+interval '120 seconds')
    on conflict(user_id) do update set request_key=gen_random_uuid(),interval=excluded.interval,
      url=null,expires_at=null,lease_until=excluded.lease_until,created_at=now()
    returning * into r;
  end if;
  return jsonb_build_object('key',r.request_key,'interval',r.interval);
end;
$$;

create function public.finish_checkout(p_user uuid,p_key uuid,p_url text,p_expires timestamptz)
returns void
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
begin
  update public.checkout_requests
    set url=p_url,expires_at=p_expires,lease_until=null
    where user_id=p_user and request_key=p_key;
  if not found then raise exception 'CHECKOUT_LEASE_LOST'; end if;
end;
$$;

create function public.guard_version() returns trigger language plpgsql as $$
begin
  if new.manifest is distinct from old.manifest
    or new.template_path<>old.template_path
    or new.template_sha256<>old.template_sha256
    or new.version<>old.version
    or new.calculator_id<>old.calculator_id then
    raise exception 'IMMUTABLE_MODEL_VERSION';
  end if;
  return new;
end;
$$;
create trigger immutable_model before update on public.calculator_versions
  for each row execute function public.guard_version();

create function public.guard_run() returns trigger language plpgsql as $$
begin
  if new.inputs is distinct from old.inputs or new.user_id<>old.user_id
    or new.calculator_id<>old.calculator_id or new.calculator_version<>old.calculator_version
    or new.calculation_id<>old.calculation_id or new.calculation_revision<>old.calculation_revision then
    raise exception 'IMMUTABLE_RUN_INPUTS';
  end if;
  if old.status='succeeded' then raise exception 'IMMUTABLE_COMPLETED_RUN'; end if;
  return new;
end;
$$;
create trigger immutable_run before update on public.runs
  for each row execute function public.guard_run();

revoke execute on function public.has_paid_access(uuid) from public;
revoke execute on function public.save_calculation(uuid,uuid,text,text,text,jsonb,integer) from public;
revoke execute on function public.submit_run(uuid,uuid,integer,uuid) from public;
revoke execute on function public.apply_billing_event(text,bigint,uuid,text,text,text,timestamptz,boolean,text) from public;
revoke execute on function public.begin_checkout(uuid,text) from public;
revoke execute on function public.finish_checkout(uuid,uuid,text,timestamptz) from public;
grant execute on function public.has_paid_access(uuid) to current_user;
grant execute on function public.save_calculation(uuid,uuid,text,text,text,jsonb,integer) to current_user;
grant execute on function public.submit_run(uuid,uuid,integer,uuid) to current_user;
grant execute on function public.apply_billing_event(text,bigint,uuid,text,text,text,timestamptz,boolean,text) to current_user;
grant execute on function public.begin_checkout(uuid,text) to current_user;
grant execute on function public.finish_checkout(uuid,uuid,text,timestamptz) to current_user;

commit;
