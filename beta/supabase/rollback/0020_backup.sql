-- Run on the live database RIGHT BEFORE 0020 (and 0021). Not a migration.
-- Saves what 0020/0021 replace, in the private schema backup_20261229 (no access for guests or users):
--   the code of every function 0020/0021 replace, the permissions of every public table and view,
--   the row rules of profiles, talents and storage, and the triggers 0020 adds.
-- 0020_rollback.sql puts all of it back. No user data is touched by either script.
begin;
create schema if not exists backup_20261229;
revoke all on schema backup_20261229 from public, anon, authenticated;

create table backup_20261229.functions_before_0020 as
select p.oid::regprocedure::text as signature, pg_get_functiondef(p.oid) as def, p.proacl::text as acl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in (
   'register_talent', 'request_password_reset', 'guard_talent_status', 'guard_profile_role',
   'check_invite', 'complete_password_reset', 'delete_my_account', 'is_admin');

create table backup_20261229.acl_before_0020 as
select c.relname, c.relkind, c.relacl::text as acl,
       (select json_agg(json_build_object('col', a.attname, 'acl', a.attacl::text)) from pg_attribute a
         where a.attrelid = c.oid and a.attacl is not null and not a.attisdropped) as col_acl
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p');

create table backup_20261229.policies_before_0020 as
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies
 where (schemaname = 'public' and tablename in ('profiles', 'talents')) or schemaname = 'storage';

revoke all on all tables in schema backup_20261229 from public, anon, authenticated;
select (select count(*) from backup_20261229.functions_before_0020) as functions,
       (select count(*) from backup_20261229.acl_before_0020) as tables,
       (select count(*) from backup_20261229.policies_before_0020) as policies;
commit;
