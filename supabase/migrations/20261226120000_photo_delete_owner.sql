-- 1.6ia: a photo may be deleted by its uploader or by an owner of the photo's group, nobody else (owner's
-- decision of 2026-12-26; ADR-0013 amended). The app deletes as the signed-in user, so this policy is the check.

create or replace function private.is_event_owner(eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e join public.group_members m on m.group_id = e.group_id
                 where e.id = eid and m.user_id = auth.uid() and m.role = 'owner');
$$;
revoke execute on function private.is_event_owner(uuid) from public, anon;
grant execute on function private.is_event_owner(uuid) to authenticated;

drop policy "photos: uploader deletes" on public.photos;
create policy "photos: uploader or group owner deletes" on public.photos for delete to authenticated
  using (uploader_id = (select auth.uid()) or private.is_event_owner(event_id));
