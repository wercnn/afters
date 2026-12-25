-- 0.5b: row-level security policies (ADR-0013).
-- Members read/write only their groups' data; only the uploader deletes a photo; only the group owner
-- changes events; jobs and embeddings are service-role only (the service role bypasses RLS).

-- Helpers live in a schema PostgREST doesn't expose. SECURITY DEFINER avoids RLS recursion on group_members.
create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.is_group_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m where m.group_id = gid and m.user_id = auth.uid());
$$;

create or replace function private.is_group_owner(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m
                 where m.group_id = gid and m.user_id = auth.uid() and m.role = 'owner');
$$;

create or replace function private.is_event_member(eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e join public.group_members m on m.group_id = e.group_id
                 where e.id = eid and m.user_id = auth.uid());
$$;

create or replace function private.is_photo_member(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.photos p join public.events e on e.id = p.event_id
                 join public.group_members m on m.group_id = e.group_id
                 where p.id = pid and m.user_id = auth.uid());
$$;

create or replace function private.is_face_member(fid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.faces f join public.photos p on p.id = f.photo_id
                 join public.events e on e.id = p.event_id
                 join public.group_members m on m.group_id = e.group_id
                 where f.id = fid and m.user_id = auth.uid());
$$;

create or replace function private.shares_group_with(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members a join public.group_members b on b.group_id = a.group_id
                 where a.user_id = auth.uid() and b.user_id = uid);
$$;

create or replace function private.group_has_members(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m where m.group_id = gid);
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- The trigger function needs no direct callers (review of PR #5).
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Column-level grants: hide emails and embeddings from clients ------------

revoke select, update on public.profiles from anon, authenticated;
grant select (id, display_name, face_matching_consent, hidden_from_awards, created_at) on public.profiles to authenticated;
-- face_matching_consent is changed only by server routes, which also delete face data (tasks 2.3, 2.5).
grant update (display_name, hidden_from_awards) on public.profiles to authenticated;

-- Clients may not pick invite codes, swap membership rows, or set storage/worker columns on photos.
revoke insert on public.groups from authenticated;
grant insert (name, created_by) on public.groups to authenticated;
revoke update on public.group_members from authenticated;
grant update (role) on public.group_members to authenticated;
revoke insert, update on public.photos from authenticated;
grant insert (event_id, uploader_id, storage_key, original_filename, mime_type, bytes, sha256) on public.photos to authenticated;

-- Face clusters are named, confirmed and merged only through server routes (task 2.3).
revoke insert, update, delete on public.face_clusters from authenticated;

revoke all on public.faces from anon, authenticated;
grant select (id, photo_id, bbox, det_score, cluster_id, user_id, created_at) on public.faces to authenticated;

revoke all on public.user_face_profiles, public.jobs from anon, authenticated;

revoke update on public.awards from authenticated;
grant update (hidden) on public.awards to authenticated;

-- profiles ------------------------------------------------------------------
create policy "profiles: read self and co-members" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_group_with(id));
create policy "profiles: update self" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- groups --------------------------------------------------------------------
create policy "groups: members read" on public.groups for select to authenticated
  using (private.is_group_member(id) or created_by = (select auth.uid()));
create policy "groups: create as self" on public.groups for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "groups: owner updates" on public.groups for update to authenticated
  using (private.is_group_owner(id)) with check (private.is_group_owner(id));
create policy "groups: owner deletes" on public.groups for delete to authenticated
  using (private.is_group_owner(id));

-- group_members (joining by invite code goes through a server route, task 1.1) --
create policy "group_members: members read" on public.group_members for select to authenticated
  using (private.is_group_member(group_id));
create policy "group_members: creator becomes owner" on public.group_members for insert to authenticated
  with check (user_id = (select auth.uid()) and role = 'owner'
              and exists (select 1 from public.groups g where g.id = group_id and g.created_by = (select auth.uid()))
              and not private.group_has_members(group_id));
create policy "group_members: owner changes roles" on public.group_members for update to authenticated
  using (private.is_group_owner(group_id)) with check (private.is_group_owner(group_id));
create policy "group_members: leave or owner removes" on public.group_members for delete to authenticated
  using (user_id = (select auth.uid()) or private.is_group_owner(group_id));

-- events --------------------------------------------------------------------
create policy "events: members read" on public.events for select to authenticated
  using (private.is_group_member(group_id));
create policy "events: members create" on public.events for insert to authenticated
  with check (private.is_group_member(group_id) and created_by = (select auth.uid()));
create policy "events: owner updates" on public.events for update to authenticated
  using (private.is_group_owner(group_id)) with check (private.is_group_owner(group_id));
create policy "events: owner deletes" on public.events for delete to authenticated
  using (private.is_group_owner(group_id));

-- event_attendees -----------------------------------------------------------
create policy "event_attendees: members read" on public.event_attendees for select to authenticated
  using (private.is_event_member(event_id));
create policy "event_attendees: mark self" on public.event_attendees for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_event_member(event_id));
create policy "event_attendees: unmark self" on public.event_attendees for delete to authenticated
  using (user_id = (select auth.uid()));

-- photos (status/metadata updates come from the worker via service role) ---
create policy "photos: members read" on public.photos for select to authenticated
  using (private.is_event_member(event_id));
create policy "photos: members upload as self" on public.photos for insert to authenticated
  with check (uploader_id = (select auth.uid()) and private.is_event_member(event_id) and status = 'processing'
              and storage_key like 'events/' || event_id::text || '/originals/%');
create policy "photos: uploader deletes" on public.photos for delete to authenticated
  using (uploader_id = (select auth.uid()));

-- face_clusters (written by the worker and by server routes in task 2.3) ---
create policy "face_clusters: members read" on public.face_clusters for select to authenticated
  using (private.is_event_member(event_id));

-- faces (no embedding column for clients; writes via service role) --------
create policy "faces: members read" on public.faces for select to authenticated
  using (private.is_photo_member(photo_id));

-- person_attributes ---------------------------------------------------------
create policy "person_attributes: members read" on public.person_attributes for select to authenticated
  using (private.is_face_member(face_id));

-- awards --------------------------------------------------------------------
create policy "awards: members read" on public.awards for select to authenticated
  using (private.is_event_member(event_id));
create policy "awards: members hide" on public.awards for update to authenticated
  using (private.is_event_member(event_id)) with check (private.is_event_member(event_id));

-- user_face_profiles, jobs: no policies (service role only).

-- FK indexes for cascades / set-null on delete (review of PR #5) -----------
create index awards_user_id_idx on public.awards (user_id);
create index user_face_profiles_group_id_idx on public.user_face_profiles (group_id);
create index face_clusters_suggested_user_id_idx on public.face_clusters (suggested_user_id);
create index face_clusters_suggested_by_idx on public.face_clusters (suggested_by);
create index face_clusters_confirmed_user_id_idx on public.face_clusters (confirmed_user_id);
create index photos_duplicate_of_idx on public.photos (duplicate_of);
create index groups_created_by_idx on public.groups (created_by);
create index events_created_by_idx on public.events (created_by);
