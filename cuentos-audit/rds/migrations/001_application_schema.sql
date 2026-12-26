-- AWS-native application schema. Apply after 000_roles.sql to a new RDS database.
-- Original Supabase migrations are adapted for Cognito subject UUIDs, PostgreSQL RLS and S3.
begin;


-- Source migration: 001_initial_schema.sql
create extension if not exists pgcrypto;

create type public.plan_type as enum ('free','family','premium');

create table public.profiles (
  id uuid primary key,
  email text,
  full_name text,
  avatar_url text,
  plan_type public.plan_type not null default 'free',
  stripe_customer_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  protagonist_name text not null,
  age_range text,
  moral_lesson text,
  story_content text not null,
  is_premium boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index stories_user_id_created_at_idx on public.stories(user_id, created_at desc);

create table public.illustrations (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  image_url text,
  prompt text,
  position integer not null check (position >= 0),
  created_at timestamptz not null default now(),
  unique(story_id, position)
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  stripe_subscription_id text unique,
  status text not null check (status in ('trialing','active','past_due','canceled','unpaid','incomplete','incomplete_expired')),
  price_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subscriptions_user_id_idx on public.subscriptions(user_id);

create table public.story_usage (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  period_start date not null default current_date,
  stories_created integer not null default 0 check (stories_created >= 0),
  updated_at timestamptz not null default now()
);

create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;
create trigger profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger stories_updated_at before update on public.stories for each row execute function public.set_updated_at();
create trigger subscriptions_updated_at before update on public.subscriptions for each row execute function public.set_updated_at();
create trigger story_usage_updated_at before update on public.story_usage for each row execute function public.set_updated_at();

create or replace function public.consume_story_quota(p_user_id uuid)
returns table(allowed boolean, used integer, limit_count integer)
language plpgsql security invoker set search_path = public as $$
declare v_plan public.plan_type; v_count integer; v_limit integer;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not_authorized'; end if;
  select plan_type into v_plan from public.profiles where id=p_user_id;
  if v_plan = 'free' then v_limit := 2; else v_limit := 1000000; end if;
  insert into public.story_usage(user_id,period_start,stories_created) values(p_user_id,current_date,0) on conflict(user_id) do nothing;
  update public.story_usage set period_start = current_date, stories_created = 0 where user_id=p_user_id and period_start < current_date - 30;
  update public.story_usage set stories_created=stories_created+1 where user_id=p_user_id and stories_created < v_limit returning stories_created into v_count;
  if v_count is null then select stories_created into v_count from public.story_usage where user_id=p_user_id; return query select false,v_count,v_limit; else return query select true,v_count,v_limit; end if;
end; $$;

grant execute on function public.consume_story_quota(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.stories enable row level security;
alter table public.illustrations enable row level security;
alter table public.subscriptions enable row level security;
alter table public.story_usage enable row level security;

create policy "profiles_select_own" on public.profiles for select to authenticated using (auth.uid() = id);
create policy "profiles_update_safe" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);
create policy "stories_select_own" on public.stories for select to authenticated using (auth.uid() = user_id);
create policy "stories_insert_own" on public.stories for insert to authenticated with check (auth.uid() = user_id);
create policy "stories_update_own" on public.stories for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "stories_delete_own" on public.stories for delete to authenticated using (auth.uid() = user_id);
create policy "illustrations_select_story_owner" on public.illustrations for select to authenticated using (exists(select 1 from public.stories s where s.id=story_id and s.user_id=auth.uid()));
create policy "subscriptions_select_own" on public.subscriptions for select to authenticated using (auth.uid() = user_id);
create policy "usage_select_own" on public.story_usage for select to authenticated using (auth.uid() = user_id);


-- Source migration: 002_hardening_and_phase5.sql
-- Fase 4.5: hardening + Fase 5: ilustraciones y personajes

create extension if not exists pgcrypto;

-- Profiles: prevent clients from changing billing/security fields.
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    if new.plan_type is distinct from old.plan_type
       or new.stripe_customer_id is distinct from old.stripe_customer_id
       or new.id is distinct from old.id
       or new.email is distinct from old.email then
      raise exception 'protected_profile_fields';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_fields on public.profiles;
create trigger protect_profile_fields
before update on public.profiles
for each row execute function public.protect_profile_fields();

drop policy if exists profiles_update_safe on public.profiles;
create policy profiles_update_public_fields on public.profiles
for update to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

-- Generation jobs make quota reservation explicit and recoverable after crashes.
create table if not exists public.story_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('reserved','completed','failed')),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  story_id uuid references public.stories(id) on delete set null,
  error_code text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists story_generation_jobs_user_status_idx
  on public.story_generation_jobs(user_id, status, created_at desc);

alter table public.story_generation_jobs enable row level security;
create policy story_generation_jobs_select_own on public.story_generation_jobs
for select to authenticated using (auth.uid() = user_id);

create or replace function public.reserve_story_generation(p_user_id uuid)
returns table(job_id uuid, allowed boolean, used integer, limit_count integer)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_plan public.plan_type;
  v_limit integer;
  v_used integer;
  v_active integer;
  v_job uuid;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not_authorized'; end if;

  select plan_type into v_plan from public.profiles where id = p_user_id for update;
  if v_plan is null then raise exception 'profile_not_found'; end if;

  -- Free users: two successful stories in a rolling 30-day window.
  if v_plan = 'free' then v_limit := 2; else v_limit := 1000000; end if;

  -- Expire abandoned reservations.
  update public.story_generation_jobs
     set status = 'failed', error_code = 'reservation_expired', completed_at = now()
   where user_id = p_user_id and status = 'reserved' and expires_at < now();

  select count(*)::int into v_used
  from public.stories
  where user_id = p_user_id and created_at >= now() - interval '30 days';

  select count(*)::int into v_active
  from public.story_generation_jobs
  where user_id = p_user_id and status = 'reserved' and expires_at >= now();

  if v_used + v_active >= v_limit then
    return query select null::uuid, false, v_used + v_active, v_limit;
    return;
  end if;

  insert into public.story_generation_jobs(user_id, status)
  values (p_user_id, 'reserved')
  returning id into v_job;

  return query select v_job, true, v_used + v_active + 1, v_limit;
end;
$$;

grant execute on function public.reserve_story_generation(uuid) to authenticated;

create or replace function public.complete_story_generation(p_job_id uuid, p_story_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.story_generation_jobs
     set status = 'completed', story_id = p_story_id, completed_at = now()
   where id = p_job_id and user_id = auth.uid() and status = 'reserved';
  if not found then raise exception 'invalid_generation_job'; end if;
end;
$$;
grant execute on function public.complete_story_generation(uuid, uuid) to authenticated;

create or replace function public.fail_story_generation(p_job_id uuid, p_error_code text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.story_generation_jobs
     set status = 'failed', error_code = left(coalesce(p_error_code,'generation_failed'), 100), completed_at = now()
   where id = p_job_id and user_id = auth.uid() and status = 'reserved';
end;
$$;
grant execute on function public.fail_story_generation(uuid, text) to authenticated;

-- Phase 5: persistent characters and illustration metadata.
create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '',
  visual_traits text not null default '',
  favorite_interests text[] not null default '{}',
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists characters_user_id_idx on public.characters(user_id, created_at desc);
create trigger characters_updated_at before update on public.characters
for each row execute function public.set_updated_at();

alter table public.characters enable row level security;
create policy characters_select_own on public.characters for select to authenticated using (auth.uid() = user_id);
create policy characters_insert_own on public.characters for insert to authenticated with check (auth.uid() = user_id);
create policy characters_update_own on public.characters for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy characters_delete_own on public.characters for delete to authenticated using (auth.uid() = user_id);

-- Add character linkage to illustrations without forcing it on existing stories.
alter table public.illustrations add column if not exists character_id uuid references public.characters(id) on delete set null;
alter table public.illustrations add column if not exists generation_status text not null default 'pending'
  check (generation_status in ('pending','processing','completed','failed'));
alter table public.illustrations add column if not exists error_message text;
create index if not exists illustrations_story_position_idx on public.illustrations(story_id, position);

create policy illustrations_insert_story_owner on public.illustrations
for insert to authenticated
with check (exists(select 1 from public.stories s where s.id=story_id and s.user_id=auth.uid()));
create policy illustrations_update_story_owner on public.illustrations
for update to authenticated
using (exists(select 1 from public.stories s where s.id=story_id and s.user_id=auth.uid()))
with check (exists(select 1 from public.stories s where s.id=story_id and s.user_id=auth.uid()));
create policy illustrations_delete_story_owner on public.illustrations
for delete to authenticated
using (exists(select 1 from public.stories s where s.id=story_id and s.user_id=auth.uid()));

-- Object storage is Amazon S3; no Supabase Storage schema is used.


-- Source migration: 003_phase5_6_education.sql
-- Fase 5.5 + 6: edición segura, URLs firmadas y actividades educativas.

-- A character belongs to the authenticated adult account. The client never supplies user_id for updates.
create or replace function public.update_character(p_character_id uuid, p_name text, p_description text, p_visual_traits text, p_interests text[])
returns public.characters
language plpgsql
security invoker
set search_path = public
as $$
declare v_character public.characters;
begin
  update public.characters
     set name = left(trim(p_name), 60),
         description = left(coalesce(trim(p_description), ''), 500),
         visual_traits = left(coalesce(trim(p_visual_traits), ''), 500),
         favorite_interests = coalesce(p_interests, '{}')
   where id = p_character_id and user_id = auth.uid()
   returning * into v_character;
  if not found then raise exception 'character_not_found'; end if;
  return v_character;
end;
$$;
grant execute on function public.update_character(uuid,text,text,text,text[]) to authenticated;

create table if not exists public.educational_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  story_id uuid references public.stories(id) on delete set null,
  character_id uuid references public.characters(id) on delete set null,
  activity_type text not null check (activity_type in ('comprehension','math','science','vocabulary','logic','creativity','values')),
  age integer not null check (age between 4 and 12),
  title text not null check (char_length(title) between 1 and 120),
  instructions text not null check (char_length(instructions) between 1 and 1500),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists educational_activities_user_created_idx on public.educational_activities(user_id, created_at desc);
create index if not exists educational_activities_story_idx on public.educational_activities(story_id, created_at desc);

create table if not exists public.activity_attempts (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.educational_activities(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  answer jsonb not null default '{}'::jsonb,
  is_correct boolean,
  feedback text,
  created_at timestamptz not null default now()
);
create index if not exists activity_attempts_user_created_idx on public.activity_attempts(user_id, created_at desc);
create index if not exists activity_attempts_activity_idx on public.activity_attempts(activity_id, created_at desc);

alter table public.educational_activities enable row level security;
alter table public.activity_attempts enable row level security;
create policy educational_activities_select_own on public.educational_activities for select to authenticated using (auth.uid() = user_id);
create policy educational_activities_insert_own on public.educational_activities for insert to authenticated with check (auth.uid() = user_id);
create policy activity_attempts_select_own on public.activity_attempts for select to authenticated using (auth.uid() = user_id);
create policy activity_attempts_insert_own on public.activity_attempts for insert to authenticated with check (auth.uid() = user_id and exists (select 1 from public.educational_activities a where a.id = activity_id and a.user_id = auth.uid()));

-- Keep the activity's answer key server-readable only. It is stored under payload.answerKey.
-- Client-facing routes must strip it before returning an activity.


-- Source migration: 004_phase7_8_billing_safety.sql
-- Fase 7: billing y Fase 8: endurecimiento operativo.
create unique index if not exists subscriptions_one_current_per_user_idx on public.subscriptions(user_id) where status in ('trialing','active','past_due','unpaid','incomplete');
create index if not exists subscriptions_customer_idx on public.subscriptions(stripe_subscription_id);

-- El cliente nunca puede insertar/actualizar billing directamente.
drop policy if exists subscriptions_select_own on public.subscriptions;
create policy subscriptions_select_own on public.subscriptions for select to authenticated using (auth.uid() = user_id);
drop policy if exists subscriptions_insert_own on public.subscriptions;
drop policy if exists subscriptions_update_own on public.subscriptions;
drop policy if exists subscriptions_delete_own on public.subscriptions;

-- Activities: client may read/submit only their own records.
drop policy if exists educational_activities_insert_own on public.educational_activities;
create policy educational_activities_insert_own on public.educational_activities for insert to authenticated with check (auth.uid() = user_id);


-- Source migration: 005_phase9_12_safety_profiles_billing.sql
-- Fases 9–12: seguridad educativa, perfiles de aprendizaje y billing agnóstico.

-- Nunca dejamos answerKey en una tabla legible por el cliente.
create table if not exists public.educational_answer_keys (
  activity_id uuid primary key references public.educational_activities(id) on delete cascade,
  answer_key text not null check (char_length(answer_key) between 1 and 500),
  explanation text not null check (char_length(explanation) between 1 and 800),
  created_at timestamptz not null default now()
);
alter table public.educational_answer_keys enable row level security;
-- Sin policies SELECT/INSERT/UPDATE/DELETE para authenticated: solo server/service-role.

-- Elimina cualquier clave que pudiera existir en payload por versiones anteriores.
update public.educational_activities
set payload = payload - 'answerKey' - 'explanation'
where payload ? 'answerKey' or payload ? 'explanation';

-- Perfiles de aprendizaje mínimos: gestionados por el adulto, sin nombre legal ni datos sensibles.
create table if not exists public.learner_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 40),
  age integer not null check (age between 4 and 12),
  interests text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists learner_profiles_user_idx on public.learner_profiles(user_id, created_at desc);
alter table public.learner_profiles enable row level security;
create policy learner_profiles_select_own on public.learner_profiles for select to authenticated using (auth.uid() = user_id);
create policy learner_profiles_insert_own on public.learner_profiles for insert to authenticated with check (auth.uid() = user_id);
create policy learner_profiles_update_own on public.learner_profiles for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy learner_profiles_delete_own on public.learner_profiles for delete to authenticated using (auth.uid() = user_id);
create trigger learner_profiles_updated_at before update on public.learner_profiles for each row execute function public.set_updated_at();

-- Métricas agregadas para el adulto; no guardamos transcripciones innecesarias.
create table if not exists public.learner_progress (
  learner_id uuid primary key references public.learner_profiles(id) on delete cascade,
  stories_completed integer not null default 0 check (stories_completed >= 0),
  activities_attempted integer not null default 0 check (activities_attempted >= 0),
  activities_correct integer not null default 0 check (activities_correct >= 0),
  updated_at timestamptz not null default now()
);
alter table public.learner_progress enable row level security;
create policy learner_progress_select_own on public.learner_progress for select to authenticated
using (exists (select 1 from public.learner_profiles lp where lp.id = learner_id and lp.user_id = auth.uid()));

-- Billing agnóstico: no elegimos proveedor todavía.
create table if not exists public.payment_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('recurrente','stripe','binance_pay','telegram_stars','manual')),
  external_customer_id text,
  created_at timestamptz not null default now(),
  unique(provider, external_customer_id)
);
create index if not exists payment_customers_user_idx on public.payment_customers(user_id);

create table if not exists public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('recurrente','stripe','binance_pay','telegram_stars','manual')),
  external_order_id text,
  product_code text not null,
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null check (char_length(currency) between 3 and 10),
  status text not null check (status in ('pending','paid','failed','refunded','canceled')) default 'pending',
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider, external_order_id)
);
create index if not exists payment_orders_user_idx on public.payment_orders(user_id, created_at desc);
create index if not exists payment_orders_status_idx on public.payment_orders(status, created_at desc);
alter table public.payment_customers enable row level security;
alter table public.payment_orders enable row level security;
create policy payment_customers_select_own on public.payment_customers for select to authenticated using (auth.uid() = user_id);
create policy payment_orders_select_own on public.payment_orders for select to authenticated using (auth.uid() = user_id);

