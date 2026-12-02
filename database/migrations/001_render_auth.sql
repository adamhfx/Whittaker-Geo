begin;

create schema if not exists auth;

-- The source Supabase UUID is the durable application identity after cutover.
-- Nullable and non-unique email columns intentionally preserve legacy rows;
-- the auth layer rejects ambiguous email matches instead of merging accounts.
create table auth.app_users (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_normalized text,
  email_verified_at timestamptz,
  name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  last_sign_in_at timestamptz,
  phone text,
  phone_verified_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz,
  is_anonymous boolean not null default false,
  is_sso_user boolean not null default false,
  raw_user_meta_data jsonb,
  raw_app_meta_data jsonb
);
create index app_users_email_normalized on auth.app_users(email_normalized);

-- Preserve the original Supabase identity row UUID, provider subject, verified
-- email signal, and unmodified provider payload. Tokens/secrets are not copied.
create table auth.auth_identities (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  subject text not null,
  user_id uuid not null references auth.app_users(id),
  email text,
  email_verified boolean not null default false,
  identity_data jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique(provider, subject)
);
create index auth_identities_user on auth.auth_identities(user_id);
create index auth_identities_email on auth.auth_identities(lower(email)) where email is not null;

-- Short-lived challenges for the managed email/Google-link flow. These rows
-- are target-only and are never imported from Supabase.
create table auth.auth_email_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  email text not null,
  email_normalized text not null,
  return_to text not null,
  purpose text not null default 'login',
  provider_subject text,
  provider_name text,
  provider_avatar_url text,
  request_ip text,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index auth_email_tokens_recent on auth.auth_email_tokens(email_normalized, created_at desc);

-- Managed opaque-cookie sessions are target-only. Supabase bearer and refresh
-- sessions are invalidated at cutover and are never copied.
create table auth.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references auth.app_users(id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index auth_sessions_user on auth.auth_sessions(user_id);

commit;
