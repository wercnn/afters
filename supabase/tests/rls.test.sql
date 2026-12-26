-- RLS tests (task 0.5b). Run with `supabase test db` (part of `make test`).
-- Uses the seed: Alex (owner) and Sam (member) in "The Regulars", event Friendsgiving.
-- Adds Casey, who belongs only to another group.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- Fixture data (as postgres, bypassing RLS) --------------------------------
insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333333',
        'authenticated', 'authenticated', 'casey@example.com', '{}', '{}', now(), now());
insert into public.groups (id, name, created_by)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other group', '33333333-3333-3333-3333-333333333333');
insert into public.group_members (group_id, user_id, role)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '33333333-3333-3333-3333-333333333333', 'owner');

insert into public.photos (id, event_id, uploader_id, storage_key, sha256, status) values
  ('99999999-0000-0000-0000-000000000001', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
   '11111111-1111-1111-1111-111111111111', 'k/1', 'sha-1', 'ready');
insert into public.faces (id, photo_id, bbox, embedding) values
  ('99999999-0000-0000-0000-0000000000f1', '99999999-0000-0000-0000-000000000001',
   '{"x":0,"y":0,"w":50,"h":50}', array_fill(0.01, array[512])::extensions.vector);
insert into public.person_attributes (face_id, smiling, model, prompt_version)
values ('99999999-0000-0000-0000-0000000000f1', true, 'm', 'v1');
insert into public.awards (event_id, title, user_id, algo_version)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'Paparazzi', '11111111-1111-1111-1111-111111111111', 'v1');
insert into public.user_face_profiles (user_id, group_id, centroid)
values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array_fill(0.01, array[512])::extensions.vector);
insert into public.jobs (type) values ('process_photo');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- Non-member (Casey) sees nothing of group 1 --------------------------------
set local role authenticated;
select pg_temp.login('33333333-3333-3333-3333-333333333333');

select is((select count(*) from public.photos)::int, 0, 'non-member cannot read photos');
select is((select count(*) from public.faces)::int, 0, 'non-member cannot read faces');
select is((select count(*) from public.awards)::int, 0, 'non-member cannot read awards');
select is((select count(*) from public.events)::int, 0, 'non-member cannot read events');
select is((select count(*) from public.person_attributes)::int, 0, 'non-member cannot read attributes');
select is((select count(*) from public.profiles where id = '11111111-1111-1111-1111-111111111111')::int, 0,
          'non-member cannot read profiles of other groups');
select is((select count(*) from public.groups)::int, 1, 'non-member sees only own group');
select throws_ok(
  $$insert into public.photos (event_id, uploader_id, storage_key, sha256)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '33333333-3333-3333-3333-333333333333', 'k/x', 'sha-x')$$,
  '42501', null, 'non-member cannot upload to another group''s event');
select throws_ok(
  $$insert into public.group_members (group_id, user_id, role)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '33333333-3333-3333-3333-333333333333', 'owner')$$,
  '42501', null, 'non-member cannot add themselves to a group');

-- Member (Sam) --------------------------------------------------------------
select pg_temp.login('22222222-2222-2222-2222-222222222222');

-- Scoped to the fixture photo: e2e runs against the same local DB can leave extra photos in the seed group.
select is((select count(*) from public.photos where id = '99999999-0000-0000-0000-000000000001')::int, 1,
          'member reads group photos');
select is((select count(*) from public.faces)::int, 1, 'member reads group faces');
select is((select count(*) from public.awards)::int, 1, 'member reads group awards');
select throws_ok('select embedding from public.faces', '42501', null, 'embeddings are hidden from clients');
select throws_ok('select email from public.profiles', '42501', null, 'emails are hidden from clients');
select throws_ok(
  $$update public.face_clusters set confirmed_user_id = '11111111-1111-1111-1111-111111111111', status = 'confirmed'$$,
  '42501', null, 'member cannot confirm a cluster as someone else');