-- Eventos de proveedor: idempotencia y auditoría. Solo server/service-role escribe.
create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('recurrente','stripe','binance_pay','telegram_stars','manual')),
  external_event_id text not null,
  event_type text not null,
  payload jsonb not null default '{}',
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(provider, external_event_id)
);
alter table public.payment_events enable row level security;

-- Eventos de seguridad de contenido. No contienen el contenido completo.
create table if not exists public.safety_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  event_type text not null check (event_type in ('input_blocked','output_blocked','generation_failed','rate_limited')),
  source text not null,
  risk_code text,
  created_at timestamptz not null default now()
);
alter table public.safety_events enable row level security;

-- Función server-side para registrar progreso sin exponer la clave.
create or replace function public.record_activity_attempt(p_activity_id uuid, p_is_correct boolean, p_feedback text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare v_user uuid; v_learner uuid;
begin
  select user_id into v_user from public.educational_activities where id = p_activity_id;
  if v_user is null or v_user <> auth.uid() then raise exception 'activity_not_found'; end if;
  insert into public.activity_attempts(activity_id,user_id,answer,is_correct,feedback)
  values(p_activity_id,auth.uid(),'{}'::jsonb,p_is_correct,left(p_feedback,500));
end;
$$;
grant execute on function public.record_activity_attempt(uuid,boolean,text) to authenticated;

-- Vincula actividades con el perfil de aprendizaje sin aceptar perfiles de otra cuenta.
alter table public.educational_activities add column if not exists learner_id uuid references public.learner_profiles(id) on delete set null;
create index if not exists educational_activities_learner_idx on public.educational_activities(learner_id, created_at desc);

drop policy if exists educational_activities_insert_own on public.educational_activities;
create policy educational_activities_insert_own on public.educational_activities for insert to authenticated
with check (
  auth.uid() = user_id
  and (learner_id is null or exists (select 1 from public.learner_profiles lp where lp.id = learner_id and lp.user_id = auth.uid()))
);

create or replace function public.update_learner_progress()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_learner uuid; v_user uuid;
begin
  select learner_id, user_id into v_learner, v_user from public.educational_activities where id = new.activity_id;
  if v_learner is not null and v_user = new.user_id then
    insert into public.learner_progress(learner_id,activities_attempted,activities_correct)
    values(v_learner,1,case when new.is_correct then 1 else 0 end)
    on conflict (learner_id) do update set
      activities_attempted = learner_progress.activities_attempted + 1,
      activities_correct = learner_progress.activities_correct + case when new.is_correct then 1 else 0 end,
      updated_at = now();
  end if;
  return new;
end; $$;

drop trigger if exists activity_attempt_progress on public.activity_attempts;
create trigger activity_attempt_progress after insert on public.activity_attempts for each row execute function public.update_learner_progress();


-- Source migration: 006_phase13_16_product_safety_rate_limits.sql
-- Fases 13–16: biblioteca, seguridad de contenido, rate limiting y preparación operativa.

create table if not exists public.api_rate_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket text not null,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count >= 0),
  primary key(user_id, bucket)
);
alter table public.api_rate_limits enable row level security;

