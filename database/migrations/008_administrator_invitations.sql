begin;

create table public.app_administrator_invitations (
  email_normalized text primary key
    check (email_normalized <> '' and email_normalized = lower(btrim(email_normalized)))
);

revoke all on table public.app_administrator_invitations from public;

create function auth.claim_administrator_invitation()
returns trigger
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
begin
  if new.email is null or new.email_verified_at is null or new.deleted_at is not null
     or new.is_anonymous or new.is_sso_user
     or (new.banned_until is not null and new.banned_until>now()) then
    return new;
  end if;

  with invitation as (
    delete from public.app_administrator_invitations
    where email_normalized=new.email_normalized
      and not exists (
        select 1 from auth.app_users
        where email_normalized=new.email_normalized and id<>new.id
      )
    returning email_normalized
  )
  insert into public.app_administrators(user_id)
  select new.id from invitation
  on conflict(user_id) do nothing;

  return new;
end;
$$;

revoke execute on function auth.claim_administrator_invitation() from public;

create trigger claim_administrator_invitation
after insert or update of email_normalized,email_verified_at on auth.app_users
for each row execute function auth.claim_administrator_invitation();

commit;
