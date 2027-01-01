# Data model

Purpose: every table, its columns and its row-level security policies. Any migration change updates this file in the same PR.

The schema supports many groups even though one friend group uses it first. Every event belongs to a group, and group membership controls access. The schema is in `supabase/migrations/`, and the local seed is in `supabase/seed.sql`.

Conventions (ADR-0012):
- Keys are uuids, except `jobs.id`, which is a bigint.
- Times are `timestamptz`.
- Statuses are `text` with a `CHECK` constraint.
- Rows cascade from their owning parent.
- RLS is on for every table.

```mermaid
erDiagram
  profiles ||--o{ group_members : ""
  groups ||--o{ group_members : ""
  groups ||--o{ events : ""
  events ||--o{ event_attendees : ""
  events ||--o{ photos : ""
  photos ||--o{ faces : ""
  events ||--o{ face_clusters : ""
  face_clusters ||--o{ faces : ""
  faces ||--o{ person_attributes : ""
  profiles ||--o{ user_face_profiles : ""
  groups ||--o{ user_face_profiles : ""
  events ||--o{ awards : ""
```

## Tables

### profiles
One row per auth user. The `on_auth_user_created` trigger creates it, copying `id` and `email` from `auth.users`.

| Column | Notes |
|---|---|
| id | = `auth.users.id`; cascades on delete |
| display_name | set on first sign-in (task 1.1); null, or 1 to 40 characters after trimming with at least one visible character (check `profiles_display_name_length`) |
| email | copied from auth |
| face_matching_consent | default false; faces are linked to a user only when this is true |
| hidden_from_awards | default false |
| created_at | |

### groups
`id`, `name` (1 to 60 characters after trimming, with at least one visible character; check `groups_name_length`), `invite_code` (unique; random 12-character default), `created_by` (set to null if the user is deleted), `created_at`.

### private.group_creators
`user_id` (primary key, references `auth.users`, cascade on delete), `added_at`. The allow-list of users who may create groups (ADR-0021). It lives in the `private` schema, which the API doesn't expose, and no client role can read or write it. `public.can_create_groups()` tells the signed-in user whether they're on it, and `public.allow_group_creator(uid)` (service role only) adds someone.

### group_members
Primary key (`group_id`, `user_id`). `role` is `owner` or `member`. `joined_at`.

### events
`id`, `group_id`, `title`, `date`, `status` (`open` | `processing` | `ready`), `created_by`, `created_at`.

### event_attendees
"I was there". Primary key (`event_id`, `user_id`), `created_at`.

### photos
| Column | Notes |
|---|---|
| id, event_id | |
| uploader_id | set to null if the uploader is deleted (ADR-0012; revisited in 2.5) |
| thumb_key | object key of the thumbnail (ADR-0006, ADR-0011) |
| original_filename, mime_type, bytes, width, height | |
| sha256 | unique per event, so exact duplicates are never stored twice |
| storage_key | unique, so each row owns its object and deleting a row can't touch another member's original |
| phash | perceptual hash (hex), used to find near-duplicates |
| taken_at_local | EXIF wall-clock time, no zone |
| taken_at_offset | EXIF offset in minutes east of UTC; null if absent |
| blur_score | Laplacian variance (higher = sharper) |
| status | `processing` \| `ready` \| `failed` \| `duplicate` |
| duplicate_of | the photo this one is a near-duplicate of |
| created_at | |

`web/app/api/uploads/complete` tells a duplicate upload (`photos_event_id_sha256_key`) from a storage-key clash (`photos_storage_key_key`) by these constraint names. `supabase/tests/rls_hardening.test.sql` fails if either is renamed.

### face_clusters
`id`, `event_id`, `suggested_user_id`, `suggested_by`, `confirmed_user_id` (all three set to null if that user is deleted), `status` (`unnamed` | `suggested` | `confirmed`), `created_at`.

