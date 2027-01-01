-- 1.8yhb: leaving a group and removing a member. Uses the seed: Alex (owner) and Sam (member) in "The Regulars".
-- Adds Jo (a second member) and Kit (a third member).
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-4444-444444444444',
        'authenticated', 'authenticated', 'jo@example.com', '{}', '{}', now(), now()),
       ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555555',
        'authenticated', 'authenticated', 'kit@example.com', '{}', '{}', now(), now());
insert into public.group_members (group_id, user_id, role) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '44444444-4444-4444-4444-444444444444', 'member'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '55555555-5555-5555-5555-555555555555', 'member');
insert into public.photos (id, event_id, uploader_id, storage_key, sha256, status) values
  ('99999999-0000-0000-0000-0000000000b1', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '55555555-5555-5555-5555-555555555555', 'k/b1', 'sha-b1', 'ready');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.is_member(uid uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.group_members where group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and user_id = uid);
$$;

set local role authenticated;

-- Signed out (no user in the token): 0 rows.
select set_config('request.jwt.claims', '', true);
delete from public.group_members where user_id = '44444444-4444-4444-4444-444444444444';
reset role;
select ok(pg_temp.is_member('44444444-4444-4444-4444-444444444444'), 'signed out: nobody is removed');
set local role authenticated;

-- A member removing someone else: 0 rows.
select pg_temp.login('22222222-2222-2222-2222-222222222222');
delete from public.group_members where user_id = '44444444-4444-4444-4444-444444444444';
reset role;
select ok(pg_temp.is_member('44444444-4444-4444-4444-444444444444'), 'a member cannot remove someone else');
set local role authenticated;
delete from public.group_members where user_id = '11111111-1111-1111-1111-111111111111';
reset role;
select ok(pg_temp.is_member('11111111-1111-1111-1111-111111111111'), 'a member cannot remove the owner');
set local role authenticated;

-- The only owner leaving: the last-owner trigger refuses.
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select throws_ok(
  $$delete from public.group_members where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'the only owner cannot leave (keep_an_owner trigger)');
reset role;
select ok(pg_temp.is_member('11111111-1111-1111-1111-111111111111'), 'the owner is still a member');
set local role authenticated;

-- The owner removes a member: ok. The member's photo stays.
delete from public.group_members where user_id = '44444444-4444-4444-4444-444444444444';
reset role;
select ok(not pg_temp.is_member('44444444-4444-4444-4444-444444444444'), 'the owner can remove a member');
set local role authenticated;

-- A member leaves: ok.
select pg_temp.login('22222222-2222-2222-2222-222222222222');
delete from public.group_members where user_id = '22222222-2222-2222-2222-222222222222';
reset role;
select ok(not pg_temp.is_member('22222222-2222-2222-2222-222222222222'), 'a member can leave');

-- Kit leaves: their photo stays (only the membership row goes).
set local role authenticated;
select pg_temp.login('55555555-5555-5555-5555-555555555555');
delete from public.group_members where user_id = '55555555-5555-5555-5555-555555555555';
reset role;
select ok(not pg_temp.is_member('55555555-5555-5555-5555-555555555555'), 'another member can leave');
select is((select count(*) from public.photos where id = '99999999-0000-0000-0000-0000000000b1')::int, 1, 'a leaving member''s photo stays');

-- The anon role has no policy: 0 rows.
set local role anon;
delete from public.group_members;
reset role;
select ok(pg_temp.is_member('11111111-1111-1111-1111-111111111111'), 'anon cannot delete memberships');

select * from finish();
rollback;