create or replace function public.check_rate_limit(p_user_id uuid, p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security invoker set search_path = public as $$
declare v_count integer; v_started timestamptz;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not_authorized'; end if;
  insert into public.api_rate_limits(user_id,bucket,window_started_at,request_count)
  values(p_user_id,p_bucket,now(),1)
  on conflict(user_id,bucket) do update set
    window_started_at = case when now() - api_rate_limits.window_started_at >= make_interval(secs => p_window_seconds) then now() else api_rate_limits.window_started_at end,
    request_count = case when now() - api_rate_limits.window_started_at >= make_interval(secs => p_window_seconds) then 1 else api_rate_limits.request_count + 1 end;
  select request_count, window_started_at into v_count,v_started from public.api_rate_limits where user_id=p_user_id and bucket=p_bucket;
  return v_count <= p_limit;
end; $$;
grant execute on function public.check_rate_limit(uuid,text,integer,integer) to authenticated;

create index if not exists safety_events_user_created_idx on public.safety_events(user_id,created_at desc);
create index if not exists payment_events_created_idx on public.payment_events(created_at desc);

-- Evita que un perfil de aprendizaje pueda ser vinculado a actividades de otra cuenta.
drop policy if exists educational_activities_select_own on public.educational_activities;
create policy educational_activities_select_own on public.educational_activities for select to authenticated
using (auth.uid() = user_id);

-- Solo el adulto propietario puede consultar sus propios agregados.
drop policy if exists learner_progress_update_own on public.learner_progress;
create policy learner_progress_update_own on public.learner_progress for update to authenticated
using (exists(select 1 from public.learner_profiles lp where lp.id=learner_id and lp.user_id=auth.uid()))
with check (exists(select 1 from public.learner_profiles lp where lp.id=learner_id and lp.user_id=auth.uid()));


-- Source migration: 007_production_hardening_recurrente.sql
-- Production hardening: privileged atomic RPCs enforce auth.uid() and cannot be called as another user.
-- Apply after migrations 001-006 in staging first.

create or replace function public.reserve_story_generation(p_user_id uuid)
returns table(job_id uuid, allowed boolean, used integer, limit_count integer)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_plan public.plan_type; v_limit integer; v_used integer; v_active integer; v_job uuid;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not_authorized' using errcode = '42501'; end if;
  select plan_type into v_plan from public.profiles where id = p_user_id for update;
  if v_plan is null then raise exception 'profile_not_found'; end if;
  v_limit := case when v_plan = 'free' then 2 else 1000000 end;
  update public.story_generation_jobs set status='failed', error_code='reservation_expired', completed_at=now()
   where user_id=p_user_id and status='reserved' and expires_at < now();
  select count(*)::int into v_used from public.stories where user_id=p_user_id and created_at >= now()-interval '30 days';
  select count(*)::int into v_active from public.story_generation_jobs where user_id=p_user_id and status='reserved' and expires_at >= now();
  if v_used + v_active >= v_limit then return query select null::uuid,false,v_used+v_active,v_limit; return; end if;
  insert into public.story_generation_jobs(user_id,status) values(p_user_id,'reserved') returning id into v_job;
  return query select v_job,true,v_used+v_active+1,v_limit;
end; $$;

create or replace function public.complete_story_generation(p_job_id uuid, p_story_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_story_owner uuid;
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode='42501'; end if;
  select user_id into v_story_owner from public.stories where id=p_story_id;
  if v_story_owner is distinct from auth.uid() then raise exception 'story_not_owned' using errcode='42501'; end if;
  update public.story_generation_jobs set status='completed',story_id=p_story_id,completed_at=now()
   where id=p_job_id and user_id=auth.uid() and status='reserved';
  if not found then raise exception 'invalid_generation_job'; end if;
end; $$;

create or replace function public.fail_story_generation(p_job_id uuid, p_error_code text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode='42501'; end if;
  update public.story_generation_jobs set status='failed',error_code=left(coalesce(p_error_code,'generation_failed'),100),completed_at=now()
   where id=p_job_id and user_id=auth.uid() and status='reserved';
end; $$;

create or replace function public.check_rate_limit(p_user_id uuid, p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count integer;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not_authorized' using errcode='42501'; end if;
  if p_bucket is null or length(p_bucket) not between 1 and 80 or p_limit < 1 or p_window_seconds < 1 then raise exception 'invalid_rate_limit_parameters'; end if;
  insert into public.api_rate_limits(user_id,bucket,window_started_at,request_count) values(p_user_id,p_bucket,now(),1)
  on conflict(user_id,bucket) do update set
    window_started_at=case when now()-api_rate_limits.window_started_at >= make_interval(secs=>p_window_seconds) then now() else api_rate_limits.window_started_at end,
    request_count=case when now()-api_rate_limits.window_started_at >= make_interval(secs=>p_window_seconds) then 1 else api_rate_limits.request_count+1 end;
  select request_count into v_count from public.api_rate_limits where user_id=p_user_id and bucket=p_bucket;
  return v_count <= p_limit;
end; $$;

revoke all on function public.reserve_story_generation(uuid) from public, anon;
revoke all on function public.complete_story_generation(uuid,uuid) from public, anon;
revoke all on function public.fail_story_generation(uuid,text) from public, anon;
revoke all on function public.check_rate_limit(uuid,text,integer,integer) from public, anon;
grant execute on function public.reserve_story_generation(uuid) to authenticated;
grant execute on function public.complete_story_generation(uuid,uuid) to authenticated;
grant execute on function public.fail_story_generation(uuid,text) to authenticated;
grant execute on function public.check_rate_limit(uuid,text,integer,integer) to authenticated;

-- Recurrente-only production billing metadata. Existing records are preserved.
alter table public.payment_orders add column if not exists external_subscription_id text;
create index if not exists payment_orders_recurrente_subscription_idx on public.payment_orders(external_subscription_id) where external_subscription_id is not null;


-- Source migration: 008_rate_limits_and_illustration_reservations.sql
-- Limits are DB-owned; authenticated callers cannot choose their own quota or window.
-- Apply after migration 007 in staging first, then validate before production.

drop function if exists public.check_rate_limit(uuid, text, integer, integer);

create or replace function public.check_rate_limit(p_bucket text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_limit integer;
  v_window_seconds integer;
  v_count integer;
begin
  if v_user_id is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  case p_bucket
    when 'story_generation' then v_limit := 5; v_window_seconds := 60;
    when 'illustration_generation' then v_limit := 5; v_window_seconds := 60;
    when 'activity_generation' then v_limit := 10; v_window_seconds := 60;
    when 'activity_attempt' then v_limit := 30; v_window_seconds := 60;
    else raise exception 'invalid_rate_limit_bucket' using errcode = '22023';
  end case;

  insert into public.api_rate_limits(user_id, bucket, window_started_at, request_count)
  values (v_user_id, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update set
    window_started_at = case
      when now() - api_rate_limits.window_started_at >= make_interval(secs => v_window_seconds)
        then now()
      else api_rate_limits.window_started_at
    end,
    request_count = case
      when now() - api_rate_limits.window_started_at >= make_interval(secs => v_window_seconds)
        then 1
      else api_rate_limits.request_count + 1
    end;

  select request_count into v_count
  from public.api_rate_limits
  where user_id = v_user_id and bucket = p_bucket;

  return v_count <= v_limit;
end;
$$;

revoke all on function public.check_rate_limit(text) from public, anon;
grant execute on function public.check_rate_limit(text) to authenticated;

-- Atomically reserve the illustration row and its position while holding the story lock.
create or replace function public.reserve_illustration(
  p_story_id uuid,
  p_character_id uuid,
  p_prompt text
)
returns table(illustration_id uuid, position integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_position integer;
  v_illustration_id uuid;
begin
  if v_user_id is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_prompt is null or length(trim(p_prompt)) not between 1 and 5000 then
    raise exception 'invalid_illustration_prompt' using errcode = '22023';
  end if;

  perform 1 from public.stories
  where id = p_story_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'story_not_found' using errcode = '42501';
  end if;

  if p_character_id is not null then
    perform 1 from public.characters
    where id = p_character_id and user_id = v_user_id;

    if not found then
      raise exception 'character_not_found' using errcode = '42501';
    end if;
  end if;

  select coalesce(max(i.position), -1) + 1 into v_position
  from public.illustrations i
  where i.story_id = p_story_id;

  insert into public.illustrations(story_id, character_id, prompt, position, generation_status)
  values (p_story_id, p_character_id, p_prompt, v_position, 'processing')
  returning id into v_illustration_id;

  return query select v_illustration_id, v_position;
end;
$$;

revoke all on function public.reserve_illustration(uuid, uuid, text) from public, anon;
grant execute on function public.reserve_illustration(uuid, uuid, text) to authenticated;


-- Source migration: 009_monthly_plan_entitlements.sql
-- Cuentos Mágicos monthly plans, transparent entitlements, and server-enforced AI quotas.
-- Apply only after migrations 001-008 have been verified in a dedicated staging database.

alter table public.profiles
  add column if not exists plan_code text not null default 'free';

-- Preserve access for any pre-existing legacy plan values.
update public.profiles
set plan_code = case plan_type::text
  when 'family' then 'family_premium'
  when 'premium' then 'plus_family'
  else 'free'
end
where plan_code = 'free' and plan_type::text <> 'free';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_plan_code_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_plan_code_check
      check (plan_code in ('free', 'basic', 'family_premium', 'plus_family'));
  end if;
end $$;

create table if not exists public.ai_monthly_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  month_start date not null,
  story_generations integer not null default 0 check (story_generations >= 0),
  activity_generations integer not null default 0 check (activity_generations >= 0),
  illustration_generations integer not null default 0 check (illustration_generations >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, month_start)
);

alter table public.ai_monthly_usage enable row level security;
-- No client policies: usage reservations are written only by SECURITY DEFINER RPCs.

create or replace function public.reserve_monthly_ai_usage(p_bucket text)
returns table(allowed boolean, used integer, limit_count integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_plan text;
  v_month date := date_trunc('month', now() at time zone 'America/Guatemala')::date;
  v_limit integer;
  v_used integer;
begin
  if v_user_id is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_bucket not in ('story', 'activity', 'illustration') then
    raise exception 'invalid_ai_usage_bucket' using errcode = '22023';
  end if;

  -- Serialize quota reservations for one account, including concurrent requests.
  select plan_code into v_plan
  from public.profiles
  where id = v_user_id
  for update;

  if v_plan is null then
    raise exception 'profile_not_found';
  end if;

  v_limit := case v_plan
    when 'basic' then case p_bucket when 'story' then 8 when 'activity' then 12 else 3 end
    when 'family_premium' then case p_bucket when 'story' then 20 when 'activity' then 30 else 10 end
    when 'plus_family' then case p_bucket when 'story' then 40 when 'activity' then 60 else 20 end
    when 'family' then case p_bucket when 'story' then 20 when 'activity' then 30 else 10 end
    when 'premium' then case p_bucket when 'story' then 40 when 'activity' then 60 else 20 end
    else case p_bucket when 'story' then 2 when 'activity' then 3 else 0 end
  end;

  insert into public.ai_monthly_usage(user_id, month_start)
  values (v_user_id, v_month)
  on conflict (user_id, month_start) do nothing;

  if p_bucket = 'story' then
    select story_generations into v_used
    from public.ai_monthly_usage
    where user_id = v_user_id and month_start = v_month
    for update;
  elsif p_bucket = 'activity' then
    select activity_generations into v_used
    from public.ai_monthly_usage
    where user_id = v_user_id and month_start = v_month
    for update;
  else
    select illustration_generations into v_used
    from public.ai_monthly_usage
    where user_id = v_user_id and month_start = v_month
    for update;
  end if;

  if v_used >= v_limit then
    return query select false, v_used, v_limit;
    return;
  end if;

  if p_bucket = 'story' then
    update public.ai_monthly_usage
      set story_generations = story_generations + 1, updated_at = now()
      where user_id = v_user_id and month_start = v_month
      returning story_generations into v_used;
  elsif p_bucket = 'activity' then
    update public.ai_monthly_usage
      set activity_generations = activity_generations + 1, updated_at = now()
      where user_id = v_user_id and month_start = v_month
      returning activity_generations into v_used;
  else
    update public.ai_monthly_usage
      set illustration_generations = illustration_generations + 1, updated_at = now()
      where user_id = v_user_id and month_start = v_month
      returning illustration_generations into v_used;
  end if;

  return query select true, v_used, v_limit;
end;
$$;

revoke all on function public.reserve_monthly_ai_usage(text) from public, anon;
grant execute on function public.reserve_monthly_ai_usage(text) to authenticated;

-- Story generation now consumes a monthly entitlement instead of the former
-- effectively-unlimited paid-plan value.
create or replace function public.reserve_story_generation(p_user_id uuid)
returns table(job_id uuid, allowed boolean, used integer, limit_count integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job uuid;
  v_allowed boolean;
  v_used integer;
  v_limit integer;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select allowed, used, limit_count
    into v_allowed, v_used, v_limit
  from public.reserve_monthly_ai_usage('story');

  if not v_allowed then
    return query select null::uuid, false, v_used, v_limit;
    return;
  end if;

  update public.story_generation_jobs
    set status = 'failed', error_code = 'reservation_expired', completed_at = now()
    where user_id = p_user_id and status = 'reserved' and expires_at < now();

  insert into public.story_generation_jobs(user_id, status)
    values (p_user_id, 'reserved')
    returning id into v_job;

  return query select v_job, true, v_used, v_limit;
end;
$$;

revoke all on function public.reserve_story_generation(uuid) from public, anon;
grant execute on function public.reserve_story_generation(uuid) to authenticated;

-- Enforce the profile count at the database boundary to prevent concurrent
-- requests from exceeding a plan's profile allowance.
create or replace function public.enforce_learner_profile_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan text;
  v_limit integer;
  v_count integer;
begin
  if auth.uid() is not null and auth.uid() <> new.user_id then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select plan_code into v_plan
  from public.profiles
  where id = new.user_id
  for update;

  if v_plan is null then
    raise exception 'profile_not_found';
  end if;

  v_limit := case v_plan
    when 'basic' then 1
    when 'family_premium' then 3
    when 'plus_family' then 5
    when 'family' then 3
    when 'premium' then 5
    else 1
  end;

  select count(*)::integer into v_count
  from public.learner_profiles
  where user_id = new.user_id;

  if v_count >= v_limit then
    raise exception 'learner_profile_limit_reached' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists learner_profile_plan_limit on public.learner_profiles;
create trigger learner_profile_plan_limit
before insert on public.learner_profiles
for each row execute function public.enforce_learner_profile_limit();

-- Trigger execution does not require exposing the SECURITY DEFINER trigger
-- function as a callable RPC endpoint.
revoke all on function public.enforce_learner_profile_limit() from public, anon, authenticated;



-- Cognito user records are provisioned by the application after JWT validation.
-- There is intentionally no auth.users table and no public registration trigger.
drop function if exists public.handle_new_user();

-- RLS is enforced for the application login and the privileged backend role stays server-only.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;

-- Profiles and monthly story quotas are bootstrapped by the trusted service role.
create or replace function public.ensure_profile_for_cognito(p_user_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if session_user <> 'cm_service' then
    raise exception 'service_only' using errcode = '42501';
  end if;
  insert into public.profiles(id,email)
  values(p_user_id, lower(trim(p_email)))
  on conflict(id) do update set email=excluded.email, updated_at=now();
  insert into public.story_usage(user_id)
  values(p_user_id)
  on conflict(user_id) do nothing;
end;
$$;
revoke all on function public.ensure_profile_for_cognito(uuid,text) from public, anon, authenticated;
grant execute on function public.ensure_profile_for_cognito(uuid,text) to service_role;

commit;
