# Edge-case audit (task 1.8h)

Every existing form, button and action, checked once against CLAUDE.md's "Edge cases" list (items: 1 double submit, 2 odd/empty/long input, 3 reload/back/leaving halfway, 4 signed out/expired/no permission, 5 service errors and rate limits, 6 phone width and accessibility, 7 speed). Each fix lands with a test that fails before it. Ticked when merged.

Owner's order: 1, 2, 3, 4, 5, 6, then the bug bash (1.8i), then 7, 8, 9. A serious bug-bash finding is fixed before 7–9.

## Fix PR 1: Lint guard + double submit

- [x] **4.** `/join/[code]` · Join {group} (item 1): Plain `<button>` in a server-action form (`join/[code]/page.tsx:56-57`); effect is idempotent but breaks the rule **Fix:** Use `SubmitButton` Fixed in fix PR 1.
- [x] **26.** viewer · Really delete? (item 1): Plain `<button>` in a server-action form (`viewer.tsx:81-83`); a double tap → second `deletePhoto` → `notFound()` → 404 page (`page.tsx:108`) **Fix:** `SubmitButton`; redirect to the event when already gone Fixed in fix PR 1.
- [x] **39.** All action forms · Lint guard (item 1): No eslint rule against a plain `<button>` in an action form (rows 4, 26 slipped through) **Fix:** Custom rule + unit test Fixed in fix PR 1.

## Fix PR 2: Home and join honesty

- [x] **1.** `/` · Start a group / "not in a group" screen (item 5): `can_create_groups` RPC error is ignored, so an allowed owner sees "You’re not in a group yet" (`web/app/page.tsx`, the rpc call) **Fix:** If error, show "Couldn’t load, reload the page" instead Fixed in fix PR 2.
- [x] **2.** `/` · Home load (item 5): `memberships` and `me` errors are ignored (`web/app/page.tsx:45-53`). A failed group query shows a member the no-group screen; a failed profile read sends a named user to `/signin` **Fix:** Check both errors; show an error state; only redirect on a real null name Fixed in fix PR 2.
- [x] **5.** `/join/[code]` · Load and join (item 5): `findGroup` ignores the Supabase error (L9-11): an outage shows "This invite link doesn’t work" **Fix:** Tell an error apart from "no row"; show "Couldn’t check the link, try again" Fixed in fix PR 2.
- [x] **6.** `/join/[code]` · Join (signed in, never named) (item 3): Only `/` checks `display_name`; a half-signed-in user can join as "Someone" (L39-45, L55-58; also groups/events pages) **Fix:** No name → redirect to `/signin?next=/join/<code>` Fixed in fix PR 2 for `/` and `/join`. The group and event pages need no change: a nameless user can reach them only by joining or starting a group, and both now require a name first.
- [x] **7.** `/join/[code]` · Join error banner (item 5): `?error=join` path (L24, L53) untested **Fix:** Add e2e Fixed in fix PR 2.

## Fix PR 3: Uploader robustness

- [x] **29.** uploader · Upload, Retry (item 5): XHR/fetch have no timeout or abort (`uploader.tsx:35-52`): a hung request stays at "Uploading, N%" forever **Fix:** `xhr.timeout` + `AbortSignal.timeout`; mark failed so Retry shows Fixed in fix PR 3.
- [x] **30.** uploader · Upload, Retry (item 4): Expired session → 401 "Sign in first"; Retry always fails; no way to sign in (`uploader.tsx:93-95`) **Fix:** On 401 show "Sign in again" link; e2e with cleared cookies Fixed in fix PR 3.
- [x] **31.** uploader · Leaving halfway (item 3): No `beforeunload` guard while uploading (L143, L178) **Fix:** `beforeunload` while in progress Fixed in fix PR 3.
- [x] **32.** uploader · Close (panel) (item 5): Failures after Close are invisible until new files are picked (L108, L135-140) **Fix:** Small "N need a retry" pill that reopens the panel Fixed in fix PR 3.
- [x] **33.** uploader · Panel on phone (item 6): Full-screen section, not a dialog; no focus move/trap; summary not a live region (L163-165, L178, L191) **Fix:** `role="dialog"`, focus Close, trap, `aria-live="polite"` Fixed in fix PR 3.
- [x] **34.** `/api/uploads/*` · Server validation (item 2): `validateFile` doesn’t cap `name` length or strip control chars (`lib/upload-rules.ts:21-31`) **Fix:** Cap 255 chars, strip control chars; unit test Fixed in fix PR 3.
- [x] **35.** `/api/uploads/*` · Storage and DB errors (item 5): `presignPut`/`headObject` throws → 500 HTML; any insert error → 403 "Couldn’t save the photo." (`prepare/route.ts:33`, `complete/route.ts:24,40`) **Fix:** JSON 503 "Storage is busy, retry"; 403 only for 42501 Fixed in fix PR 3.

