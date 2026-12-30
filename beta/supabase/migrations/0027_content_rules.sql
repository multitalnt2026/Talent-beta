-- 0027 Content rules (owner's decisions of 30.12.2026)
--   1. Every time limit in one place (content_rules): story 24 hours, reel 14 days.
--   2. Automatic deletion of the record AND its files: the content-cleanup server function deletes the files
--      through the Storage API (video, cover), then the record. Safe to run again or to stop midway.
--      A post with an open report is not deleted until the report is handled.
--   3. Before a post goes, its numbers (views, likes, comments; no viewer identity) are kept, so the talent's
--      totals don't drop.
--   4. Every way a file stops being used (talent deletes a post, admin removes a post, a catalog item is deleted,
--      a photo or avatar is replaced) queues the old files; the same function deletes them if nothing uses them.
--   5. Catalog: up to 5 items without "טאלנט פרו", enforced here (also for direct API calls and two adds at once).
--   6. "טאלנט פרו": subscriptions + payments tables ready for a payment provider; for now an admin marks it by hand,
--      every change in the admin log. Pro keeps up to 20 reels from expiring while it lasts.
--   7. When Pro ends: notices 7 days and 1 day before, then 1 grace day. After that: catalog items over 5 are
--      hidden (not deleted) and the talent picks which 5 stay; kept reels are hidden 30 days, then deleted; a reel
--      uploaded in the last 14 days before the end is hidden only 14 days after its upload; a paid promotion runs to
--      its end; renewing within 30 days brings everything back.
--   8. Admin site: cleanup runs (when, how much, space freed, failures) and the cost estimate.

-- ───────────── 1. Rules in one place ─────────────
create table if not exists public.content_rules (
  key   text primary key,
  value numeric not null,
  note  text not null
);
alter table public.content_rules enable row level security;
drop policy if exists "rules read" on public.content_rules;
create policy "rules read" on public.content_rules for select using (true);
revoke all on public.content_rules from anon, authenticated;
grant select on public.content_rules to anon, authenticated;
grant select on public.content_rules to service_role;

insert into public.content_rules(key, value, note) values
  ('story_hours',          24,   'סטורי נמחק אחרי'),
  ('reel_days',            14,   'רילס נמחק אחרי (ימים)'),
  ('catalog_free_limit',   5,    'פריטים בקטלוג בלי טאלנט פרו'),
  ('pro_keep_reels',       20,   'רילס שטאלנט פרו יכול לשמור'),
  ('pro_notice_days',      7,    'הודעה ראשונה לפני סוף פרו (ימים)'),
  ('pro_notice_last_days', 1,    'הודעה אחרונה לפני סוף פרו (ימים)'),
  ('pro_grace_days',       1,    'ימי חסד אחרי סוף פרו'),
  ('pro_hidden_days',      30,   'רילס שמורים מוסתרים ואז נמחקים (ימים)'),
  ('pro_recent_reel_days', 14,   'רילס שהועלה בימים האחרונים לפני הסוף מוסתר רק אחרי (ימים מההעלאה)'),
  ('cleanup_retry_minutes', 15,  'ניסיון חוזר למחיקה שנעצרה באמצע (דקות)'),
  ('quota_storage_gb',     100,  'אחסון כלול ב-Supabase Pro (GB)'),
  ('quota_egress_gb',      250,  'תעבורה כלולה ב-Supabase Pro בחודש (GB)'),
  ('price_storage_gb',     0.021,'מחיר GB אחסון מעבר לכלול ($ לחודש)'),
  ('price_egress_gb',      0.09, 'מחיר GB תעבורה מעבר לכלול ($)'),
  ('plan_fee_usd',         25,   'מחיר Supabase Pro ($ לחודש)'),
  ('quota_warn_pct',       80,   'אזהרה מאחוז מהכלול')
on conflict (key) do nothing;

create or replace function public.rule(p_key text) returns numeric
language sql stable security definer set search_path = public as $$
  select value from content_rules where key = p_key;
$$;
revoke execute on function public.rule(text) from public, anon, authenticated;
grant execute on function public.rule(text) to service_role;

-- the server sets how long a post stays, from the rules
create or replace function public.media_post_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.expires_at := now() + case when new.kind = 'story' then public.rule('story_hours') * interval '1 hour'
                                 else public.rule('reel_days') * interval '1 day' end;
  return new;
end $$;

-- ───────────── 2. טאלנט פרו: tables ready for a payment provider ─────────────
create table if not exists public.subscriptions (
  id          uuid primary key default gen_random_uuid(),
  talent_id   uuid not null references public.profiles(id) on delete cascade,
  plan        text not null default 'talent_pro' check (plan in ('talent_pro')),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  source      text not null default 'manual' check (source in ('manual', 'provider')),
  provider_ref text,
  note        text,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  canceled_at timestamptz,
  check (ends_at > starts_at)
);
create index if not exists subscriptions_talent on public.subscriptions(talent_id, ends_at);

create table if not exists public.subscription_payments (
  id              uuid primary key default gen_random_uuid(),
  talent_id       uuid not null references public.profiles(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  amount_nis      numeric(10,2) not null check (amount_nis > 0 and amount_nis < 100000),
  for_month       date not null check (for_month = date_trunc('month', for_month)::date),
  method          text not null default 'bit' check (method in ('bit', 'paybox', 'cash', 'transfer', 'provider', 'other')),
  provider_ref    text,
  note            text,
  recorded_by     uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists subscription_payments_talent on public.subscription_payments(talent_id, for_month);

alter table public.subscriptions enable row level security;
alter table public.subscription_payments enable row level security;
-- nobody reads or writes these directly; the functions below do (and a payment provider later, as the server)
revoke all on public.subscriptions, public.subscription_payments from anon, authenticated;
grant select, insert, update, delete on public.subscriptions, public.subscription_payments to service_role;

-- Pro right now (a running subscription)
create or replace function public.is_pro(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from subscriptions s where s.talent_id = p_user and s.canceled_at is null
                  and s.starts_at <= now() and s.ends_at > now());
$$;
-- when the last subscription ended (null if never or still running)
create or replace function public.pro_last_end(p_user uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when public.is_pro(p_user) then null
              else (select max(coalesce(least(s.canceled_at, s.ends_at), s.ends_at)) from subscriptions s
                     where s.talent_id = p_user and s.starts_at <= now()) end;
$$;
-- Pro, or in the grace day after it: the limits don't apply yet
create or replace function public.pro_effective(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_pro(p_user)
      or coalesce(public.pro_last_end(p_user) + public.rule('pro_grace_days') * interval '1 day' > now(), false);
$$;
revoke execute on function public.is_pro(uuid), public.pro_last_end(uuid), public.pro_effective(uuid) from public, anon, authenticated;
grant execute on function public.is_pro(uuid), public.pro_last_end(uuid), public.pro_effective(uuid) to service_role;
-- the read rules below ask it for every visitor (it only answers yes or no)
grant execute on function public.pro_effective(uuid) to anon, authenticated;

-- ───────────── 3. Hidden (not deleted) items and reels; Pro kept reels ─────────────
alter table public.catalog_items add column if not exists hidden_at timestamptz;
alter table public.catalog_items add column if not exists hidden_reason text;
alter table public.catalog_items drop constraint if exists catalog_items_hidden_reason_check;
alter table public.catalog_items add constraint catalog_items_hidden_reason_check check (hidden_reason is null or hidden_reason in ('pro_ended'));

alter table public.media_posts add column if not exists kept_at timestamptz;
alter table public.media_posts add column if not exists hidden_at timestamptz;
alter table public.media_posts add column if not exists hidden_reason text;
alter table public.media_posts add column if not exists cleanup_claimed_at timestamptz;
alter table public.media_posts drop constraint if exists media_posts_hidden_reason_check;
alter table public.media_posts add constraint media_posts_hidden_reason_check check (hidden_reason is null or hidden_reason in ('pro_ended'));

-- what others see: live, not hidden; a kept reel stays while its talent is Pro (or in the grace day)
drop policy if exists "media read" on public.media_posts;
create policy "media read" on public.media_posts for select using (
  public.talent_visible(talent_id) and (
    talent_id = auth.uid()
    or (hidden_at is null and (expires_at is null or expires_at > now()))
    or (hidden_at is null and kept_at is not null and public.pro_effective(talent_id))));
drop policy if exists "catalog read" on public.catalog_items;
create policy "catalog read" on public.catalog_items for select using (
  public.talent_visible(talent_id) and ((active and hidden_at is null) or talent_id = auth.uid()));

create or replace view public.post_cards with (security_invoker = on) as
select m.id, m.talent_id, m.kind, m.storage_path, m.media_type, m.caption, m.created_at, m.expires_at,
       c.display_name, c.avatar_url, c.headline, c.category_id, c.settlement, c.is_demo,
       (select count(*) from post_likes l where l.post_id = m.id)::int as like_count,
       (select count(*) from post_comments k where k.post_id = m.id)::int as comment_count,
       exists (select 1 from post_likes l where l.post_id = m.id and l.user_id = auth.uid()) as liked,
       m.cover_path, m.duration_ms, m.width, m.height
  from media_posts m join talent_cards c on c.id = m.talent_id
 where m.hidden_at is null
   and (m.expires_at > now() or (m.kept_at is not null and public.pro_effective(m.talent_id)));
grant select on public.post_cards to anon, authenticated;

-- the talent can't set these columns directly; only the functions below (or an admin)
create or replace function public.guard_content_flags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('talent.content_flags', true), '') = '1' or public.is_admin() then return new; end if;
  if tg_table_name = 'catalog_items' then
    if tg_op = 'INSERT' then new.hidden_at := null; new.hidden_reason := null;
    elsif new.hidden_at is distinct from old.hidden_at or new.hidden_reason is distinct from old.hidden_reason then
      raise exception 'hidden is fixed';
    end if;
  else
    if tg_op = 'INSERT' then new.kept_at := null; new.hidden_at := null; new.hidden_reason := null; new.cleanup_claimed_at := null;
    elsif new.kept_at is distinct from old.kept_at or new.hidden_at is distinct from old.hidden_at
       or new.hidden_reason is distinct from old.hidden_reason or new.cleanup_claimed_at is distinct from old.cleanup_claimed_at then
      raise exception 'hidden is fixed';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_content_flags() from public, anon, authenticated;
drop trigger if exists catalog_items_flags on public.catalog_items;
create trigger catalog_items_flags before insert or update on public.catalog_items
  for each row execute function public.guard_content_flags();
drop trigger if exists media_posts_flags on public.media_posts;
create trigger media_posts_flags before insert or update on public.media_posts
  for each row execute function public.guard_content_flags();

-- ───────────── 4. Catalog limit: 5 without Pro, also for two adds at the same moment ─────────────
create or replace function public.catalog_limit_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if new.hidden_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.hidden_at is null and old.talent_id = new.talent_id then return new; end if;
  -- one add at a time per talent: the second waits here, then counts the first
  perform 1 from talents where id = new.talent_id for update;
  if public.pro_effective(new.talent_id) then return new; end if;
  select count(*) into n from catalog_items where talent_id = new.talent_id and hidden_at is null and id <> new.id;
  if n >= public.rule('catalog_free_limit') then raise exception 'catalog limit'; end if;
  return new;
end $$;
revoke execute on function public.catalog_limit_check() from public, anon, authenticated;
drop trigger if exists catalog_items_limit on public.catalog_items;
create trigger catalog_items_limit before insert or update of hidden_at, talent_id on public.catalog_items
  for each row execute function public.catalog_limit_check();

-- ───────────── 5. What happens when Pro starts, ends and comes back (safe to run again) ─────────────
create or replace function public.pro_apply(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare last_end timestamptz; grace_end timestamptz; lim int := public.rule('catalog_free_limit');
begin
  perform set_config('talent.content_flags', '1', true);
  if public.pro_effective(p_user) then
    -- Pro again (renewed within the 30 days): everything comes back
    update catalog_items set hidden_at = null, hidden_reason = null where talent_id = p_user and hidden_reason = 'pro_ended';
    update media_posts set hidden_at = null, hidden_reason = null where talent_id = p_user and hidden_reason = 'pro_ended';
  else
    last_end := public.pro_last_end(p_user);
    if last_end is not null then
      grace_end := last_end + public.rule('pro_grace_days') * interval '1 day';
      -- items over the limit are hidden: the newest stay (the talent can pick others)
      update catalog_items set hidden_at = now(), hidden_reason = 'pro_ended'
       where talent_id = p_user and hidden_at is null
         and id not in (select id from catalog_items where talent_id = p_user and hidden_at is null
                         order by created_at desc, id limit lim);
      -- kept reels are hidden; one uploaded in the last 14 days before the end only 14 days after its upload
      update media_posts set hidden_at = now(), hidden_reason = 'pro_ended'
       where talent_id = p_user and kept_at is not null and hidden_at is null
         and now() >= greatest(grace_end, created_at + public.rule('pro_recent_reel_days') * interval '1 day');
    end if;
  end if;
  perform set_config('talent.content_flags', '', true);
end $$;
revoke execute on function public.pro_apply(uuid) from public, anon, authenticated;
grant execute on function public.pro_apply(uuid) to service_role;

-- every talent with a Pro history, kept reels or hidden things
create or replace function public.pro_apply_all() returns int
language plpgsql security definer set search_path = public as $$
declare u uuid; n int := 0;
begin
  for u in select distinct talent_id from subscriptions
           union select distinct talent_id from media_posts where kept_at is not null or hidden_reason is not null
           union select distinct talent_id from catalog_items where hidden_reason is not null loop
    perform public.pro_apply(u); n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.pro_apply_all() from public, anon, authenticated;
grant execute on function public.pro_apply_all() to service_role;

-- the talent's Pro card: status, notices, limits, what is hidden
create or replace function public.my_pro() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); ends timestamptz; last_end timestamptz; d numeric;
begin
  if u is null then raise exception 'not signed in'; end if;
  select max(ends_at) into ends from subscriptions where talent_id = u and canceled_at is null and starts_at <= now() and ends_at > now();
  last_end := public.pro_last_end(u);
  d := extract(epoch from (ends - now())) / 86400;
  return jsonb_build_object(
    'pro', ends is not null,
    'ends_at', ends,
    'in_grace', ends is null and public.pro_effective(u),
    'grace_until', case when ends is null and last_end is not null then last_end + public.rule('pro_grace_days') * interval '1 day' end,
    'restore_until', case when ends is null and last_end is not null then last_end + public.rule('pro_hidden_days') * interval '1 day' end,
    'notice', case when ends is null then null
                   when d <= public.rule('pro_notice_last_days') then 'last'
                   when d <= public.rule('pro_notice_days') then 'soon' end,
    'catalog_used', (select count(*) from catalog_items where talent_id = u and hidden_at is null),
    'catalog_limit', case when public.pro_effective(u) then null else public.rule('catalog_free_limit') end,
    'catalog_free_limit', public.rule('catalog_free_limit'),
    'catalog_hidden', (select count(*) from catalog_items where talent_id = u and hidden_at is not null),
    'kept_reels', (select count(*) from media_posts where talent_id = u and kept_at is not null and hidden_at is null),
    'keep_limit', public.rule('pro_keep_reels'),
    'reels_hidden', (select count(*) from media_posts where talent_id = u and hidden_at is not null),
    'reel_days', public.rule('reel_days'),
    'story_hours', public.rule('story_hours'));
end $$;
revoke execute on function public.my_pro() from public, anon;
grant execute on function public.my_pro() to authenticated;

-- Pro: keep a reel from expiring (up to 20), or let it go
create or replace function public.keep_reel(p_post uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); m media_posts;
begin
  if u is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(hashtext('keep:' || u::text));
  select * into m from media_posts where id = p_post and talent_id = u and kind = 'reel';
  if m.id is null then raise exception 'pick one of your reels'; end if;
  if p_keep then
    if not public.is_pro(u) then raise exception 'pro only'; end if;
    if m.hidden_at is not null or (m.expires_at <= now() and m.kept_at is null) then raise exception 'pick one of your reels'; end if;
    if m.kept_at is null and (select count(*) from media_posts where talent_id = u and kept_at is not null and hidden_at is null)
                             >= public.rule('pro_keep_reels') then
      raise exception 'keep limit';
    end if;
  end if;
  perform set_config('talent.content_flags', '1', true);
  update media_posts set kept_at = case when p_keep then coalesce(kept_at, now()) end where id = p_post;
  perform set_config('talent.content_flags', '', true);
end $$;
revoke execute on function public.keep_reel(uuid, boolean) from public, anon;
grant execute on function public.keep_reel(uuid, boolean) to authenticated;

-- after Pro: the talent picks which items stay (up to 5); the rest are hidden, not deleted
create or replace function public.choose_catalog_items(p_keep uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not signed in'; end if;
  if public.pro_effective(u) then raise exception 'not needed'; end if;
  if coalesce(cardinality(p_keep), 0) > public.rule('catalog_free_limit') then raise exception 'catalog limit'; end if;
  perform 1 from talents where id = u for update;
  perform set_config('talent.content_flags', '1', true);
  update catalog_items set hidden_at = now(), hidden_reason = 'pro_ended'
   where talent_id = u and hidden_at is null and not (id = any(coalesce(p_keep, '{}')));
  update catalog_items set hidden_at = null, hidden_reason = null
   where talent_id = u and hidden_at is not null and id = any(coalesce(p_keep, '{}'));
  perform set_config('talent.content_flags', '', true);
end $$;
revoke execute on function public.choose_catalog_items(uuid[]) from public, anon;
grant execute on function public.choose_catalog_items(uuid[]) to authenticated;

-- ───────────── 6. Admin: mark Pro by hand, log payments, see who pays ─────────────
create or replace function public.admin_pro_grant(p_talent uuid, p_until date, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid; start_at timestamptz; until_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if not exists (select 1 from talents where id = p_talent) then raise exception 'talents only'; end if;
  -- the end of that day, Israel time
  until_at := ((p_until + 1)::timestamp at time zone 'Asia/Jerusalem');
  select greatest(now(), coalesce(max(ends_at), now())) into start_at from subscriptions
   where talent_id = p_talent and canceled_at is null and ends_at > now();
  if until_at <= start_at then raise exception 'end must be later'; end if;
  insert into subscriptions(talent_id, starts_at, ends_at, source, note, created_by)
  values (p_talent, start_at, until_at, 'manual', nullif(trim(coalesce(p_note, '')), ''), auth.uid()) returning id into sid;
  perform public.pro_apply(p_talent);
  perform public.admin_log('pro_granted', 'profile', p_talent, 'עד ' || to_char(p_until, 'DD.MM.YYYY') || coalesce(' · ' || nullif(trim(p_note), ''), ''));
  return sid;
end $$;

create or replace function public.admin_pro_end(p_talent uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  update subscriptions set canceled_at = now() where talent_id = p_talent and canceled_at is null and ends_at > now();
  delete from subscriptions where talent_id = p_talent and starts_at > now();
  perform public.pro_apply(p_talent);
  perform public.admin_log('pro_ended', 'profile', p_talent, nullif(trim(coalesce(p_note, '')), ''));
end $$;

create or replace function public.admin_pro_payment(p_talent uuid, p_amount numeric, p_month date, p_method text, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid; sid uuid;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if not exists (select 1 from talents where id = p_talent) then raise exception 'talents only'; end if;
  select id into sid from subscriptions where talent_id = p_talent and canceled_at is null
     and starts_at <= (date_trunc('month', p_month) + interval '1 month') and ends_at > date_trunc('month', p_month)
   order by ends_at desc limit 1;
  insert into subscription_payments(talent_id, subscription_id, amount_nis, for_month, method, note, recorded_by)
  values (p_talent, sid, p_amount, date_trunc('month', p_month)::date, coalesce(p_method, 'bit'), nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  returning id into pid;
  perform public.admin_log('pro_payment', 'profile', p_talent, p_amount || ' ₪ · ' || to_char(p_month, 'MM.YYYY') || ' · ' || coalesce(p_method, 'bit'));
  return pid;
end $$;

-- who pays now, how many months in a row, how much in total, and who paid and stopped
create or replace function public.admin_pro_list()
returns table (talent_id uuid, name text, pro boolean, ends_at timestamptz, last_end timestamptz,
               months_in_row int, months_paid int, total_nis numeric, last_month date, state text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  with who as (select distinct s.talent_id from subscriptions s union select distinct p.talent_id from subscription_payments p),
  pay as (select p.talent_id, p.for_month, sum(p.amount_nis) amt from subscription_payments p group by 1, 2),
  -- months in a row: the run of paid months that ends at the latest paid month
  runs as (select pay.talent_id, pay.for_month,
                  (pay.for_month - (row_number() over (partition by pay.talent_id order by pay.for_month))::int * interval '1 month')::date grp
             from pay),
  last_run as (select r.talent_id, count(*)::int n from runs r
                where r.grp = (select r2.grp from runs r2 where r2.talent_id = r.talent_id order by r2.for_month desc limit 1)
                group by 1)
  select w.talent_id, pr.display_name,
         public.is_pro(w.talent_id),
         (select max(s.ends_at) from subscriptions s where s.talent_id = w.talent_id and s.canceled_at is null and s.ends_at > now()),
         public.pro_last_end(w.talent_id),
         coalesce(lr.n, 0),
         (select count(*)::int from pay where pay.talent_id = w.talent_id),
         coalesce((select sum(pay.amt) from pay where pay.talent_id = w.talent_id), 0),
         (select max(pay.for_month) from pay where pay.talent_id = w.talent_id),
         case when public.is_pro(w.talent_id) then 'paying'
              when exists (select 1 from pay where pay.talent_id = w.talent_id) then 'stopped'
              else 'never' end
    from who w join profiles pr on pr.id = w.talent_id
    left join last_run lr on lr.talent_id = w.talent_id
   order by public.is_pro(w.talent_id) desc, pr.display_name;
end $$;

revoke execute on function public.admin_pro_grant(uuid, date, text), public.admin_pro_end(uuid, text),
  public.admin_pro_payment(uuid, numeric, date, text, text), public.admin_pro_list() from public, anon;
grant execute on function public.admin_pro_grant(uuid, date, text), public.admin_pro_end(uuid, text),
  public.admin_pro_payment(uuid, numeric, date, text, text), public.admin_pro_list() to authenticated;

-- ───────────── 7. Numbers that stay after a post goes (no viewer identity) ─────────────
create table if not exists public.post_archive (
  post_id     uuid primary key,
  talent_id   uuid not null references public.profiles(id) on delete cascade,
  kind        text not null,
  created_at  timestamptz,
  removed_at  timestamptz not null default now(),
  views       int not null default 0,
  likes       int not null default 0,
  comments    int not null default 0,
  size_bytes  bigint
);
create table if not exists public.post_archive_days (
  talent_id uuid not null references public.profiles(id) on delete cascade,
  day       date not null,
  views     int not null default 0,
  primary key (talent_id, day)
);
alter table public.post_archive enable row level security;
alter table public.post_archive_days enable row level security;
revoke all on public.post_archive, public.post_archive_days from anon, authenticated;
grant select on public.post_archive, public.post_archive_days to service_role;

create or replace function public.archive_post_counts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- the whole account is being deleted: nothing to keep
  if not exists (select 1 from profiles where id = old.talent_id) then return old; end if;
  insert into post_archive(post_id, talent_id, kind, created_at, views, likes, comments, size_bytes)
  values (old.id, old.talent_id, old.kind, old.created_at,
          (select count(*) from talent_views v where v.post_id = old.id),
          (select count(*) from post_likes l where l.post_id = old.id),
          (select count(*) from post_comments c where c.post_id = old.id and c.user_id <> old.talent_id),
          old.size_bytes)
  on conflict (post_id) do nothing;
  insert into post_archive_days(talent_id, day, views)
  select old.talent_id, v.day, count(*) from talent_views v where v.post_id = old.id group by v.day
  on conflict (talent_id, day) do update set views = post_archive_days.views + excluded.views;
  return old;
end $$;
revoke execute on function public.archive_post_counts() from public, anon, authenticated;
drop trigger if exists media_posts_archive on public.media_posts;
create trigger media_posts_archive before delete on public.media_posts
  for each row execute function public.archive_post_counts();

-- the talent's own numbers, including posts that are gone
create or replace function public.my_talent_stats() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select auth.uid() as id), since as (select (now() at time zone 'Asia/Jerusalem')::date - 30 as d)
  select jsonb_build_object(
    'page_views',  (select count(*) from talent_views v, me where v.talent_id = me.id and v.post_id is null),
    'page_views_30', (select count(*) from talent_views v, me, since where v.talent_id = me.id and v.post_id is null and v.day > since.d),
    'reel_views',  (select count(*) from talent_views v, me where v.talent_id = me.id and v.post_id is not null)
                 + (select coalesce(sum(a.views), 0) from post_archive a, me where a.talent_id = me.id),
    'reel_views_30', (select count(*) from talent_views v, me, since where v.talent_id = me.id and v.post_id is not null and v.day > since.d)
                 + (select coalesce(sum(a.views), 0) from post_archive_days a, me, since where a.talent_id = me.id and a.day > since.d),
    'likes',       (select count(*) from likes l, me where l.talent_id = me.id),
    'saves',       (select count(*) from saves s, me where s.talent_id = me.id),
    'post_likes',  (select count(*) from post_likes pl join media_posts p on p.id = pl.post_id, me where p.talent_id = me.id)
                 + (select coalesce(sum(a.likes), 0) from post_archive a, me where a.talent_id = me.id),
    'comments',    (select count(*) from post_comments c join media_posts p on p.id = c.post_id, me where p.talent_id = me.id and c.user_id <> me.id)
                 + (select coalesce(sum(a.comments), 0) from post_archive a, me where a.talent_id = me.id),
    'inquiries',   (select count(*) from conversations c, me where c.talent_id = me.id),
    'deals_done',  (select count(*) from deals d, me where d.talent_id = me.id and d.talent_done_at is not null and d.scout_received_at is not null))
  from me where me.id is not null;
$$;
revoke execute on function public.my_talent_stats() from public, anon;
grant execute on function public.my_talent_stats() to authenticated;

-- ───────────── 8. Files that stopped being used wait here; the cleanup function deletes them ─────────────
create table if not exists public.storage_trash (
  id         bigserial primary key,
  bucket     text not null,
  path       text not null,
  reason     text not null,
  queued_at  timestamptz not null default now(),
  claimed_at timestamptz,
  tries      int not null default 0,
  last_error text,
  unique (bucket, path)
);
alter table public.storage_trash enable row level security;
revoke all on public.storage_trash from anon, authenticated;
revoke all on sequence public.storage_trash_id_seq from anon, authenticated;
grant select on public.storage_trash to service_role;

-- a stored path, or the path inside a full public URL of the media bucket (old avatars)
create or replace function public.media_path_of(p text) returns text
language sql immutable as $$
  select case when p is null or p = '' then null
              when p ~ '^https?://' then nullif(substring(p from '/storage/v1/object/public/media/([^?#]+)'), '')
              else p end;
$$;

create or replace function public.trash_file(p_bucket text, p_path text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_path is null or p_path = '' or coalesce(current_setting('talent.files_gone', true), '') = '1' then return; end if;
  insert into storage_trash(bucket, path, reason) values (p_bucket, p_path, p_reason)
  on conflict (bucket, path) do update set queued_at = now(), reason = excluded.reason, claimed_at = null;
end $$;
revoke execute on function public.trash_file(text, text, text) from public, anon, authenticated;

create or replace function public.trash_old_files() returns trigger
language plpgsql security definer set search_path = public as $$
declare p text;
begin
  if tg_table_name = 'media_posts' then
    perform public.trash_file('media', old.storage_path, 'post');
    perform public.trash_file('media', old.cover_path, 'post');
    -- the cover is also named <post>-c.jpg next to the video
    perform public.trash_file('media', regexp_replace(old.storage_path, '\.[A-Za-z0-9]+$', '-c.jpg'), 'post');
  elsif tg_table_name = 'catalog_items' then
    for p in select unnest(old.photos) except select unnest(case when tg_op = 'UPDATE' then new.photos else '{}'::text[] end) loop
      perform public.trash_file('media', public.media_path_of(p), 'catalog');
    end loop;
  elsif tg_table_name = 'profiles' then
    if public.media_path_of(old.avatar_url) is distinct from public.media_path_of(new.avatar_url) then
      perform public.trash_file('media', public.media_path_of(old.avatar_url), 'avatar');
    end if;
  elsif tg_table_name = 'talents' then
    for p in select e->>'path' from jsonb_array_elements(coalesce(old.media, '[]')) e
             except select e->>'path' from jsonb_array_elements(coalesce(new.media, '[]')) e loop
      perform public.trash_file('media', public.media_path_of(p), 'profile');
    end loop;
  end if;
  return null;
end $$;
revoke execute on function public.trash_old_files() from public, anon, authenticated;
drop trigger if exists media_posts_trash on public.media_posts;
create trigger media_posts_trash after delete on public.media_posts for each row execute function public.trash_old_files();
drop trigger if exists catalog_items_trash on public.catalog_items;
create trigger catalog_items_trash after delete or update of photos on public.catalog_items for each row execute function public.trash_old_files();
drop trigger if exists profiles_avatar_trash on public.profiles;
create trigger profiles_avatar_trash after update of avatar_url on public.profiles for each row execute function public.trash_old_files();
drop trigger if exists talents_media_trash on public.talents;
create trigger talents_media_trash after update of media on public.talents for each row execute function public.trash_old_files();

-- is a file still used anywhere? (then it is never deleted)
create or replace function public.file_in_use(p_bucket text, p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_bucket
    when 'media' then
         exists (select 1 from media_posts where storage_path = p_path or cover_path = p_path
                                              or regexp_replace(storage_path, '\.[A-Za-z0-9]+$', '-c.jpg') = p_path)
      or exists (select 1 from catalog_items where p_path = any(photos))
      or exists (select 1 from profiles where public.media_path_of(avatar_url) = p_path)
      or exists (select 1 from talents t, jsonb_array_elements(coalesce(t.media, '[]')) e where e->>'path' = p_path)
    when 'chat' then exists (select 1 from messages where media_path = p_path)
    else false end;
$$;
revoke execute on function public.file_in_use(text, text) from public, anon, authenticated;
grant execute on function public.file_in_use(text, text) to service_role;

-- ───────────── 9. Cleanup runs (the content-cleanup function calls these as the server) ─────────────
create table if not exists public.cleanup_runs (
  id            bigserial primary key,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  dry_run       boolean not null default false,
  started_by    text not null default 'schedule',
  posts_deleted int not null default 0,
  files_deleted int not null default 0,
  bytes_freed   bigint not null default 0,
  failures      jsonb not null default '[]',
  details       jsonb
);
alter table public.cleanup_runs enable row level security;
revoke all on public.cleanup_runs from anon, authenticated;
revoke all on sequence public.cleanup_runs_id_seq from anon, authenticated;
grant select on public.cleanup_runs to service_role;

-- a post is due when its time is up, nothing keeps it, and no open report is waiting on it
create or replace function public.post_due(m media_posts) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from reports r where r.target_type = 'media' and r.target_id = m.id and r.status = 'open')
     and case when m.kept_at is null then m.expires_at <= now()
              when public.pro_effective(m.talent_id) then false
              else m.hidden_at is not null and m.hidden_at <= now() - public.rule('pro_hidden_days') * interval '1 day' end;
$$;
revoke execute on function public.post_due(media_posts) from public, anon, authenticated;

create or replace function public.cleanup_begin(p_dry boolean, p_by text) returns bigint
language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  if not p_dry then perform public.pro_apply_all(); end if;
  insert into cleanup_runs(dry_run, started_by) values (coalesce(p_dry, true), coalesce(p_by, 'schedule')) returning id into rid;
  return rid;
end $$;

-- hands out due posts; two runs at once never get the same post; a post stuck midway comes back after 15 minutes
create or replace function public.cleanup_claim(p_run bigint, p_limit int)
returns table (post_id uuid, talent_id uuid, kind text, paths text[], size_bytes bigint, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare dry boolean;
begin
  select dry_run into dry from cleanup_runs where id = p_run and finished_at is null;
  if dry is null then raise exception 'no such run'; end if;
  perform set_config('talent.content_flags', '1', true);
  return query
  with due as (
    select m.id from media_posts m
     where public.post_due(m)
       and (dry or m.cleanup_claimed_at is null or m.cleanup_claimed_at < now() - public.rule('cleanup_retry_minutes') * interval '1 minute')
     order by m.expires_at
     limit least(greatest(coalesce(p_limit, 20), 1), 200)
     for update skip locked),
  marked as (
    update media_posts m set cleanup_claimed_at = now()
      from due where m.id = due.id and not dry
    returning m.id)
  select m.id, m.talent_id, m.kind,
         array_remove(array[m.storage_path, m.cover_path, regexp_replace(m.storage_path, '\.[A-Za-z0-9]+$', '-c.jpg')], null),
         m.size_bytes, m.expires_at
    from media_posts m where m.id in (select id from due);
  perform set_config('talent.content_flags', '', true);
end $$;

-- the files are gone: the record goes (its numbers are kept by the trigger); or note why it failed
create or replace function public.cleanup_post_done(p_run bigint, p_post uuid, p_ok boolean, p_files int, p_bytes bigint, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_ok then
    perform set_config('talent.files_gone', '1', true);
    delete from media_posts where id = p_post;
    perform set_config('talent.files_gone', '', true);
    update cleanup_runs set posts_deleted = posts_deleted + 1, files_deleted = files_deleted + coalesce(p_files, 0),
                            bytes_freed = bytes_freed + coalesce(p_bytes, 0) where id = p_run;
  else
    update cleanup_runs set failures = failures || jsonb_build_array(jsonb_build_object('post', p_post, 'error', left(coalesce(p_error, ''), 200)))
     where id = p_run;
  end if;
end $$;

-- files waiting in the trash that nothing uses any more (ones still used are taken off the list)
create or replace function public.cleanup_trash_claim(p_run bigint, p_limit int)
returns table (id bigint, bucket text, path text, reason text)
language plpgsql security definer set search_path = public as $$
declare dry boolean;
begin
  select dry_run into dry from cleanup_runs r where r.id = p_run and finished_at is null;
  if dry is null then raise exception 'no such run'; end if;
  if not dry then
    delete from storage_trash t where public.file_in_use(t.bucket, t.path);
  end if;
  return query
  with c as (
    select t.id from storage_trash t
     where t.tries < 10 and not public.file_in_use(t.bucket, t.path)
       and (dry or t.claimed_at is null or t.claimed_at < now() - public.rule('cleanup_retry_minutes') * interval '1 minute')
     order by t.queued_at limit least(greatest(coalesce(p_limit, 50), 1), 500)
     for update skip locked),
  marked as (update storage_trash t set claimed_at = now(), tries = t.tries + 1 from c where t.id = c.id and not dry returning t.id)
  select t.id, t.bucket, t.path, t.reason from storage_trash t where t.id in (select c.id from c);
end $$;

create or replace function public.cleanup_trash_done(p_run bigint, p_id bigint, p_ok boolean, p_bytes bigint, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_ok then
    delete from storage_trash where id = p_id;
    update cleanup_runs set files_deleted = files_deleted + 1, bytes_freed = bytes_freed + coalesce(p_bytes, 0) where id = p_run;
  else
    update storage_trash set last_error = left(coalesce(p_error, ''), 200), claimed_at = null where id = p_id;
    update cleanup_runs set failures = failures || jsonb_build_array(jsonb_build_object('file', p_id, 'error', left(coalesce(p_error, ''), 200)))
     where id = p_run;
  end if;
end $$;

create or replace function public.cleanup_end(p_run bigint, p_details jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update cleanup_runs set finished_at = now(), details = p_details where id = p_run and finished_at is null;
end $$;

-- files in storage that no table uses (item 6: listed for the owner, deleted only after approval)
create or replace function public.cleanup_orphans()
returns table (bucket text, path text, size_bytes bigint, created_at timestamptz, reason text)
language sql stable security definer set search_path = public, storage as $$
  select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, 0), o.created_at,
         case when o.bucket_id = 'incoming' then 'incoming' else 'unused' end
    from storage.objects o
   where (o.bucket_id = 'incoming' and o.created_at < now() - interval '1 day')
      or (o.bucket_id in ('media', 'chat') and not public.file_in_use(o.bucket_id, o.name))
   order by o.bucket_id, o.created_at;
$$;

-- the owner approved these: queue them, only if they are still unused
create or replace function public.cleanup_queue_orphans(p_paths jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; x jsonb;
begin
  for x in select * from jsonb_array_elements(coalesce(p_paths, '[]')) loop
    if exists (select 1 from public.cleanup_orphans() o where o.bucket = x->>'bucket' and o.path = x->>'path') then
      perform public.trash_file(x->>'bucket', x->>'path', 'orphan'); n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- the schedule's key: made here, never leaves the database except to the cleanup function
create table if not exists public.cleanup_key (
  id    int primary key default 1 check (id = 1),
  token text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  functions_url text
);
alter table public.cleanup_key enable row level security;
revoke all on public.cleanup_key from anon, authenticated;
insert into public.cleanup_key(id) values (1) on conflict (id) do nothing;

create or replace function public.cleanup_key_ok(p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(length(p_token) = 64 and p_token = (select token from cleanup_key where id = 1), false);
$$;

revoke execute on function public.cleanup_begin(boolean, text), public.cleanup_claim(bigint, int),
  public.cleanup_post_done(bigint, uuid, boolean, int, bigint, text), public.cleanup_trash_claim(bigint, int),
  public.cleanup_trash_done(bigint, bigint, boolean, bigint, text), public.cleanup_end(bigint, jsonb),
  public.cleanup_orphans(), public.cleanup_queue_orphans(jsonb), public.cleanup_key_ok(text) from public, anon, authenticated;
grant execute on function public.cleanup_begin(boolean, text), public.cleanup_claim(bigint, int),
  public.cleanup_post_done(bigint, uuid, boolean, int, bigint, text), public.cleanup_trash_claim(bigint, int),
  public.cleanup_trash_done(bigint, bigint, boolean, bigint, text), public.cleanup_end(bigint, jsonb),
  public.cleanup_orphans(), public.cleanup_queue_orphans(jsonb), public.cleanup_key_ok(text) to service_role;

-- the daily schedule (pg_cron) calls the function with the key; the URL is set once per project:
--   update public.cleanup_key set functions_url = 'https://<ref>.supabase.co/functions/v1/' where id = 1;
create extension if not exists pg_net;
create extension if not exists pg_cron;
create or replace function public.cleanup_kick() returns bigint
language plpgsql security definer set search_path = public as $$
declare k cleanup_key;
begin
  select * into k from cleanup_key where id = 1;
  if k.functions_url is null then return null; end if;
  return net.http_post(url := k.functions_url || 'content-cleanup',
                       body := jsonb_build_object('mode', 'run'),
                       headers := jsonb_build_object('content-type', 'application/json', 'x-cleanup-key', k.token),
                       timeout_milliseconds := 120000);
end $$;
revoke execute on function public.cleanup_kick() from public, anon, authenticated;
-- every night at 03:40 Israel time (00:40 UTC in winter); a run that fails is picked up the next night
select cron.unschedule(jobid) from cron.job where jobname = 'content-cleanup';
select cron.schedule('content-cleanup', '40 0 * * *', 'select public.cleanup_kick()');

-- ───────────── 10. Admin site: runs, what is due now, and the cost estimate ─────────────
create or replace function public.admin_cleanup_runs()
returns table (id bigint, started_at timestamptz, finished_at timestamptz, dry_run boolean, started_by text,
               posts_deleted int, files_deleted int, bytes_freed bigint, failures jsonb, details jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query select r.id, r.started_at, r.finished_at, r.dry_run, r.started_by, r.posts_deleted, r.files_deleted,
                      r.bytes_freed, r.failures, r.details
                 from cleanup_runs r order by r.id desc limit 30;
end $$;

create or replace function public.admin_cleanup_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return jsonb_build_object(
    'due_posts', (select count(*) from media_posts m where public.post_due(m)),
    'paused_by_report', (select count(*) from media_posts m where m.expires_at <= now() and m.kept_at is null
                          and exists (select 1 from reports r where r.target_type = 'media' and r.target_id = m.id and r.status = 'open')),
    'trash_files', (select count(*) from storage_trash),
    'trash_stuck', (select count(*) from storage_trash where tries >= 10),
    'scheduled', exists (select 1 from cron.job where jobname = 'content-cleanup'),
    'schedule_ready', (select functions_url is not null from cleanup_key where id = 1),
    'last_run', (select to_jsonb(r) - 'details' from cleanup_runs r where not r.dry_run order by r.id desc limit 1));
end $$;

-- storage is measured exactly; traffic is estimated from views × file size (last 30 days)
create or replace function public.admin_costs() returns jsonb
language plpgsql stable security definer set search_path = public, storage as $$
declare st jsonb; stor numeric; egress numeric; gb numeric := 1024.0 * 1024 * 1024; pct numeric := public.rule('quota_warn_pct');
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  select coalesce(jsonb_object_agg(b, jsonb_build_object('files', n, 'bytes', s)), '{}'), coalesce(sum(s), 0)
    into st, stor
    from (select o.bucket_id b, count(*) n, sum(coalesce((o.metadata->>'size')::bigint, 0)) s from storage.objects o group by 1) x;
  -- a reel view loads the video once (and its cover); a page view loads the talent's photos
  select coalesce((select sum(coalesce(m.size_bytes, 0)) from talent_views v join media_posts m on m.id = v.post_id
                    where v.day > current_date - 30), 0)
       + coalesce((select sum(ph.bytes) from talent_views v
                     join lateral (select sum(coalesce((o.metadata->>'size')::bigint, 0)) bytes
                                     from talents t, jsonb_array_elements(coalesce(t.media, '[]')) e, storage.objects o
                                    where t.id = v.talent_id and o.bucket_id = 'media' and o.name = e->>'path') ph on true
                    where v.post_id is null and v.day > current_date - 30), 0)
    into egress;
  return jsonb_build_object(
    'buckets', st,
    'storage_gb', round(stor / gb, 3),
    'egress_gb_30d_estimate', round(egress / gb, 3),
    'quota_storage_gb', public.rule('quota_storage_gb'),
    'quota_egress_gb', public.rule('quota_egress_gb'),
    'plan_fee_usd', public.rule('plan_fee_usd'),
    'extra_storage_usd', round(greatest(stor / gb - public.rule('quota_storage_gb'), 0) * public.rule('price_storage_gb'), 2),
    'extra_egress_usd', round(greatest(egress / gb - public.rule('quota_egress_gb'), 0) * public.rule('price_egress_gb'), 2),
    'warn_storage', stor / gb >= public.rule('quota_storage_gb') * pct / 100,
    'warn_egress', egress / gb >= public.rule('quota_egress_gb') * pct / 100,
    'measured_at', now());
end $$;

revoke execute on function public.admin_cleanup_runs(), public.admin_cleanup_status(), public.admin_costs() from public, anon;
grant execute on function public.admin_cleanup_runs(), public.admin_cleanup_status(), public.admin_costs() to authenticated;

-- the admin site's "remove post" still answers with the main path; the files now go through the trash
