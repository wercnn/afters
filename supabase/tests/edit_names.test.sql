-- 1.8yd: who may rename what. Seed: Alex (owner) and Sam (member) in "The Regulars" (event Friendsgiving). The rules are RLS:
-- events and groups by the group's owner, profiles by their own user. (A member changing an event title is also in rls.test.sql.)
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

set local role authenticated;
-- Sam, a plain member
select pg_temp.login('22222222-2222-2222-2222-222222222222');
with r as (update public.groups set name = 'Sam was here' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' returning 1)
select is((select count(*) from r)::int, 0, 'a member updates no group row');
with r as (update public.events set title = 'Sam was here' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 0, 'a member updates no event row');
with r as (update public.profiles set display_name = 'Not Alex' where id = '11111111-1111-1111-1111-111111111111' returning 1)
select is((select count(*) from r)::int, 0, 'nobody updates someone else''s display name');
with r as (update public.profiles set display_name = 'Sam 🎉 誕生日' where id = '22222222-2222-2222-2222-222222222222' returning 1)
select is((select count(*) from r)::int, 1, 'you update your own display name (emoji and non-Latin text)');

-- Alex, the owner
select pg_temp.login('11111111-1111-1111-1111-111111111111');
with r as (update public.groups set name = 'Soirée 🎉 誕生日' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' returning 1)
select is((select count(*) from r)::int, 1, 'the owner renames the group');
with r as (update public.events set title = 'Soirée 🎉', date = '2026-12-01' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 1, 'the owner changes an event''s title and date');
select throws_ok($$update public.events set group_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'$$,
  '42501', null, 'only title and date can be updated on an event');

-- Someone signed out (no claims): nothing at all
select set_config('request.jwt.claims', '', true);
reset role;
set local role anon;
with r as (update public.groups set name = 'x' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' returning 1)
select is((select count(*) from r)::int, 0, 'signed out updates no group row');

select * from finish();
rollback;
