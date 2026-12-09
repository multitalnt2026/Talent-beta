-- 0011: tokens (beta). Same rules as the prototype, with the owner's decisions of 9.12.2026.
--
-- When a deal is done (the talent confirmed the service AND the scout confirmed receipt):
--   talent: 1 token per ₪20 of the deal, rounded up, at least 3 and at most 25.
--   scout:  1 token.
--   repeat customer (the same talent and scout finished another deal in the last 60 days): both get double.
--   only 5 deals a month between the same talent and scout earn tokens (against made-up deals).
-- A scout who writes a review gets 1 more token.
-- Talent tokens expire after 6 months and are spent in the feature store (each feature: see token_features).
-- Scout tokens are never spent and don't expire: they rank the scout and give the badges
--   "סקאוטר מקצוען" (10+) and "סקאוטר מוביל" (30+).
-- Everything is written by the server; nobody can add tokens from the app.

alter table public.token_ledger add column if not exists kind         text;
alter table public.token_ledger add column if not exists deal_id      uuid references public.deals(id) on delete set null;
alter table public.token_ledger add column if not exists review_id    uuid;
alter table public.token_ledger add column if not exists counterpart  uuid references public.profiles(id) on delete set null;
alter table public.token_ledger add column if not exists feature_id   uuid;
alter table public.token_ledger add column if not exists expires_at   timestamptz;
update public.token_ledger set kind = 'admin' where kind is null;
alter table public.token_ledger alter column kind set not null;
alter table public.token_ledger drop constraint if exists token_ledger_kind_check;
alter table public.token_ledger add constraint token_ledger_kind_check
  check (kind in ('talent_deal','scout_deal','scout_review','spend','admin'));
create unique index if not exists token_ledger_once_deal   on public.token_ledger(deal_id, kind) where deal_id is not null;
create unique index if not exists token_ledger_once_review on public.token_ledger(review_id) where review_id is not null;
create index if not exists token_ledger_user on public.token_ledger(user_id, created_at desc);

-- no writes from the app at all (the old "admins may insert" rule goes too: admins use the functions)
drop policy if exists "tokens admin" on public.token_ledger;
revoke insert, update, delete on public.token_ledger from anon, authenticated;

-- ───────────── Earning ─────────────
create or replace function public.award_deal_tokens(p_deal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d deals; done_at timestamptz; repeat_customer boolean; month_count int; t int; s int; why text := null;
begin
  select * into d from deals where id = p_deal;
  if d.id is null or d.talent_done_at is null or d.scout_received_at is null then return; end if;
  if exists (select 1 from token_ledger where deal_id = d.id and kind = 'talent_deal') then return; end if;
  done_at := greatest(d.talent_done_at, d.scout_received_at);

  repeat_customer := exists (
    select 1 from deals o where o.id <> d.id and o.talent_id = d.talent_id and o.scout_id = d.scout_id
       and o.talent_done_at is not null and o.scout_received_at is not null
       and greatest(o.talent_done_at, o.scout_received_at) between done_at - interval '60 days' and done_at);

  -- deals between these two that already earned tokens this month (Israel time)
  select count(*) into month_count from token_ledger l
   where l.kind = 'talent_deal' and l.user_id = d.talent_id and l.counterpart = d.scout_id and l.delta > 0
     and date_trunc('month', l.created_at at time zone 'Asia/Jerusalem') = date_trunc('month', done_at at time zone 'Asia/Jerusalem');

  t := least(25, greatest(3, ceil(coalesce(d.price_nis, 0) / 20.0)::int));
  s := 1;
  if month_count >= 5 then t := 0; s := 0; why := 'מעבר ל־5 עסקאות החודש בין אותם שניים';
  elsif repeat_customer then t := t * 2; s := s * 2; why := 'לקוח חוזר, כפול';
  end if;

  insert into token_ledger(user_id, delta, kind, reason, deal_id, counterpart, expires_at)
       values (d.talent_id, t, 'talent_deal', coalesce(why, 'עסקה'), d.id, d.scout_id, done_at + interval '6 months');
  insert into token_ledger(user_id, delta, kind, reason, deal_id, counterpart)
       values (d.scout_id, s, 'scout_deal', coalesce(why, 'עסקה'), d.id, d.talent_id);
end $$;
revoke execute on function public.award_deal_tokens(uuid) from public, anon, authenticated;

create or replace function public.deal_tokens_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.talent_done_at is not null and new.scout_received_at is not null
     and (old.talent_done_at is null or old.scout_received_at is null) then
    perform public.award_deal_tokens(new.id);
  end if;
  return new;
end $$;
revoke execute on function public.deal_tokens_trigger() from public, anon, authenticated;
drop trigger if exists deal_tokens on public.deals;
create trigger deal_tokens after update of talent_done_at, scout_received_at on public.deals
  for each row execute function public.deal_tokens_trigger();

-- a review: +1 for the scout (not when the deal itself was over the monthly limit)
create or replace function public.review_tokens_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from token_ledger where deal_id = new.deal_id and kind = 'scout_deal' and delta > 0) then
    insert into token_ledger(user_id, delta, kind, reason, review_id, deal_id, counterpart)
         values (new.scout_id, 1, 'scout_review', 'ביקורת', new.id, new.deal_id, new.talent_id)
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.review_tokens_trigger() from public, anon, authenticated;
drop trigger if exists review_tokens on public.reviews;
create trigger review_tokens after insert on public.reviews
  for each row execute function public.review_tokens_trigger();

