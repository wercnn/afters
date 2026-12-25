# ADR-0021: Only allowed users create groups

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.8f (1.8f1 database, 1.8f2 UI and script)
- PRs: (1.8f1), (1.8f2)
- Docs affected: docs/data-model.md, docs/auth-and-privacy.md
- Amends: ADR-0013 (the `groups` insert policy)

## Context
Since 1.8e, anyone signed in could start a group, which the RLS policy "groups: create as self" allowed. Once the domain and an email provider are set up (1.8c), anyone could sign up. A stranger could then start a group and upload photos to the owner's R2 bucket, at the owner's cost. The owner asked for group creation limited to them, enforced in the database and not only by hiding the button. Everyone else joins by invite. This must be in place before 1.8c.

## Decision
- **An allow-list table:** `private.group_creators (user_id)`. It's in the `private` schema, which PostgREST doesn't expose, and `anon` and `authenticated` have no rights on it.
- **The insert policy on `public.groups`** is now "groups: allowed users create as self". It requires `created_by = auth.uid()` **and** `private.can_create_groups()`, a SECURITY DEFINER check that the caller is on the list. Everything else in ADR-0013 stays as it is, including "creator becomes owner" and the column grants.
- **`public.can_create_groups()`** tells the signed-in caller only about themselves. The web app uses it to show "Start a group" or "Ask a friend for an invite link" (1.8f2).
- **`public.allow_group_creator(uid)`** can be executed by `service_role` only. The owner's script (`make allow-group-creator`, 1.8f2) and e2e setup use it. The owner's user id is never committed.
- **Locally,** the seed puts Alex on the list.

## Alternatives considered
- **Hide the button only:** rejected by the owner. A direct API call would still create a group.
- **A role column on profiles:** profiles are readable by group members, and clients have a column grant on `display_name`. A separate private table keeps the list out of every client path.
- **Hard-code the owner's user id in a policy:** that would put an account id in a migration, and adding a second creator would need another migration.

## Consequences
- A new user who isn't on the list and has no invite sees "Ask a friend for an invite link" (1.8f2). If they try the API directly, the database refuses (`42501`).
- **Production:** after `make deploy-db`, the owner must be added once with `make allow-group-creator`. Until then, not even the owner can create a new group. Existing groups are unaffected.
- Tests that start groups first add their user through `allow_group_creator` with the service role.
