# ADR-0013: RLS design

- Status: accepted
- Date: 2026-12-25
- Tasks: 0.5b, 0.5c, 1.1
- PRs: #6, #7, #9
- Docs affected: docs/data-model.md, docs/auth-and-privacy.md
- Amended by: ADR-0021 (only users on `private.group_creators` may insert into `groups`)
- Amended 2026-12-26 (task 1.6ia, owner's decision): a photo may be deleted by its uploader **or an owner of its group**, nobody else. Migration `20261226120000_photo_delete_owner.sql` adds `private.is_event_owner(eid)` and replaces the policy "photos: uploader deletes" with "photos: uploader or group owner deletes". Group owners moderate their group's photos; uploaders keep control of their own.

## Context
Task 0.5b says: members read and write only their own groups' data, only the uploader deletes their photo, only the owner changes events, and jobs and embeddings are service-role only. Policies that query `group_members` from inside a `group_members` policy recurse. Face embeddings and emails live in tables that members otherwise need to read.

## Decision
- Membership checks are `SECURITY DEFINER` SQL functions in a `private` schema, which PostgREST doesn't expose and only `authenticated` can execute.
- Embeddings and emails are hidden with column-level grants (`faces.embedding`, `profiles.email`), not by splitting tables. `jobs` and `user_face_profiles` get no client grants at all.
- Clients can set only the columns they need. Group inserts can't set `invite_code`, owners can update only `role` on memberships, and photo inserts are limited to the upload columns with `storage_key` under `events/<event_id>/originals/`. Face clusters and face-matching consent change only through server routes, because those changes need checks across several rows (who may confirm whom) and must delete data at the same time.
- Clients can change only the group's `name` and an event's `title` and `date`. They can't set event status.
- A trigger stops a client from removing or demoting a group's last owner (0.5c). As a result no client action can empty a group, so a creator can't reclaim a group everyone else has left. `photos.storage_key` is unique, so one row can't claim another member's original.
- "Owner" means the group owner. Members can create events, but only the owner can change or delete them.
- Joining a group by invite code isn't a client policy. It goes through a server route using the service role (task 1.1), because a non-member can't see the group.
- RLS is tested with pgTAP (`supabase test db`), which the Supabase CLI already ships, so no extra tools are needed.

## Alternatives considered
- Separate `face_embeddings` table. This is cleaner isolation, but it means an extra join for the worker and a schema change for little gain once column grants are in place.
- Inline `exists (…group_members…)` in every policy. This recurses on `group_members` and repeats the same SQL in a dozen places.

## Consequences
Clients must list columns when selecting from `faces` and `profiles`. Policies stay short and readable. Any new table needs a matching helper or policy, plus a row in the policy table in `docs/data-model.md`.
