-- 1.8yhc: the owner makes a new invite link. Seed: Alex (owner) and Sam (member) in "The Regulars" (code seedinvite01).
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- What the join page does: find the group by code (it uses the service role, so no RLS).
create function pg_temp.find(c text) returns uuid language sql security definer as $$
  select id from public.groups where invite_code = c;
$$;
create temp table result (code text);
grant all on result to public;

set local role authenticated;

-- A member: refused.
select pg_temp.login('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.new_invite_code('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, '42501', null, 'a member cannot make a new code');

-- Signed in as nobody the group knows: refused.
select pg_temp.login('99999999-9999-9999-9999-999999999999');
select throws_ok($$select public.new_invite_code('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, '42501', null, 'a stranger cannot make a new code');

-- Clients still cannot write the column directly.
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select throws_ok($$update public.groups set invite_code = 'hackedcode00' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '42501', null, 'the owner cannot update invite_code directly');

-- The owner.
insert into result select public.new_invite_code('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
reset role;
select matches((select code from result), '^[0-9a-f]{12}$', 'the new code is 12 hex characters');
select isnt((select code from result), 'seedinvite01', 'it differs from the old code');
select is(pg_temp.find('seedinvite01'), null, 'the old code no longer finds the group');
select is(pg_temp.find((select code from result)), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'the new code finds the group');

-- Signed out.
set local role anon;
select throws_ok($$select public.new_invite_code('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, '42501', null, 'anon cannot call it');
reset role;

select * from finish();
rollback;
