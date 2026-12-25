-- Only allowed users may create groups (task 1.8f, ADR-0021). Everyone else joins by invite, so a stranger who
-- signs up can't start a group and use the owner's storage. Enforced by RLS, not just by hiding the button.

create table private.group_creators (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
-- The private schema isn't exposed by the API; still, no client role may touch the list directly.
revoke all on private.group_creators from public, anon, authenticated;

-- True if the signed-in user may create groups. SECURITY DEFINER so it can read the private list.
create or replace function private.can_create_groups() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.group_creators c where c.user_id = (select auth.uid()));
$$;

-- The same check for the web app (shows "Start a group" only when it would work). Answers only for the caller.
create or replace function public.can_create_groups() returns boolean
language sql stable security invoker set search_path = '' as $$
  select private.can_create_groups();
$$;
revoke execute on function public.can_create_groups() from public, anon;
grant execute on function public.can_create_groups() to authenticated;

-- Adding someone to the list is an admin action: service role only (owner's script, e2e setup).
create or replace function public.allow_group_creator(uid uuid) returns void
language sql volatile security definer set search_path = '' as $$
  insert into private.group_creators (user_id) values (uid) on conflict do nothing;
$$;
revoke execute on function public.allow_group_creator(uuid) from public, anon, authenticated;
grant execute on function public.allow_group_creator(uuid) to service_role;

-- Replace the open insert policy: you create as yourself AND you are on the list.
drop policy "groups: create as self" on public.groups;
create policy "groups: allowed users create as self" on public.groups for insert to authenticated
  with check (created_by = (select auth.uid()) and private.can_create_groups());
