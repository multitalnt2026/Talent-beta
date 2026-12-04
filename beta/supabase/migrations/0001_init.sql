-- Talent beta: initial schema + Row Level Security
-- Run once in Supabase → SQL Editor (or `supabase db push`).

create extension if not exists "pgcrypto";

-- ───────────── Profiles & roles ─────────────
create table public.profiles (
  id                uuid primary key references auth.users(id) on delete cascade,
  role              text not null check (role in ('talent','scout','admin')),
  display_name      text not null default '',
  settlement        text,                       -- מושב / יישוב
  avatar_url        text,
  bio               text,
  shabbat_keeper    boolean not null default false,
  marketing_consent boolean not null default false,
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

-- ───────────── Invite codes ─────────────
create table public.invites (
  code        text primary key,
  role        text not null check (role in ('talent','scout')),
  max_uses    int  not null default 1,
  uses        int  not null default 0,
  note        text,
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table public.invite_redemptions (
  code     text references public.invites(code),
  user_id  uuid references auth.users(id) on delete cascade,
  at       timestamptz not null default now(),
  primary key (code, user_id)
);

-- Anyone (even before login) may check whether a code is valid. Returns the role or null.
create or replace function public.check_invite(p_code text) returns text
language sql stable security definer set search_path = public as $$
  select role from invites
   where code = upper(trim(p_code)) and uses < max_uses
     and (expires_at is null or expires_at > now());
$$;
grant execute on function public.check_invite(text) to anon, authenticated;

-- After phone login: redeem the code and create the profile with its role.
create or replace function public.redeem_invite(p_code text, p_name text, p_settlement text,
                                                p_marketing boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from profiles where id = auth.uid()) then
    return (select role from profiles where id = auth.uid());
  end if;
  update invites set uses = uses + 1
   where code = upper(trim(p_code)) and uses < max_uses
     and (expires_at is null or expires_at > now())
  returning role into r;
  if r is null then raise exception 'invalid invite'; end if;
  insert into invite_redemptions(code, user_id) values (upper(trim(p_code)), auth.uid());
  insert into profiles(id, role, display_name, settlement, marketing_consent)
       values (auth.uid(), r, coalesce(p_name,''), p_settlement, coalesce(p_marketing,false));
  if r = 'talent' then
    insert into talents(id) values (auth.uid());
  end if;
  return r;
end $$;
grant execute on function public.redeem_invite(text,text,text,boolean) to authenticated;

-- ───────────── Categories ─────────────
create table public.categories (
  id    text primary key,
  name  text not null,
  sort  int  not null
);
insert into public.categories(id, name, sort) values
  ('crafts',   'עבודות יד ויצירה', 1),
  ('beauty',   'קוסמטיקה',         2),
  ('lessons',  'שיעורים פרטיים',   3),
  ('sport',    'ספורט',            4),
  ('activity', 'פעילויות',         5);

-- ───────────── Talents (pending approval) ─────────────
create table public.talents (
  id               uuid primary key references public.profiles(id) on delete cascade,
  category_id      text references public.categories(id),
  headline         text,
  status           text not null default 'pending'
                   check (status in ('pending','approved','rejected','suspended')),
  work_mode        text not null default 'home' check (work_mode in ('home','travel','both')),
  travel_km        int,
  availability     text,                       -- free text in the beta
  -- map point: the settlement's center by default; the exact point only when
  -- the talent chose "share exact location" (the app writes one or the other)
  lat              double precision,
  lng              double precision,
  share_exact      boolean not null default false,
  approved_at      timestamptz,
  approved_by      uuid references public.profiles(id),
  created_at       timestamptz not null default now()
);

create table public.catalog_items (
  id          uuid primary key default gen_random_uuid(),
  talent_id   uuid not null references public.talents(id) on delete cascade,
  kind        text not null default 'service' check (kind in ('service','product')),
  title       text not null,
  description text,
  price_nis   int  check (price_nis >= 0),
  unit        text,                            -- לשעה / למוצר / לשיעור
  photos      text[] not null default '{}',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Reels and stories (stories expire after 24h)
create table public.media_posts (
  id           uuid primary key default gen_random_uuid(),
  talent_id    uuid not null references public.talents(id) on delete cascade,
  kind         text not null check (kind in ('reel','story')),
  storage_path text not null,
  caption      text,
  expires_at   timestamptz,
  created_at   timestamptz not null default now()
);

create table public.likes (
  scout_id  uuid references public.profiles(id) on delete cascade,
  talent_id uuid references public.talents(id)  on delete cascade,
  at        timestamptz not null default now(),
  primary key (scout_id, talent_id)
);
create table public.saves (
  scout_id  uuid references public.profiles(id) on delete cascade,
  talent_id uuid references public.talents(id)  on delete cascade,
  at        timestamptz not null default now(),
  primary key (scout_id, talent_id)
);

-- ───────────── Chat, offers, deals ─────────────
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  talent_id  uuid not null references public.talents(id)  on delete cascade,
  scout_id   uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (talent_id, scout_id)
);

create table public.offers (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  item_id         uuid references public.catalog_items(id),
  title           text not null,
  price_nis       int  not null check (price_nis >= 0),
  scheduled_for   timestamptz,
  status          text not null default 'sent'
                  check (status in ('sent','accepted','declined','cancelled')),
  created_at      timestamptz not null default now()
);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid references public.profiles(id),   -- null = system message
  kind            text not null default 'text' check (kind in ('text','offer','system')),
  body            text,
  offer_id        uuid references public.offers(id),
  created_at      timestamptz not null default now()
);

-- Beta: payment happens outside the app. The deal confirmation records it.
create table public.deals (
  id                 uuid primary key default gen_random_uuid(),
  offer_id           uuid unique not null references public.offers(id),
  talent_id          uuid not null references public.talents(id),
  scout_id           uuid not null references public.profiles(id),
  price_nis          int  not null,
  paid_outside       boolean not null default true,
  talent_done_at     timestamptz,   -- אישור ביצוע (talent)
  scout_received_at  timestamptz,   -- אישור קבלה (scout) → opens the review
  created_at         timestamptz not null default now()
);

create table public.reviews (
  id         uuid primary key default gen_random_uuid(),
  deal_id    uuid unique not null references public.deals(id) on delete cascade,
  talent_id  uuid not null references public.talents(id),
  scout_id   uuid not null references public.profiles(id),
  rating     int  not null check (rating between 1 and 5),
  body       text,
  created_at timestamptz not null default now()
);

-- ───────────── Reports, tokens, push ─────────────
create table public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id),
  target_type text not null check (target_type in ('profile','message','media','review','conversation')),
  target_id   uuid not null,
  reason      text not null,
  details     text,
  status      text not null default 'open' check (status in ('open','handled','dismissed')),
  created_at  timestamptz not null default now()
);

