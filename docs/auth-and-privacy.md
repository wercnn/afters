# Auth and privacy

Purpose: how people sign in, who can see what, and how face data is consented to, kept and deleted.

## Sign-in
Sign-in uses an email and a 6-digit code (Supabase email OTP, not magic links). Production emails go through custom SMTP; locally they go to the Supabase CLI mail catcher, Mailpit, at http://127.0.0.1:54324 (ADR-0007).

- `/signin?next=<path>` asks for an email, sends a code (`signInWithOtp`, creating the user if new), and checks it with `verifyOtp`. On first sign-in it asks for a display name, which it saves to `profiles` (the RLS column grant allows `display_name`). It then goes to `next` if that is a same-origin path, otherwise to `/`. Visiting `/signin` while already signed in does the same. A second sign-in with the same email reaches the same `auth.users` row and profile.
- A signed-in user who never chose a name (code entered, then left) is asked for it first: `/signin` shows the name step instead of redirecting, and `/` and `/join/<code>` (on load and in the Join action) send them to `/signin` with the right `next`, so nobody joins as "Someone". A blank or spaces-only name counts as no name everywhere (`hasName` in `web/lib/page-state.ts`). A pending `next` still applies after naming.
- `/` routes you: signed out goes to `/signin`, one group goes into that group (its newest event with a non-duplicate photo, by event date then created_at, else the group page), several groups get a list, and none gets "Start a group" (or "You’re not in a group yet"). If a read fails, it shows "Couldn’t load your groups", not one of those screens. Starting a group inserts the `groups` row and an `owner` `group_members` row as the user (allowed by RLS, ADR-0013 and ADR-0021, no service role). Only users on `private.group_creators` may start a group; the groups insert policy enforces it in the database (ADR-0021). Everyone else joins by invite: with no group, home shows "You’re not in a group yet" and asks for a friend's invite link, using `public.can_create_groups()`. In production the owner is added once with `make allow-group-creator`, after signing in.
- Sign-in errors are shown in plain words through `friendlyAuthError` (`web/lib/auth-errors.ts`), never as raw Supabase text: too many codes, a wrong or expired code, no connection, or a generic "Something went wrong". After a code is accepted, a failed profile read shows the name step (saving it updates the row), so nobody is stranded on the code step with a spent code. If the session has expired by the name step, the page goes back to the email step and says so.
- "I already have a code" on the email step checks the email field and opens the code step without calling `signInWithOtp`, so no email is sent. It also works right after an "email rate limit exceeded" error. `verifyOtp` still checks the code. In stage 1 the owner gets the code from `make signin-code`, because built-in email can't carry it and allows about 2 per hour (ADR-0020).
- Both the magic-link and confirmation email templates use `supabase/templates/otp.html`, which shows `{{ .Token }}`. The hosted project needs the same template once custom SMTP is set up (stage 2, task 1.8c; ADR-0020).
- Sessions live in cookies through `@supabase/ssr`. `web/proxy.ts` refreshes them on every request, so refresh-token rotation happens in exactly one place.
- The browser gets only the public URL and anon key (`next.config.ts` maps them from `SUPABASE_URL` / `SUPABASE_ANON_KEY`). The service-role key is never sent to the browser.
- Joining: `/join/<invite_code>` looks the code up with the service role, because non-members can't read groups under RLS. It shows only the group name. Signed-out visitors go through `/signin?next=/join/<code>`. The "Join" button is a server action. It re-checks the signed-in user, that they have a name (otherwise it sends them to the name step first), and the code, then upserts a `member` row with the service role. If a row already exists, for example the owner's, it is left alone. The action never removes or demotes anyone, so the last-owner rule holds (ADR-0013). After joining, the same landing rule as `/` applies: the group's newest event with photos, else `/groups/<id>`. Members who follow the link again go to `/groups/<id>`, because that's where the invite points. An invite link or `?next=` still goes where it points first. An unknown code shows "This invite link doesn’t work"; a failed lookup shows "Couldn’t check this invite link just now" instead, so an outage never looks like a bad link.
- Server code gets its Supabase clients from `web/lib/supabase-server.ts`. `supabaseForUser()` uses the anon key plus the session cookie, so RLS applies. `supabaseAdmin()` uses the service role and is only for invite-code checks. The service-role key is not a `NEXT_PUBLIC_*` variable, so Next never inlines it into browser code, and the module throws if it is ever loaded in a browser.
- The group page reads as the user, so a non-member gets a 404. A failed read (not a refusal) shows the error page instead of a 404, so an outage never looks like "no access" (see docs/architecture.md).
- e2e: after `supabase start` or `db reset`, auth keeps sending the default link-only email until it has fetched the custom template. `web/e2e/signin.spec.ts` waits for the code template before it runs.
- Local limits in `supabase/config.jsonc`: 100 emails per hour and one code per email per second. Production limits are set in the dashboard.

## Access control
Row-level security is on for every table (ADR-0013). Members can read and write only their own groups' data. Clients can never read emails, face embeddings, face centroids or jobs, and only the worker (service role) writes them. The full list of policies is in `docs/data-model.md`.

## Face data
Face embeddings are biometric data. They are computed with InsightFace (ADR-0003), and the pretrained model is licensed for non-commercial use only. Faces are linked to a person only after that person consents ("That's me", `profiles.face_matching_consent`). Turning matching off or deleting the account deletes that person's faces, embeddings, profile centroid and attributes (task 2.5).

## Copies of photos
Originals live once in storage, with a thumbnail per photo. "Download all" zips (ADR-0018) are extra copies, so deleting a photo or an account must also delete the affected events' zips (photo deletion is implemented in task 1.6a, account deletion is task 2.5). Only the newest zip per event is kept.

## Retention
All face data is kept during the friends phase. Unclaimed faces must be deleted after an event before a second group joins (ADR-0009).

## Related decisions
ADR-0003, ADR-0007, ADR-0009, ADR-0013, ADR-0018
