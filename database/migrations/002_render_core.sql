begin;

create table public.calculators (
  id text primary key,
  name text not null,
  description text not null,
  current_version text,
  created_at timestamptz not null default now()
);

create table public.calculator_versions (
  calculator_id text not null references public.calculators(id),
  version text not null,
  manifest jsonb not null,
  template_path text not null,
  template_sha256 text not null,
  approved boolean not null default false,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(calculator_id, version),
  check(not approved or approved_at is not null)
);

create table public.subscriptions (
  user_id uuid primary key references auth.app_users(id),
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  status text not null default 'none',
  paid_until timestamptz,
  cancel_at_period_end boolean not null default false,
  interval text,
  updated_at timestamptz not null default now(),
  event_created bigint not null default 0
);

create table public.calculations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.app_users(id),
  calculator_id text not null,
  calculator_version text not null,
  name text not null check(length(name) between 1 and 120),
  inputs jsonb not null,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(id, user_id),
  foreign key(calculator_id, calculator_version)
    references public.calculator_versions(calculator_id, version)
);

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  calculation_id uuid not null,
  user_id uuid not null references auth.app_users(id),
  calculator_id text not null,
  calculator_version text not null,
  inputs jsonb not null,
  calculation_revision integer not null,
  idempotency_key uuid not null,
  status text not null default 'queued'
    check(status in ('queued','running','succeeded','failed')),
  result jsonb,
  export_path text,
  error_code text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique(user_id, idempotency_key),
  foreign key(calculation_id, user_id)
    references public.calculations(id, user_id),
  foreign key(calculator_id, calculator_version)
    references public.calculator_versions(calculator_id, version)
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null unique references public.runs(id),
  state text not null default 'queued' check(state in ('queued','running','done','failed')),
  attempts integer not null default 0,
  worker_id text,
  lease_token uuid,
  lease_until timestamptz,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.billing_events (
  id text primary key,
  event_created bigint not null,
  processed_at timestamptz not null default now()
);

create table public.checkout_requests (
  user_id uuid primary key references auth.app_users(id),
  request_key uuid not null default gen_random_uuid(),
  interval text not null check(interval in ('month','year')),
  url text,
  expires_at timestamptz,
  lease_until timestamptz,
  created_at timestamptz not null default now()
);

create table public.app_administrators (
  user_id uuid primary key references auth.app_users(id),
  created_at timestamptz not null default now()
);

create table public.model_uploads (
  id uuid primary key default gen_random_uuid(),
  calculator_id text not null references public.calculators(id),
  version text not null,
  base_version text not null,
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  file_name text not null,
  notes text not null default '' check (length(notes) <= 1000),
  status text not null default 'review_required'
    check (status in ('review_required','approved','rejected')),
  validation jsonb not null,
  uploaded_by uuid not null references auth.app_users(id),
  created_at timestamptz not null default now(),
  unique(calculator_id, version),
  unique(calculator_id, sha256, base_version),
  foreign key(calculator_id, base_version)
    references public.calculator_versions(calculator_id, version)
);

create index calculations_owner on public.calculations(user_id, updated_at desc);
create index runs_owner_calculation on public.runs(user_id, calculation_id, created_at desc);
create index jobs_pending on public.jobs(state, available_at);

comment on table auth.app_users is
  'Managed auth users keyed by the exact source Supabase UUID; email may be duplicated for safe legacy preservation.';
comment on table auth.auth_identities is
  'Managed provider identities. The source provider subject and identity payload are preserved.';
comment on table public.billing_events is
  'Stripe event idempotency ledger; migrate every row to prevent webhook replay.';
comment on table public.checkout_requests is
  'Stripe checkout idempotency leases; migrate every row including expired leases.';
comment on table public.runs is
  'Immutable submitted inputs and run ownership. Composite FK prevents cross-user run ownership.';

commit;
