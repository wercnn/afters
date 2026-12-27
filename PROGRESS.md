# Progress

0.0 — Initial planning files committed to main — direct commit 715eb4a
0.1 — Scaffold: Next.js web, Supabase init, local S3 (Supabase S3 endpoint), uv worker, Makefile — PR #1
0.2 — Docs skeleton: six topic docs, empty NEEDS_YOU.md — PR #2
0.3 — CI: GitHub Actions job `test` running make test against local Supabase — PR #3
0.4 — Branch protection: ruleset main_protect (PR required, check `test` required, no force push, no deletion) — set by owner
0.5a — Schema: 12 tables, pgvector, profile trigger, deny-all RLS, seed (1 group, 1 event, 2 users) — PR #5
0.5b — RLS: policies on all tables, private membership helpers, column grants, 35 pgTAP tests — PR #6
0.5c — RLS hardening: last-owner guard, unique photo storage_key, FK indexes, 12 more pgTAP tests (47 total) — PR #7
1.1a — Sign-in: email + 6-digit code, display name on first sign-in, session proxy — PR #8
1.1b — Joining: /join/<code> via service-role code check, group page with members, e2e incl. invalid code and non-member 404 — PR #9
1.2 — Events + attendance: group page lists/creates events, event page with "I was there" toggle, e2e — PR #10
1.3a — Upload server side: storage module, prepare/complete routes, ADR-0014 — PR #11
1.3b — Upload UI + e2e: uploader with progress/retry, upload-rules unit tests, acceptance e2e — PR #12
1.4a — Job loop: psycopg queue (SKIP LOCKED claim, backoff, 3 attempts, stuck requeue), worker loop — PR #13
1.4b — Image functions: decode incl. HEIC, EXIF rotation/time/offset, 1000px WebP thumb, numpy pHash + Laplacian blur — PR #14
1.4c — process_photo: sha256 check, thumbnail, metadata, near-duplicate marking, fail-on-last-attempt; handlers get the Job — PR #15
1.5a — Worker runs during e2e (Makefile trap stops worker + child); upload e2e tolerant of processed photos — PR #17
note — flaky: signin.spec status locator matched Next's "Compiling…" indicator in CI run 51709026875 (passed on re-run); follow-up task 1.5d
1.5b — Grid, lightbox, download original (presigned GET with filename), retry for failed/stuck photos — PR #18
1.5c1 — Zip job: build_zip worker handler (ready originals, stored, deduped names, keeps newest zip) — PR #19
1.5c1 follow-up — build_zip edge cases: always prune old zips, no empty zip, Windows-safe names — PR #20
1.5c2 — Download all: button, preparing state, access-checked zip download route, e2e — PR #21
1.5d — Stabilise e2e: exact-text sign-in assertions, zip "Preparing" state optional — PR #22
1.6a — Delete own photo: RLS delete, duplicate re-evaluation, original/thumb/zips removed — PR #23
1.6b1 — Event page UX: 390px layout, empty states, uploader names, grid refresh after upload, make test-e2e-ui — PR #24
1.6b2 — Mobile layout for sign-in/join/group pages, mobile.spec (no overflow at 390px, uploader names), screenshot — PR #25 — docs/screenshots/event-mobile-390.png

![Event page at 390px](docs/screenshots/event-mobile-390.png)

