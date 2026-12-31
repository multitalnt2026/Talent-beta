-- Schema fingerprint: one JSON describing the database structure (no user data), read-only.
-- Same query on any copy (prod, staging, a fresh build from the migration files) → compare with compare.mjs.
-- Left out on purpose: owners, internal ids, and rights of service_role/postgres (the local stack gives the
-- server role everything; tests/security/grants.cjs checks those rights instead).
with
tbl as (
  select c.relname as t, c.relkind as k, c.relrowsecurity as rls, c.relforcerowsecurity as force_rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r','v','m','p')),
col as (
  select table_name as t, column_name as c, data_type || coalesce('(' || character_maximum_length || ')', '') as type,
         is_nullable as nul, coalesce(column_default, '') as def, ordinal_position as pos
  from information_schema.columns where table_schema = 'public'),
con as (
  select cl.relname as t, co.conname as name, pg_get_constraintdef(co.oid) as def
  from pg_constraint co join pg_class cl on cl.oid = co.conrelid join pg_namespace n on n.oid = cl.relnamespace
  where n.nspname = 'public'),
idx as (
  select tablename as t, indexname as name, indexdef as def from pg_indexes where schemaname = 'public'),
pol as (
  select schemaname || '.' || tablename as t, policyname as name, permissive, roles::text as roles, cmd,
         coalesce(qual, '') as qual, coalesce(with_check, '') as chk
  from pg_policies where schemaname in ('public', 'storage')),
fn as (
  select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as res,
         p.prosecdef as definer, coalesce(array_to_string(p.proconfig, ','), '') as cfg,
         -- the code only: comments and spacing don't count (owner's decision 31.12.2026)
         md5(regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', '', 'g')) as body
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind in ('f','p')),
trg as (
  select c.relname as t, tg.tgname as name, pg_get_triggerdef(tg.oid) as def
  from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where not tg.tgisinternal and n.nspname in ('public', 'storage', 'auth')),
viw as (
  select viewname as name, md5(definition) as def from pg_views where schemaname = 'public'),
tgr as (
  select table_name as t, grantee as who, string_agg(privilege_type, ',' order by privilege_type) as rights
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC')
  group by table_name, grantee),
cgr as (
  select table_name as t, column_name as c, grantee as who, string_agg(privilege_type, ',' order by privilege_type) as rights
  from information_schema.column_privileges
  where table_schema = 'public' and grantee in ('anon', 'authenticated')
    and (table_name, grantee) not in (select table_name, grantee from information_schema.role_table_grants
                                      where table_schema = 'public' and privilege_type = 'SELECT')
  group by table_name, column_name, grantee),
fgr as (
  select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as f,
         string_agg(r.rolname, ',' order by r.rolname) as who
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join (select 'anon' as rolname union all select 'authenticated' union all select 'public') r
  where n.nspname = 'public' and p.prokind in ('f','p')
    and (case when r.rolname = 'public' then coalesce(p.proacl::text like '%,=X%' or p.proacl::text like '{=X%' or p.proacl is null, false)
              else has_function_privilege(r.rolname, p.oid, 'execute') end)
  group by 1),
bkt as (
  select id, public, coalesce(file_size_limit, 0) as size_limit, coalesce(array_to_string(allowed_mime_types, ','), '') as types
  from storage.buckets),
ext as (
  select extname as name from pg_extension)
select jsonb_build_object(
  'tables',      (select jsonb_object_agg(t, jsonb_build_object('kind', k, 'rls', rls, 'force_rls', force_rls)) from tbl),
  'columns',     (select jsonb_object_agg(t || '.' || c, jsonb_build_object('type', type, 'null', nul, 'default', def)) from col),
  'constraints', (select jsonb_object_agg(t || '.' || name, def) from con),
  'indexes',     (select jsonb_object_agg(t || '.' || name, def) from idx),
  'policies',    (select jsonb_object_agg(t || '.' || name, jsonb_build_object('permissive', permissive, 'roles', roles, 'cmd', cmd, 'using', qual, 'check', chk)) from pol),
  'functions',   (select jsonb_object_agg(name || '(' || args || ')', jsonb_build_object('returns', res, 'definer', definer, 'config', cfg, 'body', body)) from fn),
  'triggers',    (select jsonb_object_agg(t || '.' || name, def) from trg),
  'views',       (select jsonb_object_agg(name, def) from viw),
  'table_grants',  (select jsonb_object_agg(t || ':' || who, rights) from tgr),
  'column_grants', (select jsonb_object_agg(t || '.' || c || ':' || who, rights) from cgr),
  'function_grants', (select jsonb_object_agg(f, who) from fgr),
  'buckets',     (select jsonb_object_agg(id, jsonb_build_object('public', public, 'size_limit', size_limit, 'types', types)) from bkt),
  'extensions',  (select jsonb_agg(name order by name) from ext)
) as fingerprint;