-- ───────────── Feature store ─────────────
-- Editing a post still can't make it live longer, except when buy_feature keeps a reel
create or replace function public.media_post_keep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.kind := old.kind; new.created_at := old.created_at; new.talent_id := old.talent_id;
  if coalesce(current_setting('talent.extend_post', true), '') <> old.id::text then new.expires_at := old.expires_at; end if;
  return new;
end $$;

create table if not exists public.token_features (
  kind      text primary key,
  title     text not null,
  details   text not null,
  cost      int  not null check (cost > 0),
  run       interval not null,      -- how long the effect lasts
  sort      int  not null default 0,
  active    boolean not null default true
);
insert into public.token_features(kind, title, details, cost, run, sort) values
  ('boost', '🚀 בוסט ל־24 שעות', 'הכישרון שלכם בראש הגילוי, לסקאוטים מהקטגוריה ומהאזור שלכם', 20, interval '24 hours', 1),
  ('reel',  '🎬 שמירת רילס',     'רילס אחד שלא נמחק אחרי 7 ימים, ונשאר חודשיים', 15, interval '2 months', 2),
  ('week',  '🏆 „כישרונות השבוע”', 'מקום בשורת כישרונות השבוע בגילוי, לשבוע', 60, interval '7 days', 3)
on conflict (kind) do update set title = excluded.title, details = excluded.details, cost = excluded.cost, run = excluded.run, sort = excluded.sort;
alter table public.token_features enable row level security;
drop policy if exists "features read" on public.token_features;
create policy "features read" on public.token_features for select using (true);
grant select on public.token_features to anon, authenticated;

