-- Talent beta: two-step sign-in for admins, a locked admin log, internal functions closed to guests.
-- 1. Admin powers work only in a session that passed two steps: SMS code + authenticator app code
--    (Supabase MFA, the session's "aal" is 'aal2'). Enforced here in the database, for every admin
--    function and every "admins see everything" rule, so nothing on the client can get around it.
-- 2. The admin action log can only be added to: nobody can edit or delete a line, admins included.
-- 3. Functions that only signed-in users use are closed to guests; trigger functions to everyone.

-- ───────────── 1. Two-step sign-in for admin powers ─────────────
-- The admin flag alone (no second step). Used only for switching between the scout and talent views
-- in the app, which gives no extra access.
create or replace function public.is_admin_flag() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_admin from profiles p where p.id = auth.uid() and p.deleted_at is null), false);
$$;

-- Admin = the admin flag, not the shadow (demo) account, AND a session that passed the second step.
-- Every RLS rule and admin function that calls is_admin() now needs two-step sign-in.
-- The shadow account keeps the view switch in the app, but has no admin powers (owner + 2 partners only).
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_admin and not p.is_demo from profiles p
                    where p.id = auth.uid() and p.deleted_at is null), false)
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

-- Switching views stays available to admins in the app with the SMS code only
create or replace function public.switch_view(p_role text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin_flag() then raise exception 'admins only'; end if;
  if p_role not in ('talent','scout') then raise exception 'bad role'; end if;
  update profiles set role = p_role where id = auth.uid();
  insert into talents(id) values (auth.uid()) on conflict (id) do nothing;
  return p_role;
end $$;

-- An admin may change their own view (role). Changing the admin/demo flags, or anyone else's role,
-- needs two-step sign-in.
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.is_admin is distinct from old.is_admin or new.is_demo is distinct from old.is_demo)
     and not public.is_admin() then
    raise exception 'role is fixed';
  end if;
  if new.role is distinct from old.role
     and not (public.is_admin() or (new.id = auth.uid() and public.is_admin_flag())) then
    raise exception 'role is fixed';
  end if;
  return new;
end $$;

-- Writes a line when an admin opens the admin site after the second step
create or replace function public.admin_signed_in() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  perform public.admin_log('admin_signed_in', 'admin', auth.uid(), null);
end $$;
revoke execute on function public.admin_signed_in() from public, anon;
grant execute on function public.admin_signed_in() to authenticated;

-- ───────────── 2. The admin log can only be added to ─────────────
revoke insert, update, delete, truncate on public.admin_actions from public, anon, authenticated;

create or replace function public.admin_actions_locked() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'the admin log can only be added to';
end $$;
drop trigger if exists admin_actions_no_change on public.admin_actions;
create trigger admin_actions_no_change before update or delete on public.admin_actions
  for each row execute function public.admin_actions_locked();
drop trigger if exists admin_actions_no_truncate on public.admin_actions;
create trigger admin_actions_no_truncate before truncate on public.admin_actions
  for each statement execute function public.admin_actions_locked();

-- ───────────── 3. Close internal functions ─────────────
-- Signed-in users only (each one also checks who is calling)
revoke execute on function public.accept_offer(uuid)                          from public, anon;
revoke execute on function public.close_offer(uuid)                           from public, anon;
revoke execute on function public.confirm_deal(uuid)                          from public, anon;
revoke execute on function public.mark_paid(uuid)                             from public, anon;
revoke execute on function public.delete_my_account()                         from public, anon;
revoke execute on function public.redeem_invite(text,text,text,boolean)       from public, anon;
revoke execute on function public.switch_view(text)                           from public, anon;
revoke execute on function public.is_admin_flag()                             from public, anon;
grant  execute on function public.accept_offer(uuid)                          to authenticated;
grant  execute on function public.close_offer(uuid)                           to authenticated;
grant  execute on function public.confirm_deal(uuid)                          to authenticated;
grant  execute on function public.mark_paid(uuid)                             to authenticated;
grant  execute on function public.delete_my_account()                         to authenticated;
grant  execute on function public.redeem_invite(text,text,text,boolean)       to authenticated;
grant  execute on function public.switch_view(text)                           to authenticated;
grant  execute on function public.is_admin_flag()                             to authenticated;

-- Trigger functions: nobody calls these directly (triggers still run them)
revoke execute on function public.guard_profile_role()   from public, anon, authenticated;
revoke execute on function public.guard_talent_status()  from public, anon, authenticated;
revoke execute on function public.media_post_expiry()    from public, anon, authenticated;
revoke execute on function public.media_post_keep()      from public, anon, authenticated;
revoke execute on function public.offer_to_chat()        from public, anon, authenticated;
revoke execute on function public.admin_actions_locked() from public, anon, authenticated;

-- Stay open to guests on purpose: check_invite (the sign-up screen asks for the code before the phone),
-- and is_admin / talent_visible / in_conversation (the read rules guests pass through when browsing).
