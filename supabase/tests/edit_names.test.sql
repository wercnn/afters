-- 1.8ydb: who may rename the group and a person. Seed: Alex (owner) and Sam (member) in "The Regulars". The rules are RLS:
-- the group's owner renames the group, and everyone changes only their own display name.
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
with r as (update public.profiles set display_name = 'Not Alex' where id = '11111111-1111-1111-1111-111111111111' returning 1)
select is((select count(*) from r)::int, 0, 'nobody updates someone else''s display name');
with r as (update public.profiles set display_name = 'Sam 🎉 誕生日' where id = '22222222-2222-2222-2222-222222222222' returning 1)
select is((select count(*) from r)::int, 1, 'you update your own display name (emoji and non-Latin text)');

-- Alex, the owner
select pg_temp.login('11111111-1111-1111-1111-111111111111');
with r as (update public.groups set name = 'Soirée 🎉 誕生日' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' returning 1)
select is((select count(*) from r)::int, 1, 'the owner renames the group');

-- An event's date (the seeded Friendsgiving): the owner may change it, a member may not
with r as (update public.events set date = '2026-12-02' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 1, 'the owner changes an event''s date');
select pg_temp.login('22222222-2222-2222-2222-222222222222');
with r as (update public.events set date = '2026-12-03' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 0, 'a member cannot change an event''s date');

-- Someone signed out (no claims): nothing at all
select set_config('request.jwt.claims', '', true);
reset role;
set local role anon;
with r as (update public.groups set name = 'x' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' returning 1)
select is((select count(*) from r)::int, 0, 'signed out updates no group row');
with r as (update public.events set date = '2026-12-04' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 0, 'signed out updates no event row');

select * from finish();
rollback;
