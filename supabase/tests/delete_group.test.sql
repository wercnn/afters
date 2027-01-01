-- 1.8yhd: who may delete a group, and what goes with it. Seed: Alex (owner), Sam (member), "The Regulars".
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
insert into public.events (id, group_id, title, date, created_by)
values ('eeeeeeee-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Second night', '2026-12-01', '11111111-1111-1111-1111-111111111111');
insert into public.user_face_profiles (user_id, group_id, centroid, n_faces)
values ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array_fill(0.1::real, array[512])::extensions.vector, 1);
insert into public.photos (id, event_id, uploader_id, storage_key, sha256, status) values
  ('99999999-0000-0000-0000-0000000000c1', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222', 'k/c1', 'sha-c1', 'ready'),
  ('99999999-0000-0000-0000-0000000000c2', 'eeeeeeee-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'k/c2', 'sha-c2', 'ready');
create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.n(q text) returns bigint language plpgsql security definer as $$
declare r bigint; begin execute q into r; return r; end $$;
set local role authenticated;
-- Signed out: 0 rows.
select set_config('request.jwt.claims', '', true);
delete from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
reset role;
select is(pg_temp.n($$select count(*) from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$), 1::bigint, 'signed out: the group stays');
set local role authenticated;
-- A member: 0 rows.
select pg_temp.login('22222222-2222-2222-2222-222222222222');
delete from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
reset role;
select is(pg_temp.n($$select count(*) from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$), 1::bigint, 'a member cannot delete the group');
set local role authenticated;
-- The owner: the group and everything in it goes.
select pg_temp.login('11111111-1111-1111-1111-111111111111');
delete from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
reset role;
select is(pg_temp.n($$select count(*) from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$), 0::bigint, 'the owner deletes the group');
select is(pg_temp.n($$select count(*) from public.events where group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$), 0::bigint, 'its events go');
select is(pg_temp.n($$select count(*) from public.photos where id::text like '99999999-0000-0000-0000-0000000000c%'$$), 0::bigint, 'its photos go');
select is(pg_temp.n($$select count(*) from public.group_members where group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$), 0::bigint, 'its members go');
select is(pg_temp.n($$select count(*) from public.user_face_profiles where group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$), 0::bigint, 'its face profiles go');
select is(pg_temp.n($$select count(*) from public.profiles where id in ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222')$$), 2::bigint, 'the people themselves stay');
select * from finish();
rollback;