create table public.token_ledger (
  id         bigserial primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  delta      int  not null,
  reason     text not null,
  created_at timestamptz not null default now()
);

create table public.push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  keys       jsonb not null,
  created_at timestamptz not null default now()
);

-- ───────────── Helpers ─────────────
create or replace function public.in_conversation(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversations
                  where id = c and (talent_id = auth.uid() or scout_id = auth.uid()));
$$;

create or replace function public.talent_visible(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from talents where id = t
                  and (status = 'approved' or id = auth.uid() or public.is_admin()));
$$;

-- Talents may not approve themselves: only admins change status.
create or replace function public.guard_talent_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.status is distinct from old.status
      or new.approved_at is distinct from old.approved_at
      or new.approved_by is distinct from old.approved_by) and not public.is_admin() then
    raise exception 'only admins change talent status';
  end if;
  return new;
end $$;
create trigger talents_status_guard before update on public.talents
  for each row execute function public.guard_talent_status();

-- Roles can't be changed by the user.
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and not public.is_admin() then
    raise exception 'role is fixed';
  end if;
  return new;
end $$;
create trigger profiles_role_guard before update on public.profiles
  for each row execute function public.guard_profile_role();

-- Every new offer shows up in the chat as an offer card.
create or replace function public.offer_to_chat() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into messages(conversation_id, sender_id, kind, offer_id)
       values (new.conversation_id, auth.uid(), 'offer', new.id);
  return new;
end $$;
create trigger offers_to_chat after insert on public.offers
  for each row execute function public.offer_to_chat();

