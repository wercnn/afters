-- 1.6ia: who may delete a photo. Uses the seed: Alex (owner) and Sam (member) in "The Regulars", event
-- Friendsgiving. Adds Jo (a second member) and Casey (owner of another group only).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333333',
        'authenticated', 'authenticated', 'casey@example.com', '{}', '{}', now(), now()),
       ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-4444-444444444444',
        'authenticated', 'authenticated', 'jo@example.com', '{}', '{}', now(), now());
insert into public.groups (id, name, created_by)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other group', '33333333-3333-3333-3333-333333333333');
insert into public.group_members (group_id, user_id, role) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '33333333-3333-3333-3333-333333333333', 'owner'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '44444444-4444-4444-4444-444444444444', 'member');

-- Sam's photos p1..p3 and Alex's photo p4, all in Friendsgiving.
insert into public.photos (id, event_id, uploader_id, storage_key, sha256, status) values
  ('99999999-0000-0000-0000-0000000000a1', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222', 'k/a1', 'sha-a1', 'ready'),
  ('99999999-0000-0000-0000-0000000000a2', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222', 'k/a2', 'sha-a2', 'ready'),
  ('99999999-0000-0000-0000-0000000000a3', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222', 'k/a3', 'sha-a3', 'ready'),
  ('99999999-0000-0000-0000-0000000000a4', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '11111111-1111-1111-1111-111111111111', 'k/a4', 'sha-a4', 'ready');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.exists_photo(pid uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.photos where id = pid);
$$;

set local role authenticated;

-- Casey: owner, but of another group. Can't delete.
select pg_temp.login('33333333-3333-3333-3333-333333333333');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a1';
reset role;
select ok(pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a1'), 'a non-member (owner elsewhere) cannot delete');
set local role authenticated;

-- Jo: another member of the group. Can't delete Sam's photo.
select pg_temp.login('44444444-4444-4444-4444-444444444444');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a1';
reset role;
select ok(pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a1'), 'another member cannot delete someone else''s photo');
set local role authenticated;

-- Sam: a member, deletes their own photo but not the owner's.
select pg_temp.login('22222222-2222-2222-2222-222222222222');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a4';
reset role;
select ok(pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a4'), 'a member cannot delete the owner''s photo');
set local role authenticated;
select pg_temp.login('22222222-2222-2222-2222-222222222222');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a1';
reset role;
select ok(not pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a1'), 'the uploader can delete their own photo');
set local role authenticated;

-- Alex: the group owner, deletes a member's photo.
select pg_temp.login('11111111-1111-1111-1111-111111111111');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a2';
reset role;
select ok(not pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a2'), 'the group owner can delete a member''s photo');

-- An owner who is demoted loses the right; a member promoted to owner gains it.
update public.group_members set role = 'member' where user_id = '11111111-1111-1111-1111-111111111111'
  and group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
update public.group_members set role = 'owner' where user_id = '44444444-4444-4444-4444-444444444444'
  and group_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set local role authenticated;
select pg_temp.login('11111111-1111-1111-1111-111111111111');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a3';
reset role;
select ok(pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a3'), 'a demoted owner cannot delete a member''s photo');
set local role authenticated;
select pg_temp.login('44444444-4444-4444-4444-444444444444');
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a3';
reset role;
select ok(not pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a3'), 'a promoted owner can delete a member''s photo');

-- Signed out (anon) can't delete anything, and the helper isn't callable by anon.
set local role anon;
select set_config('request.jwt.claims', '', true);
delete from public.photos where id = '99999999-0000-0000-0000-0000000000a4';
reset role;
select ok(pg_temp.exists_photo('99999999-0000-0000-0000-0000000000a4'), 'signed out (anon) cannot delete photos');
select ok(not has_function_privilege('anon', 'private.is_event_owner(uuid)', 'execute'), 'anon cannot run is_event_owner');

select * from finish();
rollback;
