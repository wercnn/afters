-- 1.8yda: who may change an event's name and date. Seed: Alex (owner) and Sam (member) in "The Regulars" (event Friendsgiving).
-- The rule is RLS: the group's owner only. (A member changing an event title is also in rls.test.sql.)
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

set local role authenticated;
select pg_temp.login('22222222-2222-2222-2222-222222222222');
with r as (update public.events set title = 'Sam was here', date = '2026-12-02' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 0, 'a member updates no event row');

select pg_temp.login('11111111-1111-1111-1111-111111111111');
with r as (update public.events set title = 'Soirée 🎉 誕生日', date = '2026-12-01' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 1, 'the owner changes an event''s title and date (emoji and non-Latin text)');
reset role;
set local role anon;
with r as (update public.events set title = 'x' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' returning 1)
select is((select count(*) from r)::int, 0, 'signed out updates no event row');

select * from finish();
rollback;
