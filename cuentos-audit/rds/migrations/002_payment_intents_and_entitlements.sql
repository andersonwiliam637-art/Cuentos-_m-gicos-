-- Recurrente subscription entitlement ledger.
-- Apply after 001_application_schema.sql. Keep one row per Recurrente intent
-- so renewals/refunds can be reconciled independently from the subscription order.

begin;

create table if not exists public.payment_intents (
  id text primary key,
  order_id uuid not null references public.payment_orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider = 'recurrente'),
  external_subscription_id text,
  status text not null check (status in ('pending','paid','failed','refunded','canceled')),
  amount numeric(12,2) not null default 0 check (amount >= 0),
  currency text not null check (char_length(currency) between 3 and 10),
  billing_reason text,
  billing_period_start timestamptz,
  billing_period_end timestamptz,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payment_intents_user_period_idx
  on public.payment_intents(user_id, status, billing_period_end desc);
create index if not exists payment_intents_subscription_idx
  on public.payment_intents(provider, external_subscription_id);
create index if not exists payment_intents_order_idx
  on public.payment_intents(order_id, created_at desc);

alter table public.payment_intents enable row level security;

grant select, insert, update, delete on public.payment_intents to service_role;
revoke all on public.payment_intents from anon, authenticated;

create or replace function public.refresh_profile_entitlement(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan text;
  v_plan_type public.plan_type;
  v_previous_role text := current_setting('app.user_role', true);
begin
  if session_user <> 'cm_service' and auth.uid() is distinct from p_user_id then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select po.product_code
    into v_plan
  from public.payment_intents pi
  join public.payment_orders po on po.id = pi.order_id
  where pi.user_id = p_user_id
    and pi.provider = 'recurrente'
    and pi.status = 'paid'
    and (
      pi.billing_period_end > now()
      or (
        pi.billing_period_end is null
        and pi.created_at > now() - interval '35 days'
      )
    )
  order by
    case po.product_code
      when 'plus_family' then 3
      when 'premium' then 3
      when 'family_premium' then 2
      when 'family' then 2
      when 'basic' then 1
      else 0
    end desc,
    pi.billing_period_end desc nulls last,
    pi.created_at desc
  limit 1;

  v_plan := coalesce(v_plan, 'free');
  v_plan_type := case
    when v_plan in ('plus_family','premium') then 'premium'::public.plan_type
    when v_plan in ('family_premium','family','basic') then 'family'::public.plan_type
    else 'free'::public.plan_type
  end;

  -- The immutable billing columns are protected by protect_profile_fields().
  -- This security-definer function derives the role from the verified server path.
  perform set_config('app.user_role', 'service_role', true);

  update public.profiles
  set plan_code = v_plan,
      plan_type = v_plan_type,
      updated_at = now()
  where id = p_user_id;

  perform set_config('app.user_role', coalesce(v_previous_role, 'authenticated'), true);
end;
$$;

revoke all on function public.refresh_profile_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.refresh_profile_entitlement(uuid) to service_role;

create or replace function public.refresh_current_user_plan()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  perform public.refresh_profile_entitlement(v_user_id);
end;
$$;

revoke all on function public.refresh_current_user_plan() from public, anon;
grant execute on function public.refresh_current_user_plan() to authenticated;

commit;