-- Accept an offer → deal + system message (one atomic step, scout only).
create or replace function public.accept_offer(p_offer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o offers; c conversations; d uuid;
begin
  select * into o from offers where id = p_offer for update;
  select * into c from conversations where id = o.conversation_id;
  if c.scout_id <> auth.uid() then raise exception 'not your offer'; end if;
  if o.status <> 'sent' then raise exception 'offer is %', o.status; end if;
  update offers set status = 'accepted' where id = p_offer;
  insert into deals(offer_id, talent_id, scout_id, price_nis)
       values (p_offer, c.talent_id, c.scout_id, o.price_nis) returning id into d;
  insert into messages(conversation_id, kind, body)
       values (c.id, 'system', 'ההצעה אושרה. נוצר אישור עסקה. התשלום בבטא נעשה מחוץ לאפליקציה.');
  return d;
end $$;
grant execute on function public.accept_offer(uuid) to authenticated;

-- Execution (talent) / receipt (scout) confirmations, with a ✅ message in the chat.
create or replace function public.confirm_deal(p_deal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d deals; c uuid;
begin
  select * into d from deals where id = p_deal for update;
  select o.conversation_id into c from offers o where o.id = d.offer_id;
  if auth.uid() = d.talent_id and d.talent_done_at is null then
    update deals set talent_done_at = now() where id = p_deal;
    insert into messages(conversation_id, kind, body) values (c, 'system', '✅ הכישרון אישר/ה ביצוע');
  elsif auth.uid() = d.scout_id and d.scout_received_at is null then
    update deals set scout_received_at = now() where id = p_deal;
    insert into messages(conversation_id, kind, body) values (c, 'system', '✅ הסקאוט/ית אישר/ה קבלה');
  else
    raise exception 'nothing to confirm';
  end if;
end $$;
grant execute on function public.confirm_deal(uuid) to authenticated;

-- Account deletion (soft: hides the profile, keeps deal history intact).
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles set deleted_at = now(), display_name = 'משתמש/ת שנמחק/ה',
         avatar_url = null, bio = null where id = auth.uid();
  update talents set status = 'suspended' where id = auth.uid();
  delete from push_subscriptions where user_id = auth.uid();
end $$;
grant execute on function public.delete_my_account() to authenticated;

-- ───────────── Row Level Security ─────────────
alter table public.profiles            enable row level security;
alter table public.invites             enable row level security;
alter table public.invite_redemptions  enable row level security;
alter table public.categories          enable row level security;
alter table public.talents             enable row level security;
alter table public.catalog_items       enable row level security;
alter table public.media_posts         enable row level security;
alter table public.likes               enable row level security;
alter table public.saves               enable row level security;
alter table public.conversations       enable row level security;
alter table public.offers              enable row level security;
alter table public.messages            enable row level security;
alter table public.deals               enable row level security;
alter table public.reviews             enable row level security;
alter table public.reports             enable row level security;
alter table public.token_ledger        enable row level security;
alter table public.push_subscriptions  enable row level security;

-- Public read (guests can browse approved talents)
create policy "categories read" on categories for select using (true);
create policy "profiles read"   on profiles   for select using (deleted_at is null or id = auth.uid() or is_admin());
create policy "profiles self"   on profiles   for update using (id = auth.uid() or is_admin());

create policy "talents read"    on talents for select using (status = 'approved' or id = auth.uid() or is_admin());
create policy "talents self"    on talents for update using (id = auth.uid() or is_admin());

create policy "catalog read"    on catalog_items for select using (talent_visible(talent_id) and (active or talent_id = auth.uid()));
create policy "catalog write"   on catalog_items for all    using (talent_id = auth.uid()) with check (talent_id = auth.uid());

create policy "media read"      on media_posts for select using (talent_visible(talent_id) and (expires_at is null or expires_at > now() or talent_id = auth.uid()));
create policy "media write"     on media_posts for all    using (talent_id = auth.uid()) with check (talent_id = auth.uid());

create policy "likes own"       on likes for all using (scout_id = auth.uid()) with check (scout_id = auth.uid());
create policy "saves own"       on saves for all using (scout_id = auth.uid()) with check (scout_id = auth.uid());

-- Invites: admins only (checks go through check_invite())
create policy "invites admin"   on invites for all using (is_admin()) with check (is_admin());
create policy "redemptions admin" on invite_redemptions for select using (is_admin());

-- Chat: only the two sides (and admins, for reports/mediation)
create policy "conv read"   on conversations for select using (talent_id = auth.uid() or scout_id = auth.uid() or is_admin());
create policy "conv start"  on conversations for insert with check (scout_id = auth.uid() and talent_visible(talent_id));

create policy "msg read"    on messages for select using (in_conversation(conversation_id) or is_admin());
create policy "msg send"    on messages for insert with check (sender_id = auth.uid() and kind = 'text' and in_conversation(conversation_id));

create policy "offer read"  on offers for select using (in_conversation(conversation_id) or is_admin());
create policy "offer send"  on offers for insert with check (
  exists (select 1 from conversations c where c.id = conversation_id and c.talent_id = auth.uid()));
create policy "offer update" on offers for update using (
  exists (select 1 from conversations c where c.id = conversation_id and c.talent_id = auth.uid()));

create policy "deal read"   on deals for select using (talent_id = auth.uid() or scout_id = auth.uid() or is_admin());

-- Reviews: public read; written only by the deal's scout, only after receipt was confirmed
create policy "review read"  on reviews for select using (true);
create policy "review write" on reviews for insert with check (
  scout_id = auth.uid() and exists (
    select 1 from deals d where d.id = deal_id and d.scout_id = auth.uid()
       and d.talent_id = reviews.talent_id and d.scout_received_at is not null));

create policy "report send" on reports for insert with check (reporter_id = auth.uid());
create policy "report read" on reports for select using (reporter_id = auth.uid() or is_admin());
create policy "report admin" on reports for update using (is_admin());

create policy "tokens read" on token_ledger for select using (user_id = auth.uid() or is_admin());
create policy "tokens admin" on token_ledger for insert with check (is_admin());

create policy "push own" on push_subscriptions for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Public talent card view (hides the exact point unless the talent shared it)
create or replace view public.talent_cards with (security_invoker = on) as
select t.id, p.display_name, p.avatar_url, p.settlement, p.shabbat_keeper, p.bio,
       t.category_id, t.headline, t.work_mode, t.travel_km, t.availability,
       t.lat, t.lng, t.share_exact,
       (select round(avg(r.rating)::numeric, 1) from reviews r where r.talent_id = t.id) as rating,
       (select count(*) from reviews r where r.talent_id = t.id) as review_count
  from talents t join profiles p on p.id = t.id
 where t.status = 'approved' and p.deleted_at is null;

-- Realtime for chat
alter publication supabase_realtime add table public.messages, public.offers, public.deals;
