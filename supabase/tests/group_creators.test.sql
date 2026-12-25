-- 1.8f tests: only users on private.group_creators can create groups (ADR-0021).
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- Alex (seed owner) is allowed; Sam is not. The seed adds Alex locally.
reset role;
delete from private.group_creators where user_id = '22222222-2222-2222-2222-222222222222';

set local role authenticated;

-- Not allowed: Sam -----------------------------------------------------------
select pg_temp.login('22222222-2222-2222-2222-222222222222');
select is(public.can_create_groups(), false, 'a user not on the list sees can_create_groups = false');
select throws_ok(
  $$insert into public.groups (name, created_by) values ('Sam''s group', '22222222-2222-2222-2222-222222222222')$$,
  '42501', null, 'a user not on the list cannot create a group');
select throws_ok($$select public.allow_group_creator('22222222-2222-2222-2222-222222222222')$$,
  '42501', null, 'a signed-in user cannot add themselves to the list');
select throws_ok($$select count(*) from private.group_creators$$, '42501', null, 'the list is not readable by users');

-- Allowed: Alex ---------------------------------------------------------------
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select is(public.can_create_groups(), true, 'a user on the list sees can_create_groups = true');
select lives_ok(
  $$insert into public.groups (name, created_by) values ('Alex''s second group', '11111111-1111-1111-1111-111111111111')$$,
  'a user on the list can create a group');
select lives_ok(
  $$insert into public.group_members (group_id, user_id, role)
    select g.id, '11111111-1111-1111-1111-111111111111', 'owner' from public.groups g where g.name = 'Alex''s second group'$$,
  'and becomes its owner');
select is((select m.role from public.group_members m join public.groups g on g.id = m.group_id
           where g.name = 'Alex''s second group'), 'owner', 'the creator''s membership is the owner role');
select throws_ok(
  $$insert into public.groups (name, created_by) values ('Posing as Sam', '22222222-2222-2222-2222-222222222222')$$,
  '42501', null, 'even an allowed user can only create groups as themselves');

-- Anonymous --------------------------------------------------------------------
reset role;
set local role anon;
select throws_ok($$select public.can_create_groups()$$, '42501', null, 'anon cannot call can_create_groups');

-- Service role can add someone (owner's script, e2e setup) ---------------------
reset role;
set local role service_role;
select lives_ok($$select public.allow_group_creator('22222222-2222-2222-2222-222222222222')$$,
  'the service role can add a user to the list');

-- Deleting a user removes them from the list (cascade from auth.users).
reset role;
insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-4444-444444444444',
        'authenticated', 'authenticated', 'dana@example.com', '{}', '{}', now(), now());
insert into private.group_creators (user_id) values ('44444444-4444-4444-4444-444444444444');
delete from auth.users where id = '44444444-4444-4444-4444-444444444444';
select is((select count(*) from private.group_creators where user_id = '44444444-4444-4444-4444-444444444444')::int, 0,
  'deleting a user removes them from the allow-list');

select * from finish();
rollback;
