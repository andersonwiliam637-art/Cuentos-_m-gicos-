-- Cuentos Mágicos AWS PostgreSQL security bootstrap.
-- Run as the RDS master administrator before 001_application_schema.sql.
-- Runtime logins are distinct from the master account and have no passwords in source control.

do $
begin
  create role authenticated nologin;
exception when duplicate_object then null;
end
$;
do $
begin
  create role anon nologin;
exception when duplicate_object then null;
end
$;
do $
begin
  create role service_role nologin bypassrls;
exception when duplicate_object then null;
end
$;
do $
begin
  create role cm_app login inherit;
exception when duplicate_object then null;
end
$;
do $
begin
  create role cm_service login inherit bypassrls;
exception when duplicate_object then null;
end
$;

alter role authenticated nologin;
alter role anon nologin;
alter role service_role nologin bypassrls;
alter role cm_app login inherit;
alter role cm_service login inherit bypassrls;

grant authenticated to cm_app;
grant service_role to cm_service;

create schema if not exists auth;
revoke all on schema auth from public;
grant usage on schema auth to authenticated, service_role;

create or replace function auth.uid()
returns uuid
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select nullif(current_setting('app.user_id', true), '')::uuid;
$$;

create or replace function auth.role()
returns text
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select case
    when session_user = 'cm_service' then 'service_role'
    else nullif(current_setting('app.user_role', true), '')
  end;
$$;

grant execute on function auth.uid() to authenticated, service_role;
grant execute on function auth.role() to authenticated, service_role;

grant connect on database cuentos_magicos to cm_app, cm_service;
grant usage on schema public to authenticated, service_role;
grant usage on schema public to cm_app;

-- cm_service is a server-only identity. Never expose its URL or password to the browser.
-- cm_app inherits the authenticated role and is constrained by row-level policies.