1.6c1 — Upload hardening: shared isUuid/isValidDateString helpers, 409 vs skipped, strict UUID, client pre-checks via shared rules — PR #26
1.6c2 — Grid hardening: safe event date, Retry double-click guard, Stuck? from processing start, no hydration mismatch, filename header tests — PR #27
1.6d1 — Zip worker: reserved/long names, newer-job skip; ADR-0016/0018 notes — PR #28
1.6d2 — Download-all UX: error and failed states, buttons disabled in flight, pending e2e, zip spec cleans storage, isZipPrefix tests — PR #29
1.6d3 — Jobs payload indexes, constraint-name guard test, e2e storage cleanup, build_zip name edge cases — PR #30
1.6e1a — Contact-sheet design docs + ADR-0019, tokens, Barlow Condensed + VT323, button styles, desktop screenshot — PR #31
1.6e1b — FilmStrip component (holes, frame numbers, tilted/blank, FILM_GRID plain grid), frame numbering helper — PR #32
1.6e2 — Navigation: desktop sidebar, phone top bar + event chips, slide-in menu (Escape/overlay/focus return), nav e2e — PR #33
1.6e3 — Event header (title sizes, VT323 date stamp, photo/people count), Who was there = uploaders ∪ attendees, quiet attendance link, pinned phone actions — PR #34
1.6e7a — Invite + group pages (tilted blank strip, first-night-out form, members, Copy invite link), finishProfile e2e helper — PR #35
1.6e4 — Photo grid in film strips (frame numbers by upload order), Processing / Failed (pen circle) / Taking a while states, empty event — PR #36
1.6e7b — Sign-in page: email, six-box code (VT323), Send a new code, name step ("That’s me"); tilted strips keep 3 per row — PR #37
1.6e6 — Upload list (full screen on phone, 400 px panel on desktop, previews, new state wording) and Download all states (Making zip, didn’t finish + Try again) — PR #38
1.6e5 — Photo viewer: black page with sprocket rows, "N of M", uploader and taken time, arrows + keys, Download original, Delete → Really delete? / Keep it — PR #39
1.6e — Contact-sheet design done (1.6e1a–1.6e7b); review follow-ups noted under Later polish — PR #40
1.6f — Page changes keep the nav (shell-shaped skeleton instead of white "Loading…"), menu-only event list on phone — PR #41
1.8a — Deploy infra: worker Dockerfile, with_prod_env (no value printing), make deploy-db (migrations pushed) and r2-cors, R2-safe boto3 checksums — PR #43
1.8b — Live smoke test passes against https://afters-beta.vercel.app (sign-in, upload + CORS, worker thumbnail on Railway, download sha256); make signin-code for stage-1 owner sign-in; ADR-0020; worker memory on Railway 152 MB while processing, ~110 MB idle (owner read Metrics) — PR #44
1.8d — "I already have a code" on the sign-in page (no email sent, works after a rate-limit error, code still verified); signin-code instructions updated — PR #45
1.8e — Home (/) routes you to your group, lists several, or offers Start a group; sign-in goes to / or next, also when already signed in — PR #46
1.8g — No duplicate submits (shared pending-disabled SubmitButton on Create event, Start the group, attendance); Vercel functions pinned to London (lhr1) next to Supabase — PR #47
rules — Edge-case checklist in CLAUDE.md (reviewer returns CHANGES without a test or reason), agents follow it and never touch owner accounts/production, 1.8h audit + 1.8i bug bash + milestone bug bashes planned, London timings in ADR-0020 — PR #48
1.8f1 — Group creation allow-list in the database: private.group_creators + RLS insert policy, can_create_groups / allow_group_creator (service role), 10 pgTAP tests, ADR-0021 — PR #49
1.8f2 — Home shows "You’re not in a group yet" to users not on the allow-list; make allow-group-creator; migration pushed to production and the owner added; smoke passes — PR #51
1.8f1 — Group creation allow-list in the database: private.group_creators + RLS insert policy, can_create_groups / allow_group_creator (service role), 12 pgTAP tests, ADR-0021 — PR #49 — fix round: privacy doc stale
note — fix-round reasons so far (backfilled from the reviews): #36 no plain-grid (`FILM_GRID=false`) test (the first review wasn't posted on the PR); #39 merge conflict with main, then a spec still using the old sign-in wording; #40 parent task 1.6e1 not ticked; #43 PUBLIC_APP_URL missing from .env.example, then Vercel preview builds failing (twice); #45 auth doc not updated; #46 bug: name step skipped for a half-signed-in user; #49 privacy doc stale. Docs or records not updated with the code: #43, #45, #49. Out of date with main after other merges: #39, #43 (previews).
process — Implementer self-checks its diff before the PR; docs-only PRs get one light review; fix-round reasons go in PROGRESS.md; 1.8j faster CI planned — PR #50
1.8h fix PR 1 — Lint rule against plain buttons in action forms; Join and Really delete? use SubmitButton (tests fail first); gap list saved as docs/edge-case-audit.md — PR #52
1.8h fix PR 2 — Home and join tell read errors apart from "no group" / "bad link" (pure state helpers, unit-tested); nameless users name first before joining — PR #53 — fix round: auth doc not updated (again); spaces-only name treated differently by sign-in
1.8h fix PR 3 — Uploads time out (no endless "Uploading"), "Sign in again" on 401, warn before leaving mid-upload, retry pill after Close, phone panel is a dialog, storage/DB faults are 503s, filenames capped — PR #54 — fix round: architecture.md not updated (docs again); 5-min total PUT cap would fail slow phones → stall timeout
1.8h fix PR 4b — Plain sign-in errors (no raw Supabase text), a failed profile read after a good code no longer strands you on the code step, expired session at the name step returns to email — PR #56 — fix round: the two fallbacks had no tests (wrongly claimed untestable)
1.8h fix PR 4a — Text limits enforced in the database (display_name 1–40, group 1–60, title 1–80 after trim; pgTAP), event dates 2000 to one year ahead — PR #55 — fix round (after approve): whitespace-only text (tabs, NBSP) still passed btrim; then data-model.md not updated for the tightened rule (my own miss)
1.8h fix PR 5 — Retry and zip actions redirect to sign-in when signed out, retry/delete errors shown (retry rolls back), Retry buttons named per photo, Stuck?/Make a new zip/attendance double-click/already-deleted tested — PR #57
1.8h fix PR 6 — Download links redirect instead of raw JSON (sign-in, or back to the event with a message; signed-out link does no lookup), stuck zip shows Try again after 10 min, auto-refresh pauses in hidden tabs, safe retry rollback — PR #58 — fix round: ADR-0018 not amended for the new stuck-zip rule; signed-out lookup leaked photo existence
1.8h fix PR 6 docs — ADR-0018 amended (stuck zip after 10 min may be retried), checklist ticks for gaps 23/36/37 — PR #59
ideas — Owner's face-off voting idea recorded in PLAN.md (not scheduled; needs faces and consent first) — PR #60
rules 2 — Test and docs files don't count toward the 10-file limit; two PRs may overlap (different files); reviewer-light for UI/test-only PRs and it checks failing-first; loosening any test needs the full reviewer (ADR-0010 amended) — PR #61 — fix round: reviewers kept the old size rule; overlap rule unusable because every PR edits PLAN/PROGRESS
1.8i bug-bash fixes A — Stale zip says how many photos are missing and makes "Make a new zip" the main button; phone action bar fits; "Uploading N…" pill after Close; uploads retry by themselves after going offline, plus Retry all — PR #62 — fix round: clearing the stall timer after sending let a lost reply hang at 100% (my brief was wrong); then the PR description still described the old timer
1.8i bug-bash fixes B — Back closes the photo viewer, swipe between photos on phones, landing on the newest event with photos (after joining and at home with one group), group name links to the group page — PR #63
1.8i shared full-screen helper — useFullScreen for the viewer, phone upload panel and menu: Back closes, Escape, focus trap (fixes bug-bash bug 8), a second close is ignored — PR #64
1.8i permanent bug bash — make bugbash-setup/code/cleanup, docs/bug-bash.md and the first report, checklist items merged into CLAUDE.md, 1.8i ticked — PR #65 — fix round: cleanup ignored errors (could orphan the throwaway group), no storage paging, .bugbash not in the committed .gitignore
1.8h fix PR 7 — read errors reach an error page with Try again (no fake 404s or empty lists), ?error= banners clear from the URL, zip route read error → event with message; stabilise-zip-test task added — PR #66 — fix round: zip route redirect untested, banner cleared only on mount
1.8h fix PR 8 — accessibility: sign-in code focus (bug 7) and resend status, invite copy fallback field, viewer focus after Delete/Keep it, menu aria-expanded, desktop upload panel no longer covers the buttons (bug 10), menu Back history test, trap skips hidden elements — PR #67
1.8h fix PR 9 — make smoke times signed-in pages (median of 5 after a warm-up, fails over 1 s; live: / 194 ms, group 284 ms, event 282 ms before this PR), event and group page reads in parallel, invite code read merged, landing embed limit 1, upload panel cap never taller than 80vh; all 40 audit rows done, 1.8h ticked — PR #68
1.6ga selection zip worker — build_selection_zip job: chosen ids re-checked against the event and ready status, stored under zips/selections/<job>.zip, expired after 24 h, left alone by Download all pruning; ADR-0018 amended (no migration) — PR #69 — fix round: other-event test passed without the event check (original never uploaded); a photo deleted mid-build could stay in a selection zip; privacy doc out of date
1.6gb select photos (web) — Select mode with ticks and a bottom bar, requestSelectionZip (ids re-checked under RLS), ?selection= state, download route ?job= (requester only, 24 h); 1.6g ticked — PR #70
1.6h person albums — filter Everyone · Mine · each uploader in the URL (?by=), frame numbers kept, Download these through the selection zip; selection fixes from #70 review (chunked id reads, 500 cap shown, desktop bar padding, Escape ignored under dialogs) — PR #71
1.9 README v1 — what it does, phone screenshot (generated images only), mermaid architecture diagram, run locally, layout; git history scanned for secrets (none) — PR #72
1.8j faster CI — e2e against a production build in CI, Playwright browser cache, supabase stop before start, smoke rejects a /signin redirect; same counts (pgTAP 80, vitest 124, Playwright 67, pytest 58+1 skipped); CI medians: Test step 275 s → 263 s, whole job 368 s → ~388 s (no real gain: Supabase start varies 39–85 s); bigger cuts need the owner — PR #73 — fix round: acceptance numbers and PROGRESS line missing
process 3 — workflow: related small fixes may share one PR; locally only the changed tests (SPEC= on the make test targets) plus lint and types, full suite in CI; non-urgent questions collected in NEEDS_YOU.md; never load .env into a shell (CLAUDE.md and agents); owner's 2026-12-26 list added to PLAN.md (1.8k, 1.8l, 1.6i–1.6l, 1.8m) — PR #74
1.8k invite friends — share sheet on phones (coarse pointer + navigator.share), copy on desktop, cancel does nothing, other share errors copy; never navigates; shared useInviteLink hook with the group page's copy button; invite_code added to the shell's group read — PR #75
1.8l loading placeholders — fallbacks rebuilt from the real layout (shared class strings in web/lib/layout.ts, page-skeletons.tsx for event, group, home), one Suspense per page (no extra round trip); e2e compares placeholder and loaded positions within 8 px at phone and desktop — PR #77
1.6ia photo delete policy — uploader or group owner (private.is_event_owner), 9 pgTAP tests (two fail on the old policy); needs a production migration, so left open for the owner — PR #76 — fix round: architecture.md named the old policy
1.6ja event storage purge — worker purge_event: deletes events/<id>/ only once the row is gone, postpones 15 min while any job for the event is live; 11 pytest, each guard mutation-checked; ADR-0022 — PR #78
1.6ib photo delete (owner UI) — group owners see Delete on members' photos ("Delete Sam’s photo" / "Really delete Sam’s photo?"), app-side uploader check removed so RLS decides; 1.6i ticked — PR #80
process 4 — overlap: at most two PRs in review or CI plus at most two only waiting for the owner; reviewer comment templates name changed tests and CI — PR #79 — fix round: PROGRESS line had no PR number
1.6jb delete event (web) — owner-only Delete event with photo count and typed name (server re-checks), row deleted under RLS, queued jobs cancelled, events/<id>/ cleared, purge_event queued 15 min later; 1.6j ticked; owner's new tasks added (1.8n–1.8q, two ideas) — PR #81 — fix round: photo ids capped at 1000; screenshots showed no confirmation after delete and the panel under the phone bar
1.8n visible invite feedback — Invite friends shows "✓ Link copied" for 2 s after a copy (desktop and phone fallback; not after a share), one live region; "Event deleted" banner moved above the new-event form; screenshots checked at both sizes — PR #82
process 5 — records batched (task PRs no longer tick PLAN.md or edit PROGRESS.md), Fix round / Missed bug / Flaky lines in PR descriptions, review starts when the PR opens, main merged into a branch only on conflict, main's CI checked after each merge — PR #83 — fix round: the flaky-CI rule still wrote to PLAN.md and PROGRESS.md
1.8p lazy grid — first 5 thumbnails eager with fetchpriority high, the rest lazy (also in Select mode) — PR #84
1.8o sweep fixes A — sign-in error and notice in view, phone upload pill above the bar, app-styled not-found and bad-invite pages, "Try again" for stuck photos, ready-without-thumbnail shown as failed with Retry, new-event form keeps input and marks the bad field, desktop Select bar inside the main column — PR #85 — fix round: conflicted with #84 so CI never ran; retry test only counted jobs — missed bugs: wrong-code error below the fold on desktop, upload pill over the Upload button, unstyled 404 (tests checked text, not position; nobody looked at the screen)
1.8m safe areas — viewport-fit=cover, top and side safe-area padding on body and every fixed view, so the Google app on iOS 26 doesn't hide the top bar after scrolling — PR #88 — fix round: fixed views reached the landscape notch; wording about Apple's fix softened — missed bug: the top bar went under the Google app's address bar (owner found it on their phone; no test covers in-app browsers)
process 6 — orchestrator may make small fixes (< ~50 lines) with a fresh reviewer and runs changed browser tests as CI does; wording problems are non-blocking; 600 lines for owner-approved UI; ADR-0005 amended — PR #89 — fix round: the reviewers' size check and ADR-0005 still said 400 lines
1.8j2 CI split — checks job + two Playwright shards + a final required `test` job; same counts (pgTAP 89, Vitest 129, pytest 73+1 skipped, Playwright 90); median 4:37 vs ~6.4 min; 3x runner minutes and image downloads — PR #90 — fix round: timings and counts missing, CI doc half rewritten
1.8oc Photos by + one download button — one "Photos by" row is the filter; one button that follows what's shown ("Download all N photos", "Download Mia’s N photos", Zipping…, Save N photos (zip), Made HH:MM); grey box and "Download these" removed; "Choose again" link; 670 lines allowed by the owner — PR #91 — fix round: the phone placeholder showed one filter row, the page wraps to two
1.8m viewer sideways + viewport diagnostic — on a short landscape screen the viewer's bars sit over the photo so it fills the screen; temporary ?debug=viewport overlay — PR #92 — missed bug: the viewer was never checked held sideways (photo 177 of 390 px)
1.6k zip rebuild after delete — if a zip existed or a build was in flight, one delayed build_zip 60 s after the last delete (pushed back by later deletes); "Updating the zip after a photo was removed…"; ADR-0018 amended — PR #93 — fix round: the new test waited on thumbnails under CI load (3 photos, longer wait); docs described the old rule
ci Vercel deploys only main — git.deploymentEnabled {"**": false, "main": true}; PR pushes no longer use Vercel's daily limit (hit on 26 Dec) — PR #94
1.8od date stamp — "20 DEC ’26" (lib/stamp.ts, unit test) — PR #95
1.8oa sign out (first attempt) — closed: three CI failures with the app-router redirect from the phone menu (the old page stayed on screen under /signin); the owner dropped the "You’re signed out." message and chose a plain form — PR #87 (closed)
1.8oa2 sign out — form POST to /api/signout, host-based same-origin check, local scope, 303 to /signin, full page load; warns while uploads run; Back after signing out shows nothing private — PR #96 — fix round: Back right after signing out untested; origin check compared full origins; a comment wrongly said no network call
1.8m follow-ups (and 1.8h2) — zip test parks new jobs before the worker claims them; Mailpit code lookup by exact recipient and time; expectVisible() helper; ?by= kept through sign-in; long names truncate in the download button; "All of <name>’s photos here are duplicates of others." — PR #97
1.8ob invite sound — digicam cue (Web Audio, unlocked in the tap) and whole-menu flash on Invite friends copy; no flash with reduced motion; "Sound and motion" rules in design.md — PR #98
1.6la save-to-phone test page — /lab/save-test: test JPEGs made in the browser, share sheet or downloads, a log for the owner's screenshot — PR #99 — fix round: test file names hard-coded the app name; full-size option added
1.8s phone fixes — invite cue as the share sheet opens on phones; reload 1–120 px down goes to the top (Google app on iOS 26) — PR #101 — missed bug: phones never played the invite sound (tests asserted "no cue on share", my reading of the rule) — missed bug: in the Google app a reload left the top bar out of reach (no test covers in-app browsers)
1.8t phone bottom bar in two rows — Upload full width on top, download below in every state; the bar measures itself (--event-bar-h) for the page's bottom room and the Delete panel's scroll margin — PR #102 — fix round: the fixed 110 px bottom room left Delete event under the taller bar (CI) — missed bug: the buttons jumped on a filter tap (states were checked one at a time)
1.8qa instant person filter — squares switch with history.pushState and every part reads ?by= from the address; requestSelectionZip gets by from the browser and validates it — PR #103 — missed bug: switching took 1–2 s on a phone (plain links re-rendered the page on the server; tests use a few photos on localhost)
1.8qb worker grid thumbnails — 400 px WEBP at events/<e>/grid/<p>.webp for new photos (failure leaves the photo ready), backfill command from the 1000 px thumb, make backfill-grid(-prod) — PR #104 — fix round: the prod target couldn't import app; the order claim was wrong (web first); a delete mid-backfill could orphan a copy
1.8qc web grid thumbnails — grid uses the 400 px version with fallback (also before hydration), thumbnails cached private for 1 h, photo delete removes the grid copy; ADR-0017 amended — PR #105 — fix round: a throwaway speed script was committed; max-age 7200 could outlive a link; privacy doc missed the second thumbnail
Note: the missed bugs above share one cause (checked on a fast machine with a few photos, one state at a time, no real phone). Discussed with the owner on 27 Dec; they chose to keep the process as it is for speed.
1.8qd thumbnail backfill on production — owner OK after a blind cat test (400 vs 1000 px, couldn't tell them apart); 195 grid copies, 0 failed, rerun finds none left; smoke passed — no PR (make backfill-grid-prod)
1.8u pinned phone top bar — sticky bar (TOPBAR_PIN) with the open menu as a sibling so it keeps z-50; reload-to-top removed — PR #108 — fix round: the menu inside the sticky bar lost its z-index and the upload pill painted over it — missed bug: #101's reload-to-top didn't hold in the Google app (it re-applies its scroll after page code runs)
1.8r(a) stuck banners — checked: "Event deleted" and error banners clear from the address (48/48 repeated runs); no change — no PR
1.8r(b) debug overlay removed — ?debug=viewport and its test deleted after the owner confirmed the top bar — PR #109
1.11 videos added to the plan, after real use (owner, 27 Dec) — PR #107
