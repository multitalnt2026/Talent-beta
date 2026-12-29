-- 0022 (29.12.2026): sign-up needs an account opened with a phone number.
-- Once e-mail is switched on in Supabase Auth, anyone could open an account with an e-mail address only.
-- Those accounts may still sign in, but they can't become a scout or a talent: no profile without a phone.
-- Same bodies as 0018 (register_scout) and 0020 (register_talent), plus one line each.
create or replace function public.has_phone() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from auth.users where id = auth.uid() and coalesce(phone, '') <> '' and deleted_at is null);
$$;
revoke execute on function public.has_phone() from public, anon, authenticated;

create or replace function public.register_scout(p_name text, p_settlement text, p_birth_date date,
                                                 p_interests text[], p_marketing boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not public.has_phone() then raise exception 'phone needed'; end if;
  if exists (select 1 from profiles where id = auth.uid()) then
    return (select role from profiles where id = auth.uid());
  end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 40 then raise exception 'name needed'; end if;
  if length(trim(coalesce(p_settlement, ''))) < 2 then raise exception 'settlement needed'; end if;
  perform public.check_birth(p_birth_date);
  select count(distinct x) into n from unnest(coalesce(p_interests, '{}')) x where x in (select id from categories);
  if n < 3 then raise exception 'three interests'; end if;
  insert into profiles(id, role, display_name, settlement, marketing_consent, access, terms_at)
       values (auth.uid(), 'scout', trim(p_name), trim(p_settlement), coalesce(p_marketing, false), 'pending', now());
  insert into user_birthdates(user_id, birth_date) values (auth.uid(), p_birth_date) on conflict (user_id) do nothing;
  -- the birth year is no longer kept here: the full date lives in user_birthdates
  insert into scout_details(id, birth_year, interests) values (auth.uid(), null, p_interests);
  return 'scout';
end $$;
revoke execute on function public.register_scout(text,text,date,text[],boolean) from public, anon;
grant execute on function public.register_scout(text,text,date,text[],boolean) to authenticated;

create or replace function public.register_talent(p_code text, p_name text, p_settlement text, p_marketing boolean,
                                                  p_employees int, p_declared boolean, p_birth_date date)
returns text language plpgsql security definer set search_path = public as $$
declare r text; a int; i invites; u uuid := auth.uid();
begin
  if u is null then raise exception 'not signed in'; end if;
  if not public.has_phone() then raise exception 'phone needed'; end if;
  if exists (select 1 from profiles where id = u) then
    return (select role from profiles where id = u);
  end if;
  if public.rate_wait('invite', u::text, 5, interval '1 hour') > 0 then raise exception 'too many attempts'; end if;
  select * into i from invites where code = upper(trim(coalesce(p_code, '')))
     and uses < max_uses and (expires_at is null or expires_at > now());
  if i.code is null then perform public.rate_hit('invite', u::text, u); return null; end if;
  a := public.check_birth(p_birth_date);
  if i.admin and a < 18 then raise exception 'admins must be 18'; end if;
  if i.role = 'talent' and not i.admin then
    if p_employees is null or p_employees > 2 or p_employees < 0 then raise exception 'private only'; end if;
    if not coalesce(p_declared, false) then raise exception 'declaration needed'; end if;
  end if;
  r := public.redeem_invite(p_code, p_name, p_settlement, p_marketing);
  insert into user_birthdates(user_id, birth_date) values (u, p_birth_date) on conflict (user_id) do nothing;
  perform set_config('talent.signup', '1', true);
  update profiles set terms_at = coalesce(terms_at, now()) where id = u;
  if r = 'talent' then
    update talents set employees = p_employees, declared_at = coalesce(declared_at, now()) where id = u;
  end if;
  perform set_config('talent.signup', '', true);
  return r;
end $$;
revoke execute on function public.register_talent(text, text, text, boolean, int, boolean, date) from public, anon;
grant execute on function public.register_talent(text, text, text, boolean, int, boolean, date) to authenticated;
