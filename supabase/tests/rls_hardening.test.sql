-- 0.5c tests: last-owner guard, unique storage keys, anon access to sensitive tables.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into public.photos (id, event_id, uploader_id, storage_key, sha256) values
  ('99999999-0000-0000-0000-000000000001', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
   '11111111-1111-1111-1111-111111111111', 'events/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/originals/alex.jpg', 'sha-1');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- Anonymous: nothing from the sensitive tables -----------------------------
set local role anon;
select is((select count(*) from public.photos)::int, 0, 'anon cannot read photos');
select throws_ok('select id from public.faces', '42501', null, 'anon cannot read faces');
select throws_ok('select id from public.profiles', '42501', null, 'anon cannot read profiles');
select is((select count(*) from public.awards)::int, 0, 'anon cannot read awards');
reset role;

-- Member (Sam) --------------------------------------------------------------
set local role authenticated;
select pg_temp.login('22222222-2222-2222-2222-222222222222');

select throws_ok(
  $$insert into public.photos (event_id, uploader_id, storage_key, sha256)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222',
            'events/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/originals/alex.jpg', 'sha-2')$$,
  '23505', null, 'a photo row cannot claim another member''s original');
select lives_ok(
  $$delete from public.group_members where user_id = '22222222-2222-2222-2222-222222222222'$$,
  'a member can leave');

-- Owner (Alex) --------------------------------------------------------------
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select throws_ok(
  $$update public.group_members set role = 'member' where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'the only owner cannot demote themselves');
-- The delete policy stops an owner leaving (0 rows, no error), so the row is still there.
delete from public.group_members where user_id = '11111111-1111-1111-1111-111111111111';
select is((select count(*) from public.group_members where user_id = '11111111-1111-1111-1111-111111111111')::int, 1,
          'the only owner cannot leave');

-- With a second owner, the first can step down.
reset role;
insert into public.group_members (group_id, user_id, role)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '22222222-2222-2222-2222-222222222222', 'owner');
set local role authenticated;
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select lives_ok(
  $$update public.group_members set role = 'member' where user_id = '11111111-1111-1111-1111-111111111111'$$,
  'an owner can step down when another owner exists');

select pg_temp.login('22222222-2222-2222-2222-222222222222');
delete from public.group_members where user_id = '22222222-2222-2222-2222-222222222222';
select is((select count(*) from public.group_members where user_id = '22222222-2222-2222-2222-222222222222')::int, 1,
          'the remaining owner cannot remove themselves after the other stepped down');
select lives_ok($$delete from public.groups where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  'owner can delete the group (member cascade is not blocked by the owner guard)');
reset role;
select is((select count(*) from public.group_members where group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::int, 0,
          'deleting the group removed its members');

-- Constraint names and indexes other code relies on --------------------------
select has_unique('public', 'photos', 'photos has unique constraints');
select is((select count(*) from pg_constraint
           where conrelid = 'public.photos'::regclass and contype = 'u'
             and conname in ('photos_event_id_sha256_key', 'photos_storage_key_key'))::int, 2,
          'photos_event_id_sha256_key and photos_storage_key_key exist (web/app/api/uploads/complete maps 23505 by these names)');
select has_index('public', 'jobs', 'jobs_build_zip_event_idx', 'jobs_build_zip_event_idx exists');
select has_index('public', 'jobs', 'jobs_process_photo_photo_idx', 'jobs_process_photo_photo_idx exists');

select * from finish();
rollback;
