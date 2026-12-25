-- Local seed: one group, one event, two users. Fixed IDs so tests can refer to them.
-- Users sign in with the email OTP flow (codes go to the local mail catcher).

insert into auth.users (
  instance_id, id, aud, role, email, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111',
   'authenticated', 'authenticated', 'alex@example.com', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222',
   'authenticated', 'authenticated', 'sam@example.com', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');

-- profiles rows are created by the on_auth_user_created trigger.
update public.profiles set display_name = 'Alex' where id = '11111111-1111-1111-1111-111111111111';
update public.profiles set display_name = 'Sam' where id = '22222222-2222-2222-2222-222222222222';

insert into public.groups (id, name, invite_code, created_by) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'The Regulars', 'seedinvite01', '11111111-1111-1111-1111-111111111111');

insert into public.group_members (group_id, user_id, role) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '22222222-2222-2222-2222-222222222222', 'member');

insert into public.events (id, group_id, title, date, created_by) values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
   'Friendsgiving', '2026-11-26', '11111111-1111-1111-1111-111111111111');

-- Alex may create groups (1.8f, ADR-0021). In production the owner is added with `make allow-group-creator`.
insert into private.group_creators (user_id) values ('11111111-1111-1111-1111-111111111111');
