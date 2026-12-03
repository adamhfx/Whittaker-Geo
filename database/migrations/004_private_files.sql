create table public.private_files (
  bucket text not null check (bucket in ('model-templates', 'calculation-exports')),
  object_key text not null check (char_length(object_key) between 1 and 1024),
  body bytea not null,
  content_type text not null check (content_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (bucket, object_key),
  check (octet_length(body) = size_bytes)
);

create function public.reject_private_file_update() returns trigger
language plpgsql as $$
begin
  raise exception 'PRIVATE_FILES_IMMUTABLE' using errcode = '55000';
end;
$$;

create trigger private_files_immutable
before update on public.private_files
for each row execute function public.reject_private_file_update();