### faces
`id`, `photo_id`, `bbox` (jsonb `{x,y,w,h}` in original pixels), `embedding vector(512)`, `det_score`, `cluster_id` (set to null if the cluster is deleted), `user_id` (**cascades**, so deleting a user deletes their faces), `created_at`.

### user_face_profiles
Primary key (`user_id`, `group_id`). `centroid vector(512)`, `n_faces`, `updated_at` (set by trigger). Cascades from both the user and the group.

### person_attributes
Primary key (`face_id`, `model`, `prompt_version`), which is the cache key for vision-model results (ADR-0004). `holding_drink`, `drink_type`, `smiling`, `sunglasses`, `raw_json`, `created_at`. Cascades from `faces`, so it goes when the face goes.

### jobs
Background work queue (ADR-0002). `id` (bigint identity), `type`, `payload` jsonb, `status` (`queued` | `running` | `done` | `failed`), `attempts`, `error`, `run_after`, `locked_at`, `created_at`, `updated_at` (set by trigger). Partial indexes cover queued jobs by `run_after` and running jobs by `locked_at`, which is used to find stuck jobs. Two more partial indexes serve the payload lookups: `jobs_build_zip_event_idx` on `(payload->>'event_id') where type = 'build_zip'` and `jobs_process_photo_photo_idx` on `(payload->>'photo_id') where type = 'process_photo'`.

### awards
`id`, `event_id`, `title`, `user_id` (cascades), `value` numeric, `detail` jsonb, `hidden` (default false; set by "That's wrong"), `computed_at`, `algo_version`.

## Storage key layout
- Originals: `events/<event_id>/originals/<uuid>.<ext>`. The insert policy checks the key with a regex: the name may contain only `[A-Za-z0-9_-]` plus one optional extension, so it can't contain `/` or `..`. A photo row can only point inside its own event.
- Worker outputs (thumbnails, zips) go under `events/<event_id>/`. The worker writes them with the service role.

## Deleting a user
Deleting the `auth.users` row cascades to the profile, and from there to `group_members`, `event_attendees`, `faces`, `person_attributes` (through faces), `user_face_profiles` and `awards`. It sets these links to null: `photos.uploader_id`, `groups.created_by`, `events.created_by` and the user links on `face_clusters` (ADR-0012).

## Policies
Migration `20261225010000_rls_policies.sql` (ADR-0013). Every policy applies to the `authenticated` role. `anon` has no policies, so it sees nothing. The service role, which the worker and trusted server routes use, bypasses RLS.

Membership is checked by `SECURITY DEFINER` helpers in the `private` schema, which the API doesn't expose: `is_group_member`, `is_group_owner`, `is_event_member`, `is_event_owner` (1.6ia), `is_photo_member`, `is_face_member`, `shares_group_with` and `group_has_members`. "Owner" means the group owner (`group_members.role = 'owner'`).

| Table | select | insert | update | delete |
|---|---|---|---|---|
| profiles | self + co-members | (trigger) | self; only `display_name`, `hidden_from_awards` | (cascade from auth) |
| groups | members; creator only until the first member row exists | only `name`, `created_by = self`, and only users on `private.group_creators` (ADR-0021; invite code is generated) | owner; only `name` | owner |
| group_members | members | creator adds self as owner of a group with no members yet | owner; only `role` | self (leave) or owner; the last-owner trigger stops the only owner leaving |
| events | members | members; only `group_id, title, date, created_by = self` | owner; only `title`, `date` | owner |
| event_attendees | members | self, if a member | — | self |
| photos | members | members, `uploader_id = self`, key matches `events/<event_id>/originals/<name>[.ext]`; only the upload columns | — (worker) | uploader or group owner (1.6ia, ADR-0013) |
| face_clusters | members | — (worker) | — (server routes, 2.3) | — |
| faces | members | — | — | — |
| person_attributes | members | — | — | — |
| awards | members | — | members; only `hidden` | — |
| user_face_profiles | — | — | — | — |
| jobs | — | — | — | — |

