-- 0013 (11.12.2026): photos in the chat, read receipts per message.

-- ── Photos: a private bucket. Only the two people in the conversation can upload or open them.
--    Files live at chat/<conversation id>/<file>; the app opens them with short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat', 'chat', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.chat_folder_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversations c
                  where c.id::text = (storage.foldername(p_name))[1]
                    and auth.uid() in (c.talent_id, c.scout_id));
$$;
revoke execute on function public.chat_folder_ok(text) from public, anon;
grant execute on function public.chat_folder_ok(text) to authenticated;

drop policy if exists "chat photos read" on storage.objects;
drop policy if exists "chat photos add" on storage.objects;
create policy "chat photos read" on storage.objects for select to authenticated
  using (bucket_id = 'chat' and (public.chat_folder_ok(name) or public.is_admin()));
create policy "chat photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and public.chat_folder_ok(name));
-- no update / delete policies: a sent photo stays as sent

-- A photo message: kind 'image', the file path in media_path (inside this conversation's folder)
alter table public.messages add column if not exists media_path text;
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check check (kind in ('text','offer','system','item','image'));
drop policy if exists "msg send" on public.messages;
create policy "msg send" on public.messages for insert with check (
  sender_id = auth.uid() and in_conversation(conversation_id)
  and (kind = 'text' and item_id is null and media_path is null
       or kind = 'item' and media_path is null
          and exists (select 1 from catalog_items i join conversations c on c.talent_id = i.talent_id
                       where i.id = item_id and i.active and c.id = conversation_id)
       or kind = 'image' and item_id is null
          and media_path like conversation_id::text || '/%' and media_path not like '%..%'));

-- ── Read receipts: the other side's "last opened" time (a message is read if it came before it)
create or replace view public.my_conversations with (security_invoker = on) as
select c.id, c.talent_id, c.scout_id,
       tp.display_name as talent_name, sp.display_name as scout_name,
       m.body as last_body, m.kind as last_kind, m.created_at as last_at,
       (select count(*) from messages u
         where u.conversation_id = c.id and u.sender_id is distinct from auth.uid()
           and u.created_at > coalesce(case when c.talent_id = auth.uid() then c.talent_read_at else c.scout_read_at end, '-infinity'::timestamptz)
       )::int as unread,
       case when c.talent_id = auth.uid() then c.scout_read_at else c.talent_read_at end as other_read_at
  from conversations c
  join profiles tp on tp.id = c.talent_id
  join profiles sp on sp.id = c.scout_id
  left join lateral (select body, kind, created_at from messages
                      where conversation_id = c.id order by created_at desc limit 1) m on true;
