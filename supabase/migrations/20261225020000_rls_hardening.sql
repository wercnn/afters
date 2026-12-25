-- 0.5c: RLS hardening split from 0.5b (ADR-0013).

-- A group always keeps at least one owner (clients only; cascades from deleting a group or user run as
-- postgres/service role and are not blocked). Service-role routes (join in 1.1, account deletion in 2.5)
-- skip this check and must keep an owner themselves.
-- The per-group advisory lock serialises concurrent step-downs so two owners can't both leave at once.
create or replace function private.keep_an_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner') then
    perform pg_advisory_xact_lock(hashtext('group_owner:' || old.group_id::text));
  end if;
  if current_user = 'authenticated' and old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner')
     and not exists (select 1 from public.group_members m
                     where m.group_id = old.group_id and m.role = 'owner' and m.user_id <> old.user_id) then
    raise exception 'a group must keep at least one owner' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger group_members_keep_an_owner before update or delete on public.group_members
  for each row execute function private.keep_an_owner();

-- Each photo row owns its storage object: no second row may point at another member's original.
alter table public.photos add constraint photos_storage_key_key unique (storage_key);

-- FK indexes for cascades / set-null on delete (review of PR #5) -----------
create index awards_user_id_idx on public.awards (user_id);
create index user_face_profiles_group_id_idx on public.user_face_profiles (group_id);
create index face_clusters_suggested_user_id_idx on public.face_clusters (suggested_user_id);
create index face_clusters_suggested_by_idx on public.face_clusters (suggested_by);
create index face_clusters_confirmed_user_id_idx on public.face_clusters (confirmed_user_id);
create index photos_duplicate_of_idx on public.photos (duplicate_of);
create index groups_created_by_idx on public.groups (created_by);
create index events_created_by_idx on public.events (created_by);
