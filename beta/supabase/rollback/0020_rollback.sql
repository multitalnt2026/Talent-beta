-- Rollback of 0020 (and 0021): back to the state saved by 0020_backup.sql. Not a migration; run by hand.
-- Before running: put the old site back (the previous gh-pages commit), because the new screens need 0020.
-- What it does NOT bring back (on purpose):
--   * accounts already deleted by the new deletion: their data is gone (that was the user's request);
--   * passwords changed through the new paths stay changed.
-- The deletion requests and rate-limit tables are kept in backup_20261229 before they are dropped.
begin;

-- 1. the triggers and new functions
drop trigger if exists guard_admin_recovery on auth.users;
drop trigger if exists guard_admin_recovery_ott on auth.one_time_tokens;
create table if not exists backup_20261229.deletion_requests_at_rollback as select * from public.deletion_requests;
create table if not exists backup_20261229.rate_hits_at_rollback as select * from public.rate_hits;
revoke all on all tables in schema backup_20261229 from public, anon, authenticated;

-- 2. row rules of profiles, talents and storage (before the functions they use are dropped)
do $$ declare r record; begin
  for r in select schemaname, tablename, policyname from pg_policies
            where (schemaname = 'public' and tablename in ('profiles', 'talents')) or schemaname = 'storage' loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
  for r in select * from backup_20261229.policies_before_0020 loop
    execute format('create policy %I on %I.%I as %s for %s to %s%s%s', r.policyname, r.schemaname, r.tablename,
      r.permissive, r.cmd, array_to_string(r.roles, ', '),
      case when r.qual is not null then ' using (' || r.qual || ')' else '' end,
      case when r.with_check is not null then ' with check (' || r.with_check || ')' else '' end);
  end loop;
end $$;

drop function if exists public.guard_admin_recovery(), public.guard_admin_recovery_ott(), public.can_edit_self(),
  public.check_invite_code(text), public.my_deletion_block(), public.deletion_block(uuid), public.account_purge(uuid),
  public.admin_deletions(), public.admin_log_as(uuid, text, text, uuid, text), public.admin_rate_limits(),
  public.admin_rate_release(text, text, text), public.reset_claim(uuid, text), public.revoke_user_sessions(uuid),
  public.rate_hit(text, text, uuid), public.rate_wait(text, text, int, interval);
drop table if exists public.deletion_requests, public.rate_hits;

-- 3. the replaced functions, with their old permissions (rebuilt with GRANT, no catalog writes)
do $$ declare r record; g record; begin
  for r in select * from backup_20261229.functions_before_0020 loop
    execute r.def;
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.signature);
    for g in select case when e.grantee = 0 then 'public' else quote_ident(e.grantee::regrole::text) end as who
               from aclexplode(coalesce(r.acl, '{}')::aclitem[]) e where e.privilege_type = 'EXECUTE' loop
      execute format('grant execute on function %s to %s', r.signature, g.who);
    end loop;
  end loop;
end $$;

-- 4. table and column permissions of anon, authenticated and service_role (rebuilt with GRANT)
do $$ declare r record; g record; c json; begin
  for r in select * from backup_20261229.acl_before_0020 loop
    execute format('revoke all on public.%I from anon, authenticated, service_role', r.relname);
    for g in select e.grantee::regrole::text as who, e.privilege_type as priv from aclexplode(coalesce(r.acl, '{}')::aclitem[]) e
              where e.grantee <> 0 and e.grantee::regrole::text in ('anon', 'authenticated', 'service_role') loop
      execute format('grant %s on public.%I to %I', g.priv, r.relname, g.who);
    end loop;
    if r.col_acl is not null then
      for c in select * from json_array_elements(r.col_acl) loop
        for g in select e.grantee::regrole::text as who, e.privilege_type as priv from aclexplode((c->>'acl')::aclitem[]) e
                  where e.grantee <> 0 and e.grantee::regrole::text in ('anon', 'authenticated', 'service_role') loop
          execute format('grant %s (%I) on public.%I to %I', g.priv, c->>'col', r.relname, g.who);
        end loop;
      end loop;
    end if;
  end loop;
end $$;
alter default privileges for role postgres in schema public grant insert, update, delete, truncate, references, trigger on tables to anon;

commit;
