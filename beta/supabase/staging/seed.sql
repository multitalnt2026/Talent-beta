-- Fake data for the TEST project only ("Talent staging", zgerinmxpoifsvdujjdo). Never run it on the real project.
-- Made-up people: names end with "(בדיקה)", phones are +972500000xxx, and nobody can sign in to them
-- (each has a random password nobody knows). Safe to run again: it skips what is already there.
-- Pictures: media/seed/<category>.jpg, uploaded from supabase/staging/img by the staging-seed function.
do $seed$
declare
  prod constant text := 'kmauhllhzmjkiqhnesxj';
  r record; uid uuid; n int := 0;
begin
  -- guard: the real project has real users; the test project starts empty of them
  if current_setting('request.jwt.claims', true) is not null and current_setting('request.jwt.claims', true) like '%' || prod || '%' then
    raise exception 'refusing: this looks like the real project';
  end if;
  if exists (select 1 from auth.users where phone is not null and phone not like '972500000%') and not exists (select 1 from auth.users where phone like '972500000%') then
    raise exception 'refusing: this database has real-looking users and no fake ones; run this only on the test project';
  end if;

  for r in select * from (values
    ('דנה כהן (בדיקה)',     'crafts',   'נהלל',      32.6901, 35.1968, 'קרמיקה בעבודת יד, סדנאות לילדים ולמבוגרים', 'home'),
    ('יואב לוי (בדיקה)',    'lessons',  'כפר יהושע', 32.6821, 35.1523, 'שיעורי מתמטיקה לתיכון, 5 יחידות',            'both'),
    ('מיכל אברהם (בדיקה)',  'beauty',   'רמת ישי',   32.7025, 35.1652, 'איפור לאירועים ובניית ציפורניים',             'travel'),
    ('עומר פרץ (בדיקה)',    'sport',    'תמרת',      32.7038, 35.2253, 'אימוני כושר אישיים בפארק',                    'travel'),
    ('נועה מזרחי (בדיקה)',  'activity', 'עפולה',     32.6076, 35.2891, 'הפעלות ימי הולדת עם קסמים ובועות',            'travel'),
    ('אורי שפירא (בדיקה)',  'lessons',  'נהלל',      32.6901, 35.1968, 'שיעורי גיטרה למתחילים',                       'home'),
    ('שירה גולן (בדיקה)',   'crafts',   'רמת ישי',   32.7025, 35.1652, 'עוגות מעוצבות ועוגיות לאירועים',              'home'),
    ('איתי ברק (בדיקה)',    'sport',    'כפר יהושע', 32.6821, 35.1523, 'שיעורי שחייה לילדים',                         'travel')
  ) as t(name, cat, place, lat, lng, headline, mode) loop
    n := n + 1;
    if exists (select 1 from auth.users where phone = '9725000001' || lpad(n::text, 2, '0')) then continue; end if;
    uid := gen_random_uuid();
    insert into auth.users(instance_id, id, aud, role, phone, phone_confirmed_at, encrypted_password,
                           raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                           confirmation_token, recovery_token, email_change_token_new, email_change, phone_change, phone_change_token, reauthentication_token)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', '9725000001' || lpad(n::text, 2, '0'), now(),
            extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf')),
            '{"provider":"phone","providers":["phone"]}', '{"pin_set":true}', now(), now(), '', '', '', '', '', '', '');
    insert into user_birthdates(user_id, birth_date) values (uid, date '1990-01-01' + (n * 400));
    insert into profiles(id, role, display_name, settlement, access, access_at, terms_at)
      values (uid, 'talent', r.name, r.place, 'approved', now(), now());
    insert into talents(id, category_id, headline, status, work_mode, travel_km, lat, lng, approved_at, employees, declared_at, start_price_nis, frequency, media)
      values (uid, r.cat, r.headline, 'approved', r.mode, case when r.mode = 'home' then null else 15 end, r.lat, r.lng, now(), 0, now(), 80 + n * 10, 'flexible', jsonb_build_array(jsonb_build_object('path', 'seed/' || r.cat || '.jpg', 'type', 'image')));
    -- catalog: talent n gets min(n, 5) items, so there are talents with 1 to 5 items (the limit is 5)
    insert into catalog_items(talent_id, kind, title, description, price_nis, unit, photos, active)
      select uid, 'service', 'שירות ' || i || ' של ' || split_part(r.name, ' ', 1), 'תיאור לדוגמה לבדיקות', 60 + i * 20, 'לשעה', array['seed/' || r.cat || '.jpg'], true
      from generate_series(1, least(n, 5)) i;
  end loop;

  -- two scouts (browsing side)
  n := 0;
  for r in select * from (values ('רונית סקאוטית (בדיקה)', 'נהלל'), ('גיל סקאוט (בדיקה)', 'עפולה')) as s(name, place) loop
    n := n + 1;
    if exists (select 1 from auth.users where phone = '9725000002' || lpad(n::text, 2, '0')) then continue; end if;
    uid := gen_random_uuid();
    insert into auth.users(instance_id, id, aud, role, phone, phone_confirmed_at, encrypted_password,
                           raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                           confirmation_token, recovery_token, email_change_token_new, email_change, phone_change, phone_change_token, reauthentication_token)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', '9725000002' || lpad(n::text, 2, '0'), now(),
            extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf')),
            '{"provider":"phone","providers":["phone"]}', '{"pin_set":true}', now(), now(), '', '', '', '', '', '', '');
    insert into user_birthdates(user_id, birth_date) values (uid, date '1985-05-05');
    insert into profiles(id, role, display_name, settlement, access, access_at, terms_at)
      values (uid, 'scout', r.name, r.place, 'approved', now(), now());
  end loop;

  -- invite codes for people testing sign-up on the test site (talent, and a few for future admins)
  insert into invites(code, role, max_uses, uses, note) values ('TEST-TALENT', 'talent', 100, 0, 'אתר הבדיקות')
    on conflict (code) do nothing;
end $seed$;
