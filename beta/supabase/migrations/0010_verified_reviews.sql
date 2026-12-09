-- 0010: verified reviews
-- A review opens only after BOTH confirmations on the deal: the talent confirmed the service was given
-- (talent_done_at) and the scout confirmed it was received (scout_received_at). One review per deal (already unique).
-- Talents cannot edit or delete reviews (no update/delete policy); they can report one, and admins handle the report.

-- the date of the deal, shown on the review as "✓ ביקורת מאומתת · עסקה מ־…"
alter table public.reviews add column if not exists deal_done_at timestamptz;
update public.reviews v set deal_done_at = d.scout_received_at from public.deals d where d.id = v.deal_id and v.deal_done_at is null;

drop policy if exists "review write" on public.reviews;
create policy "review write" on public.reviews for insert with check (
  scout_id = auth.uid() and exists (
    select 1 from public.deals d where d.id = deal_id and d.scout_id = auth.uid()
       and d.talent_id = reviews.talent_id
       and d.talent_done_at is not null and d.scout_received_at is not null));

-- the server fills the deal date (the client can't set it)
create or replace function public.review_fill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select d.scout_received_at into new.deal_done_at from deals d where d.id = new.deal_id;
  new.created_at := now();
  return new;
end $$;
revoke execute on function public.review_fill() from public, anon, authenticated;
drop trigger if exists review_fill on public.reviews;
create trigger review_fill before insert on public.reviews for each row execute function public.review_fill();

-- no one edits or deletes a review from the app (admins use admin_remove_review)
revoke update, delete on public.reviews from anon, authenticated;

-- Admin: take down a review after a report
create or replace function public.admin_remove_review(p_review uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  delete from reviews where id = p_review;
  perform public.admin_log('review_removed', 'review', p_review, p_note);
end $$;
revoke execute on function public.admin_remove_review(uuid,text) from public, anon;
grant execute on function public.admin_remove_review(uuid,text) to authenticated;

-- Reports list: a reported review shows its stars and text, and links to its talent
create or replace function public.admin_reports()
returns table (id uuid, status text, reason text, details text, created_at timestamptz,
               target_type text, target_id uuid, reporter text, target_label text, target_talent uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select r.id, r.status, r.reason, r.details, r.created_at, r.target_type, r.target_id,
         rp.display_name,
         case r.target_type
           when 'profile' then (select p.display_name from profiles p where p.id = r.target_id)
           when 'message' then (select left(m.body, 140) from messages m where m.id = r.target_id)
           when 'media' then (select coalesce(mp.caption, mp.kind) from media_posts mp where mp.id = r.target_id)
           when 'review' then (select repeat('★', v.rating) || ' · ' || coalesce(left(v.body, 140), 'בלי טקסט') from reviews v where v.id = r.target_id)
           when 'conversation' then (select tp.display_name || ' ↔ ' || sp.display_name
                                       from conversations c join profiles tp on tp.id = c.talent_id
                                       join profiles sp on sp.id = c.scout_id where c.id = r.target_id)
         end,
         case r.target_type
           when 'profile' then r.target_id
           when 'media' then (select mp.talent_id from media_posts mp where mp.id = r.target_id)
           when 'review' then (select v.talent_id from reviews v where v.id = r.target_id)
           when 'conversation' then (select c.talent_id from conversations c where c.id = r.target_id)
         end
    from reports r join profiles rp on rp.id = r.reporter_id
   order by (r.status = 'open') desc, r.created_at desc;
end $$;
