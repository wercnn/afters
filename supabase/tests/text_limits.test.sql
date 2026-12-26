-- Fix PR 4 tests: name, title and display_name limits are enforced by the database (23514 = check violation).
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

set local role authenticated;
-- Alex: seed owner of the seed group, and allowed to create groups.
select pg_temp.login('11111111-1111-1111-1111-111111111111');

-- profiles.display_name (1 to 40 after trim) ---------------------------------------
select throws_ok($$update public.profiles set display_name = repeat('a', 41) where id = '11111111-1111-1111-1111-111111111111'$$,
  '23514', null, '41-character display name is refused');
select throws_ok($$update public.profiles set display_name = '   ' where id = '11111111-1111-1111-1111-111111111111'$$,
  '23514', null, 'blank display name is refused');
select throws_ok($$update public.profiles set display_name = E'\t\n' where id = '11111111-1111-1111-1111-111111111111'$$,
  '23514', null, 'a display name of only tabs and newlines is refused');
select throws_ok($$update public.profiles set display_name = chr(160) || chr(8203) where id = '11111111-1111-1111-1111-111111111111'$$,
  '23514', null, 'a display name of only non-breaking and zero-width spaces is refused');
select throws_ok($$insert into public.groups (name, created_by) values (chr(12288) || chr(8288) || chr(65279), '11111111-1111-1111-1111-111111111111')$$,
  '23514', null, 'a group name of only an ideographic space, word joiner and byte-order mark is refused');
select throws_ok($$insert into public.groups (name, created_by) values (E'\t', '11111111-1111-1111-1111-111111111111')$$,
  '23514', null, 'a group name of only a tab is refused');
select lives_ok($$update public.profiles set display_name = repeat('a', 40) where id = '11111111-1111-1111-1111-111111111111'$$,
  '40-character display name is accepted');
select lives_ok($$update public.profiles set display_name = repeat('😀', 40) where id = '11111111-1111-1111-1111-111111111111'$$,
  '40 emoji are accepted (counted as characters)');
select lives_ok($$update public.profiles set display_name = 'Zoë 李雷 Ольга' where id = '11111111-1111-1111-1111-111111111111'$$,
  'non-Latin names are accepted');

-- groups.name (1 to 60 after trim) -------------------------------------------------
select throws_ok($$insert into public.groups (name, created_by) values (repeat('g', 61), '11111111-1111-1111-1111-111111111111')$$,
  '23514', null, '61-character group name is refused');
select throws_ok($$insert into public.groups (name, created_by) values ('   ', '11111111-1111-1111-1111-111111111111')$$,
  '23514', null, 'blank group name is refused');
select lives_ok($$insert into public.groups (name, created_by) values (repeat('g', 60), '11111111-1111-1111-1111-111111111111')$$,
  '60-character group name is accepted');
select lives_ok($$insert into public.groups (name, created_by) values ('Les amis 🍻 友達', '11111111-1111-1111-1111-111111111111')$$,
  'emoji and non-Latin group names are accepted');

-- events.title (1 to 80 after trim) ------------------------------------------------
select throws_ok($$insert into public.events (group_id, title, date, created_by)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', repeat('e', 81), '2026-12-01', '11111111-1111-1111-1111-111111111111')$$,
  '23514', null, '81-character event title is refused');
select throws_ok($$insert into public.events (group_id, title, date, created_by)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '   ', '2026-12-01', '11111111-1111-1111-1111-111111111111')$$,
  '23514', null, 'blank event title is refused');
select lives_ok($$insert into public.events (group_id, title, date, created_by)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', repeat('e', 80), '2026-12-01', '11111111-1111-1111-1111-111111111111')$$,
  '80-character event title is accepted');
select lives_ok($$insert into public.events (group_id, title, date, created_by)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Soirée 🎉 誕生日', '2026-12-01', '11111111-1111-1111-1111-111111111111')$$,
  'emoji and non-Latin event titles are accepted');

select * from finish();
rollback;