create table if not exists public.talent_features (
  id         uuid primary key default gen_random_uuid(),
  talent_id  uuid not null references public.talents(id) on delete cascade,
  kind       text not null references public.token_features(kind),
  post_id    uuid references public.media_posts(id) on delete set null,
  cost       int  not null,
  starts_at  timestamptz not null default now(),
  until      timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists talent_features_live on public.talent_features(kind, until);
alter table public.talent_features enable row level security;
drop policy if exists "features own" on public.talent_features;
create policy "features own" on public.talent_features for select using (talent_id = auth.uid() or is_admin());
grant select on public.talent_features to authenticated;
revoke insert, update, delete on public.talent_features from anon, authenticated;

-- what is promoted right now (anyone can see it: it only changes the order of discover)
create or replace view public.promoted_talents as
select f.talent_id, f.kind, max(f.until) as until
  from public.talent_features f join public.talent_cards c on c.id = f.talent_id
 where f.kind in ('boost','week') and f.until > now()
 group by f.talent_id, f.kind;
grant select on public.promoted_talents to anon, authenticated;

-- my balance: tokens earned in the last 6 months minus everything spent (like the prototype)
create or replace function public.token_balance(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0,
    coalesce((select sum(delta) from token_ledger where user_id = p_user and kind = 'talent_deal' and expires_at > now()), 0)
  + coalesce((select sum(delta) from token_ledger where user_id = p_user and kind in ('spend','admin')), 0))::int;
$$;
revoke execute on function public.token_balance(uuid) from public, anon, authenticated;

create or replace function public.buy_feature(p_kind text, p_post uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare f token_features; bal int; fid uuid; m media_posts; ends timestamptz;
begin
  if not exists (select 1 from talents t join profiles p on p.id = t.id
                  where t.id = auth.uid() and t.status = 'approved' and p.deleted_at is null) then
    raise exception 'approved talents only';
  end if;
  perform pg_advisory_xact_lock(hashtext('tokens:' || auth.uid()::text));
  select * into f from token_features where kind = p_kind and active;
  if f.kind is null then raise exception 'no such feature'; end if;
  bal := public.token_balance(auth.uid());
  if bal < f.cost then raise exception 'not enough tokens'; end if;

  if p_kind = 'reel' then
    select * into m from media_posts where id = p_post and talent_id = auth.uid() and kind = 'reel' and expires_at > now();
    if m.id is null then raise exception 'pick one of your live reels'; end if;
    ends := now() + f.run;
    perform set_config('talent.extend_post', m.id::text, true);
    update media_posts set expires_at = greatest(expires_at, ends) where id = m.id;
    perform set_config('talent.extend_post', '', true);
  else
    p_post := null;
    -- buying again while it runs adds the time at the end
    select greatest(now(), coalesce(max(until), now())) + f.run into ends
      from talent_features where talent_id = auth.uid() and kind = p_kind and until > now();
  end if;

  insert into talent_features(talent_id, kind, post_id, cost, until) values (auth.uid(), p_kind, p_post, f.cost, ends) returning id into fid;
  insert into token_ledger(user_id, delta, kind, reason, feature_id) values (auth.uid(), -f.cost, 'spend', f.title, fid);
  return fid;
end $$;
revoke execute on function public.buy_feature(text, uuid) from public, anon;
grant execute on function public.buy_feature(text, uuid) to authenticated;

-- ───────────── Scouts: ranking and badges ─────────────
create or replace function public.scout_level_of(p_tokens int) returns text
language sql immutable as $$
  select case when p_tokens >= 30 then 'leading' when p_tokens >= 10 then 'pro' else null end;
$$;

-- my tokens, for "my profile": balance (talent) or total + rank + badge (scout)
create or replace function public.my_tokens() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); total int; rnk int; scouts int; nxt timestamptz;
begin
  if uid is null then raise exception 'sign in'; end if;
  select coalesce(sum(delta), 0) into total from token_ledger where user_id = uid and kind in ('scout_deal','scout_review');
  with s as (select user_id, sum(delta) as n from token_ledger where kind in ('scout_deal','scout_review') group by user_id having sum(delta) > 0)
  select count(*) + 1 into rnk from s where n > total;
  select count(*) into scouts from (select user_id from token_ledger where kind in ('scout_deal','scout_review') group by user_id having sum(delta) > 0) x;
  select min(expires_at) into nxt from token_ledger where user_id = uid and kind = 'talent_deal' and delta > 0 and expires_at > now();
  return jsonb_build_object(
    'balance', public.token_balance(uid),
    'next_expiry', nxt,
    'scout_tokens', total,
    'scout_rank', case when total > 0 then rnk end,
    'scouts_ranked', scouts,
    'scout_level', public.scout_level_of(total),
    'history', coalesce((select jsonb_agg(jsonb_build_object('delta', l.delta, 'kind', l.kind, 'reason', l.reason, 'at', l.created_at,
                                   'expires_at', l.expires_at, 'with', p.display_name) order by l.created_at desc)
                          from (select * from token_ledger where user_id = uid order by created_at desc limit 50) l
                          left join profiles p on p.id = l.counterpart), '[]'::jsonb),
    'features', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'until', f.until, 'post_id', f.post_id) order by f.until desc)
                           from talent_features f where f.talent_id = uid and f.until > now()), '[]'::jsonb));
end $$;
revoke execute on function public.my_tokens() from public, anon;
grant execute on function public.my_tokens() to authenticated;

-- badges of a few scouts (only the badge is shared, not the number)
create or replace function public.scout_badges(p_ids uuid[]) returns table (scout_id uuid, level text)
language sql stable security definer set search_path = public as $$
  select l.user_id, public.scout_level_of(sum(l.delta)::int)
    from token_ledger l where l.user_id = any(p_ids) and l.kind in ('scout_deal','scout_review')
   group by l.user_id having public.scout_level_of(sum(l.delta)::int) is not null;
$$;
revoke execute on function public.scout_badges(uuid[]) from public;
grant execute on function public.scout_badges(uuid[]) to anon, authenticated;