select throws_ok(
  $$insert into public.photos (event_id, uploader_id, storage_key, sha256)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222', 'events/other/originals/x.jpg', 'sha-y')$$,
  '42501', null, 'photo key must be under its own event');
select throws_ok(
  $$insert into public.photos (event_id, uploader_id, storage_key, sha256, thumb_key)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222',
            'events/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/originals/y.jpg', 'sha-y', 'k')$$,
  '42501', null, 'clients cannot set worker columns on photos');
select lives_ok(
  $$insert into public.photos (event_id, uploader_id, storage_key, sha256)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222',
            'events/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/originals/y.jpg', 'sha-y')$$,
  'member can register an upload under the event prefix');
select throws_ok(
  $$insert into public.photos (event_id, uploader_id, storage_key, sha256)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222',
            'events/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/originals/../../bbbbbbbb/x.jpg', 'sha-z')$$,
  '42501', null, 'photo key cannot escape its event with ..');
select throws_ok(
  $$insert into public.events (group_id, title, date, created_by, status)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x', '2026-12-31', '22222222-2222-2222-2222-222222222222', 'ready')$$,
  '42501', null, 'clients cannot set event status');
select throws_ok(
  $$update public.profiles set face_matching_consent = true where id = '22222222-2222-2222-2222-222222222222'$$,
  '42501', null, 'consent changes only through server routes');
select throws_ok('select * from public.jobs', '42501', null, 'jobs are service-role only');
select throws_ok('select * from public.user_face_profiles', '42501', null, 'centroids are service-role only');

delete from public.photos where id = '99999999-0000-0000-0000-000000000001';
select is((select count(*) from public.photos where id = '99999999-0000-0000-0000-000000000001')::int, 1,
          'a member cannot delete another member''s photo');

update public.events set title = 'Renamed' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
select is((select title from public.events where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'), 'Friendsgiving', 'member cannot change events');

insert into public.event_attendees (event_id, user_id)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222');
select is((select count(*) from public.event_attendees)::int, 1, 'member can mark attendance');

update public.awards set hidden = true;
select is((select bool_and(hidden) from public.awards), true, 'member can hide an award');

-- Owner (Alex) --------------------------------------------------------------
select pg_temp.login('11111111-1111-1111-1111-111111111111');

update public.events set title = 'Renamed' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
select is((select title from public.events where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'), 'Renamed', 'owner can change events');

delete from public.photos where id = '99999999-0000-0000-0000-000000000001';
select is((select count(*) from public.photos where id = '99999999-0000-0000-0000-000000000001')::int, 0,
          'uploader can delete own photo');

select throws_ok(
  $$update public.group_members set user_id = '33333333-3333-3333-3333-333333333333'
    where user_id = '22222222-2222-2222-2222-222222222222'$$,
  '42501', null, 'owner cannot swap a membership row to another user');
select throws_ok(
  $$update public.groups set invite_code = 'a' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '42501', null, 'owner cannot change the invite code');
select throws_ok(
  $$insert into public.groups (name, created_by, invite_code) values ('x', '11111111-1111-1111-1111-111111111111', 'mine')$$,
  '42501', null, 'clients cannot choose invite codes');

-- Casey created group 2; once removed from it they can no longer read it (invite code included).
reset role;
delete from public.group_members where user_id = '33333333-3333-3333-3333-333333333333'
  and group_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
insert into public.group_members (group_id, user_id, role)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 'owner');
set local role authenticated;
select pg_temp.login('33333333-3333-3333-3333-333333333333');
select is((select count(*) from public.groups)::int, 0, 'removed creator cannot read the group');

-- Anonymous ------------------------------------------------------------------
reset role;
set local role anon;
select is((select count(*) from public.groups)::int, 0, 'anon cannot read groups');
select is((select count(*) from public.events)::int, 0, 'anon cannot read events');

select * from finish();
rollback;
