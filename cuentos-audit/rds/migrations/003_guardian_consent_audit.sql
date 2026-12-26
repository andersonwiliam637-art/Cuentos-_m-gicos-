-- Append-only evidence of adult/guardian acceptance.
-- Apply after 000_roles.sql, 001_application_schema.sql and 002_payment_intents_and_entitlements.sql.
begin;

create table if not exists public.guardian_consent_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  consent_scope text not null check (consent_scope in ('account_registration','child_profile')),
  terms_version text not null,
  privacy_version text not null,
  terms_sha256 char(64) not null,
  privacy_sha256 char(64) not null,
  adult_over_18 boolean not null check (adult_over_18),
  parent_or_legal_guardian boolean not null check (parent_or_legal_guardian),
  third_party_processing_acknowledged boolean not null check (third_party_processing_acknowledged),
  source text not null check (source in ('registration','dashboard')),
  user_agent text,
  accepted_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists guardian_consent_user_accepted_idx
  on public.guardian_consent_events(user_id, consent_scope, accepted_at desc);

alter table public.guardian_consent_events enable row level security;
revoke all on public.guardian_consent_events from public, anon, authenticated, service_role;
grant select, insert on public.guardian_consent_events to service_role;
-- Application identities have no UPDATE or DELETE grants. ON DELETE SET NULL
-- permits account-erasure workflows to remove the account while retaining the
-- minimum consent evidence without retaining the account's direct identifier.

commit;
