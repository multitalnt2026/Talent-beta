-- Talent beta, stage 2: payment link in chat + "שילמתי" / "קיבלתי תשלום"
-- Money never passes through Talent. The app records what the two sides confirm.

-- Talent's payment details. Visible only to the talent, admins, and scouts who
-- already have a conversation with that talent.
create table public.talent_payment (
  talent_id  uuid primary key references public.talents(id) on delete cascade,
  pay_link   text check (pay_link is null or pay_link ~* '^https://'),
  bit_phone  text,
  updated_at timestamptz not null default now()
);
alter table public.talent_payment enable row level security;
create policy "payment self"  on talent_payment for all
  using (talent_id = auth.uid()) with check (talent_id = auth.uid());
create policy "payment chat"  on talent_payment for select using (
  is_admin() or exists (select 1 from conversations c
                         where c.talent_id = talent_payment.talent_id and c.scout_id = auth.uid()));

alter table public.deals
  add column scout_paid_at  timestamptz,   -- scout: "שילמתי"
  add column talent_paid_at timestamptz;   -- talent: "קיבלתי את התשלום"

-- Scout marks paid / talent confirms the money arrived, with a chat line each.
create or replace function public.mark_paid(p_deal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d deals; c uuid;
begin
  select * into d from deals where id = p_deal for update;
  select o.conversation_id into c from offers o where o.id = d.offer_id;
  if auth.uid() = d.scout_id and d.scout_paid_at is null then
    update deals set scout_paid_at = now() where id = p_deal;
    insert into messages(conversation_id, kind, body) values (c, 'system', '💳 הסקאוט/ית סימן/ה ששילם/ה');
  elsif auth.uid() = d.talent_id and d.talent_paid_at is null then
    update deals set talent_paid_at = now() where id = p_deal;
    insert into messages(conversation_id, kind, body) values (c, 'system', '✅ הכישרון אישר/ה שהתשלום התקבל');
  else
    raise exception 'nothing to mark';
  end if;
end $$;
grant execute on function public.mark_paid(uuid) to authenticated;

-- Talent declines / cancels an offer that wasn't accepted yet.
create or replace function public.close_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o offers; c conversations;
begin
  select * into o from offers where id = p_offer for update;
  select * into c from conversations where id = o.conversation_id;
  if o.status <> 'sent' then raise exception 'offer is %', o.status; end if;
  if auth.uid() = c.scout_id then
    update offers set status = 'declined' where id = p_offer;
    insert into messages(conversation_id, kind, body) values (c.id, 'system', 'ההצעה נדחתה');
  elsif auth.uid() = c.talent_id then
    update offers set status = 'cancelled' where id = p_offer;
    insert into messages(conversation_id, kind, body) values (c.id, 'system', 'ההצעה בוטלה');
  else
    raise exception 'not your offer';
  end if;
end $$;
grant execute on function public.close_offer(uuid) to authenticated;

-- Offers are changed only through accept_offer / close_offer.
drop policy "offer update" on offers;

-- Conversation list with the other side's name and the last message.
create or replace view public.my_conversations with (security_invoker = on) as
select c.id, c.talent_id, c.scout_id,
       tp.display_name as talent_name, sp.display_name as scout_name,
       m.body as last_body, m.kind as last_kind, m.created_at as last_at
  from conversations c
  join profiles tp on tp.id = c.talent_id
  join profiles sp on sp.id = c.scout_id
  left join lateral (select body, kind, created_at from messages
                      where conversation_id = c.id order by created_at desc limit 1) m on true;