Leaving and removing (1.8yhb, ADR-0025) need no policy change: the existing delete policy lets a member delete their own row and the owner delete any row, and the trigger below stops the only owner leaving. A refused delete by RLS removes 0 rows and raises no error, so callers must count the rows. Only the `group_members` row goes; photos and everything else the person made stay. Tested in `supabase/tests/leave_remove.test.sql`. A group always keeps at least one owner. The trigger `group_members_keep_an_owner` (migration `20261225020000_rls_hardening.sql`) stops a client from demoting or removing the last owner, so no client action can empty a group. Deleting a whole group or user is not blocked. Every FK that cascades or sets null on delete is indexed. Clients are the only ones the trigger checks, so server routes that use the service role (joining in 1.1, account deletion in 2.5) must keep an owner themselves.

Text limits (migration `20261226000000_text_limits.sql`) are check constraints, so direct API writes can't bypass the app: `profiles_display_name_length` (null or 1 to 40 after `btrim`), `groups_name_length` (1 to 60), `events_title_length` (1 to 80). They count characters, so emoji and non-Latin text pass. They were added `NOT VALID` (new writes are checked at once) and validated in the same migration only if every existing row passed. Tested in `supabase/tests/text_limits.test.sql`. Each also needs at least one visible character: text made only of spaces, tabs, newlines or invisible spaces (non-breaking, en/em and other typographic spaces, zero-width characters, the ideographic space, the byte-order mark) is refused, because `btrim()` alone strips only ordinary spaces. If an existing row breaks a limit, the migration leaves that constraint `NOT VALID` (new writes are still checked) and reports it with a NOTICE in the `make deploy-db` output.

Column grants:
- Clients can't change `groups.invite_code`, `groups.created_by` or `events.status`. Server routes and the worker set them. The one exception is `public.new_invite_code(p_group uuid) returns text` (1.8yhc): security definer with an empty search_path, it raises 42501 unless `private.is_group_owner(p_group)` for `auth.uid()`, then sets `invite_code` to a fresh 12-hex-character code (the column default's recipe), retries on a unique clash, and returns it. Execute is revoked from public and anon and granted to `authenticated` only. The old code stops finding the group at once; members are untouched.
- Clients can't change `profiles.face_matching_consent`. Server routes change it so they can delete face data in the same step (tasks 2.3 and 2.5).
- When inserting a photo, clients can set only `event_id, uploader_id, storage_key, original_filename, mime_type, bytes, sha256`. The worker sets every other column.
- `profiles.email` and `faces.embedding` aren't granted to clients, so clients must name the columns they select (`select *` fails on those tables).
- `jobs` and `user_face_profiles` have no grants at all for clients.
- Joining a group by invite code goes through a server route that uses the service role (task 1.1).

Tests: `supabase/tests/rls.test.sql` and `supabase/tests/rls_hardening.test.sql` (pgTAP, run by `make test-db` as part of `make test`).

## Seed
- Users: Alex (`11111111-…`, `alex@example.com`, owner) and Sam (`22222222-…`, `sam@example.com`, member).
- Group: "The Regulars" (`aaaaaaaa-…`, invite code `seedinvite01`).
- Event: "Friendsgiving" (`eeeeeeee-…`).
- Alex is on `private.group_creators`, so he may create groups locally (ADR-0021).

## Related decisions
ADR-0002, ADR-0004, ADR-0006, ADR-0011, ADR-0012, ADR-0013

## Events and attendance
No schema change. The web app inserts events as the signed-in user with only `group_id, title, date, created_by`; `status` keeps its default (`open`). Attendance is one `event_attendees` row per user: "I was there" inserts your own row (a repeat is ignored), "I wasn't there" deletes it. Both go through RLS (ADR-0013), so non-members can't see or change anything. The server checks the title (trimmed, 1 to 80 characters) and the date (a real calendar date) before inserting.
