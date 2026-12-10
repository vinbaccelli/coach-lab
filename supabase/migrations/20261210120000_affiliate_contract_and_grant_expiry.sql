-- Affiliate collaboration contract + an end date for complimentary access (2026-12-10).
-- Idempotent: safe to re-run. RUN THIS BEFORE the code that reads these columns is deployed.
--
-- 1. public.affiliates gets the affiliate's email and the state of their contract.
--    contract_status: 'pending' (sent, not accepted: the link is NOT tracked),
--    'accepted', or 'exempt' (affiliates that existed before contracts: unchanged).
--    Every existing row becomes 'exempt' through the column default.
--    contract_token is the secret in the accept link (/agreement/<token>).
--    RLS stays on with no policies: only the service role reads these.
-- 2. public.access_grants gets expires_at (null = no end date, as before) and
--    my_access_grant() stops returning a grant once it has passed.

alter table public.affiliates add column if not exists email text;
alter table public.affiliates add column if not exists contract_status text not null default 'exempt';
alter table public.affiliates add column if not exists contract_token text;
alter table public.affiliates add column if not exists contract_version text;
alter table public.affiliates add column if not exists contract_sent_at timestamptz;
alter table public.affiliates add column if not exists contract_accepted_at timestamptz;
alter table public.affiliates add column if not exists contract_accepted_name text;
alter table public.affiliates add column if not exists contract_accepted_ip text;
alter table public.affiliates add column if not exists contract_terms jsonb;

do $$ begin
  alter table public.affiliates add constraint affiliates_contract_status_check
    check (contract_status in ('pending', 'accepted', 'exempt'));
exception when duplicate_object then null; end $$;

create unique index if not exists affiliates_contract_token_key on public.affiliates (contract_token) where contract_token is not null;

alter table public.access_grants add column if not exists expires_at timestamptz;

create or replace function public.my_access_grant()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select g.tier
  from public.access_grants g
  where g.email = lower(coalesce(auth.jwt() ->> 'email', ''))
    and g.revoked_at is null
    and (g.expires_at is null or g.expires_at > now())
  limit 1;
$$;

revoke all on function public.my_access_grant() from public;
revoke all on function public.my_access_grant() from anon;
grant execute on function public.my_access_grant() to authenticated;
