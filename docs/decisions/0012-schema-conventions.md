# ADR-0012: Schema conventions and delete behaviour

- Status: accepted
- Date: 2026-12-25
- Tasks: 0.5a, 2.5
- PRs: #5
- Docs affected: docs/data-model.md

## Context
The first migration fixes how statuses are stored, how keys are generated and what happens to rows when a user or a parent row is deleted. CLAUDE.md requires that deleting a user deletes their faces, embeddings, profile centroid and attributes.

## Decision
- Every table uses a uuid primary key (`gen_random_uuid()`), except `jobs`, which uses a bigint identity. Times are `timestamptz`. The one exception is `photos.taken_at_local`, which is the camera's wall-clock time with no time zone. Its offset is stored separately as `taken_at_offset`, in minutes.
- Statuses and roles are `text` columns with a `CHECK` constraint, not Postgres enums, because a CHECK is easier to change in a later migration.
- Each new auth user gets a `profiles` row from a trigger.
- Deletes:
  - Rows cascade from their owning parent: group → events → photos → faces → person_attributes.
  - Deleting a user cascades to their memberships, attendance, faces (`faces.user_id`), `user_face_profiles` and awards.
  - The user's links elsewhere become null: `photos.uploader_id`, `groups.created_by`, `events.created_by` and the `face_clusters.*_user_id` columns.
- RLS is turned on for every table in the first migration, so tables deny all access until 0.5b adds policies.

## Alternatives considered
- Postgres enums. They are type-safe, but you can't remove a value from one, and adding a value can't be done in the same transaction that uses it.
- Cascading photo deletion with the uploader. A user leaving would remove photos from the whole group's album, and it would leave the originals orphaned in storage, because Postgres can't delete objects in R2. Task 2.5 decides whether account deletion also removes that user's uploads, and if it does, the worker deletes both the storage objects and the rows.

## Consequences
Database cascades do the privacy deletions, so they can't be forgotten in app code. Photos outlive their uploader unless task 2.5 says otherwise.