## Fix PR 4: Input limits in the database + sign-in errors

- [x] **8.** `/signin` · Sign in (code) (item 5): `verifyOtp` ok but profile read fails → stays on the code step; retry reuses a spent code (L92-94) **Fix:** After verify, go to the name step or finish; profile-read error = retry without a new code Fixed in fix PR 4b.
- [x] **9.** `/signin` · All steps (item 5): Raw Supabase messages shown (L46); `saveName` "Not signed in" (L106) has no way back **Fix:** Map known codes to plain wording; back to the email step when signed out Fixed in fix PR 4b.
- [x] **11.** `/signin` · That’s me (name) (item 2): Name checked only in the browser (`maxLength=40`, trim); no DB check (`init_schema.sql:18`); a direct API update can store whitespace or 10,000 chars **Fix:** DB check `char_length(btrim(display_name)) between 1 and 40` Fixed in fix PR 4a.
- [x] **12.** `/`, `/groups/[id]` · Start the group, Create event (item 2): Server actions validate, but direct insert grants on `groups(name)`/`events(title)` with no DB length check (`rls_policies.sql:67,71`; init_schema L43, L61) **Fix:** Check constraints (name 1–60, title 1–80 after trim), pgTAP, e2e with 61/81 chars and emoji Fixed in fix PR 4a.
- [x] **13.** `/groups/[id]` · Create event (date) (item 2): `isValidDateString` accepts year 0001 or 9999 (`lib/upload-rules.ts:50-55`) **Fix:** Limit to a sane range; unit test Fixed in fix PR 4a.

## Fix PR 5: Event actions

- [x] **18.** `/events/[id]` · Retry, Stuck? (item 4): `retryPhoto` has no `getUser` check → expired session gives 404 (`events/[id]/page.tsx:58-60`) **Fix:** `getUser` + redirect to `/signin?next=` Fixed in fix PR 5.
- [x] **19.** `/events/[id]` · Retry, Stuck? (item 5): Admin update and job insert errors ignored (L62, L70-72); a failed insert leaves the photo processing with no job, no message **Fix:** Check errors; undo or `?error=retry` Fixed in fix PR 5.
- [x] **20.** `/events/[id]` · Retry, Stuck? (item 6): Every failed tile’s button is just "Retry" (`grid.tsx:78`, L86) **Fix:** sr-only filename in the name Fixed in fix PR 5.
- [x] **21.** `/events/[id]` · Stuck? (item test): Only shown visible (grid.spec L94), never clicked **Fix:** Click it; assert one new job Fixed in fix PR 5.
- [x] **22.** `/events/[id]` · Download all, Try again, Make a new zip (item 4): `requestZip` has no `getUser` check → 404 on an expired session (L81-83) **Fix:** As row 18 Fixed in fix PR 5.
- [x] **24.** `/events/[id]` · Make a new zip (item test): Never clicked in any spec **Fix:** Click; assert new job and preparing state Fixed in fix PR 5.
- [x] **25.** `/events/[id]` · + I was there too / I wasn’t there (item 1, 5): Code fine, but no dblclick test and `?error=attendance` untested **Fix:** dblclick test + error-banner test Fixed in fix PR 5.
- [x] **27.** viewer · Really delete? (item 5): Delete error swallowed (L112-113): photo stays, no message **Fix:** `?error=delete` + alert Fixed in fix PR 5.

## Fix PR 6: Downloads + stuck zip

- [x] **23.** `/events/[id]` · Making zip (item 5): No stuck detection: worker down → "Making zip" forever, refresh every 3 s (`page.tsx:154`, `actions.tsx:30-34`, `grid.tsx:40-51`) **Fix:** After N minutes, "Taking a while" + Try again; pause refresh when the tab is hidden Fixed in fix PR 6.
- [x] **36.** `/api/photos/[id]/download` · Download original (item 4, 5): Top-level link: signed out → raw JSON `{"error":"Sign in first"}`; deleted → raw 404 JSON; presign throw → 500 (`download/route.ts:11,14`) **Fix:** 401 → `/signin?next=`; 404/500 → event with `?error=download` Fixed in fix PR 6.
- [x] **37.** `/api/events/[id]/zip` · Download all (zip) (item 4, 5): Same as row 36 (`zip/route.ts:11,13,19`); stale zip → raw 404 JSON; S3 error → 500 **Fix:** As row 36; e2e for the visible result Fixed in fix PR 6.

## Fix PR 7: Read errors and sticky banners

- [x] **14.** `/`, groups, events, join · Every `?error=` banner (item 3): Error stays in the URL; reload/back shows it again; validation redirect loses typed input **Fix:** Clean URL after showing, or `useActionState` to keep input Fixed in fix PR 7: shared `ErrorBanner` removes `error` from the URL on mount (message stays until the next navigation). Not done: typed input is still lost after a validation redirect.
- [x] **15.** `/groups/[id]`, `/events/[id]` · Page load (item 5): Read errors swallowed: errors → 404 (`groups/[id]/page.tsx:51-52`, `events/[id]/page.tsx:172-174`); list errors → empty (`group-shell.tsx:20-35` etc.) **Fix:** Throw to an `error.tsx` boundary; keep `notFound()` for a real null Fixed in fix PR 7: `web/lib/read.ts` throws on read errors (22P02 counts as not found); `app/error.tsx` shows "Couldn’t load this page just now." with Try again; the zip route sends a failed event read to `?error=download`. The error page itself has no e2e test (a server read failure can't be forced from Playwright); the throwing logic is unit-tested.

## Fix PR 8: Accessibility

- [x] **10.** `/signin` · Send a new code (item 6): No feedback on success (L118-124) **Fix:** `role="status"`: "New code sent to {email}" Fixed in fix PR 8: `role="status"` "New code sent to {email}", cleared by the next action. Also bug 7: the code box is focused when the code step opens.
- [x] **16.** `/groups/[id]` · Copy invite link (item 5): Clipboard failure swallowed (`copy-invite-link.tsx:13-15`); the fallback link only goes to `#members` **Fix:** On failure, show the URL in a read-only field Fixed in fix PR 8: on clipboard failure the invite URL shows in a read-only, selected field.
- [x] **17.** `/groups/[id]` · Copy invite link (item 6): `role="status"` nested inside the button (L18-20) **Fix:** Status region next to the button; e2e Fixed in fix PR 8: the status region sits next to the button (sr-only on success, visible with the field on failure); e2e stubs the clipboard.
- [x] **28.** viewer · Arrows, Close, Delete, Keep it (item 6): No focus trap (`viewer.tsx:29-43`); Delete/Keep it unmount the focused button, focus falls to body **Fix:** Tab trap; focus "Really delete?" on confirm, "Delete photo" on Keep it Tab trap done in 1.8i (shared `useFullScreen` helper, bug-bash bug 8, e2e in viewer.spec); the focus after Delete/Keep it is still to do. Fixed in fix PR 8: "Really delete?" takes focus, Keep it returns to "Delete photo", and after a confirmed delete focus goes to the first remaining tile (else Upload photos).
- [x] **38.** Shell / nav-menu · Menu (item 6): Menu button has no `aria-expanded` (`nav-menu.tsx:87`); initials badge read as letters (L92) **Fix:** `aria-expanded`; badge `aria-hidden` or labelled Fixed in fix PR 8: `aria-expanded` on the menu button; the initials badge is `aria-hidden`.

## Fix PR 9: Speed

- [x] **40.** Signed-in pages · Speed (item 7): No median check in `make smoke`; event page ~6 sequential round trips (`events/[id]/page.tsx:172-221`), group page 4; `getUser` in proxy, page and shell **Fix:** Median-of-N check in smoke.ts; `Promise.all` for independent reads Fixed in fix PR 9: `make smoke` times `/`, the group page and the event page (6 loads, first ignored, median over `SMOKE_SPEED_LIMIT_MS` fails); the event and group pages read in parallel, and the invite code comes with the first group read. `getUser` in proxy, page and shell is left as is.

## Already fixed before the audit

- [x] **3.** `/` · Start the group (not allowed) (item 5): Form shown to users not allowed; retry can never work Fixed by 1.8f2 (#51).

## Already fine (handled, and tested unless noted)

Start the group (SubmitButton, server validation, RLS allow-list; whitespace, dblclick, RLS tested) ·
Create event (SubmitButton, title/date server-checked, signed-out redirect; whitespace, bad date, dblclick tested) ·
Sign-in steps (busy-disabled, same-origin `next`, "I already have a code", unnamed → name step; tested) ·
Join (signed-out "Sign in to join", joining twice harmless, unknown code message; tested) ·
Attendance (SubmitButton, RLS, banner; happy path tested) · Retry (SubmitButton, RLS, worker no-op; tested) ·
Download all / Try again (SubmitButton, no duplicate job, in-flight disabled, pending, `?error=zip`; tested) ·
Delete photo (RLS uploader-only, duplicate returns, zip rebuilt; tested) · Viewer arrows/keys/Escape/Keep it (tested) ·
Upload prepare/complete (UUID, shape, 200 cap, RLS, key prefix, sha skipped vs 409; tested) ·
Downloads (404 to non-members, stale zip not served; tested) · Nav menu (trap, Escape, backdrop, focus return; tested) ·
390 px layout for signin, join, group, event (mobile.spec).
