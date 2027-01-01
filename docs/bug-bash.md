# Bug bash

A bug bash is a scripted hunt for bugs on the **live site** by a tester that has never seen the code. It runs at the end of each milestone (1.8i for M1, 2.9 for M2, 3.8 for M3) and each milestone adds its own goals to the list below. Past reports are in `docs/bug-bash/`.

## Rules (owner's, PLAN 1.8i)

- The tester is a **fresh agent** that has not seen the code or the orchestrator's reasoning. It gets the site address and the goals list only.
- It tests at **phone (390 px) and desktop** size, on a **slow connection** (throttled), and **as two people at once** (accounts a and b).
- It uses **throwaway accounts only** (`bugbash-a@example.com`, `bugbash-b@example.com`) and the group "Bug bash (throwaway)". It never touches the owner's group or photos.
- **No email is ever sent.** The orchestrator makes the accounts with the service role; the tester gets sign-in codes from a command (below).
- **Cleanup afterwards:** `make bugbash-cleanup` deletes the group, its events, photos and storage objects, and both accounts. Run it after uploads and zips have finished processing, and run it again if it reports leftover objects or errors: a worker that is already running a job can still write a file after the first cleanup.
- **Report first, then fix.** The tester reports bugs and changes nothing. Each fix is a small PR with a test that fails before the fix.
- The tester's own scripts and screenshots go in `web/.bugbash/`, which is git-ignored. Never commit photos.

## Commands (orchestrator runs setup and cleanup; the tester only needs the code command)

```
make bugbash-setup          # makes the two accounts and the group; prints the site and the invite link
make bugbash-code WHO=a     # prints a fresh 6-digit sign-in code for bugbash-a (WHO=b for bugbash-b)
make bugbash-cleanup        # deletes the group, its photos and objects, and both accounts
```

The code command is exactly: `make bugbash-code WHO=a` (or `WHO=b`). On the sign-in page type the email, tap "I already have a code" (no email is sent), then type the printed code. Request a new code right before use; a later page request cancels an older one.
The commands act only on those two accounts and that group, print no keys and no links except the invite link, and send no email. Account a already owns the group; account b joins with the invite link.

## Standard goals (M1)

1. Join by invite link (as b), and sign in with a code.
2. Make an event.
3. Upload 10 generated photos (create them with a script; never real photos).
4. View a photo, step through them (arrows, swipe on a phone), download one original.
5. Delete one of your own photos.
6. Download everyone (the zip), then upload another photo and check the next press makes a new zip (no stale-zip note).
7. Switch between events (sidebar on desktop, menu on a phone).
8. Two people uploading to the same event at once.
9. Slow connection and going offline during an upload; Back, reload and leaving halfway.

**Each milestone adds its own goals here.** M2 (faces): process an event, confirm "That's me", turn face matching off, delete a test account. M3 (recap): open the recap, share a card, hide yourself from awards.

## Prompt template for the tester

```
You are testing a web app on the live site: <SITE>. You have not seen its code; do not look for it.
Rules: change nothing in the product; report bugs only. Use only these throwaway accounts:
bugbash-a@example.com and bugbash-b@example.com. Sign in at <SITE>/signin: type the email, tap "I already have a code"
(no email is sent), then run `make bugbash-code WHO=a` (or `WHO=b`) and type the 6 digits.
Account a owns the group "Bug bash (throwaway)". Account b joins with <INVITE LINK>.
Never touch any other group, account or photo. Generate test photos yourself (never use real photos).
Test at phone (390 px wide) and desktop (1280 px) size, on a throttled slow connection, and as both people at once.
Goals: <the standard goals list, plus this milestone's goals>
Keep your scripts and screenshots in web/.bugbash/ (git-ignored). Do not commit anything.
Report every problem in the format below, then list what worked fine.
```

## Report format

One entry per bug:

- **Title:** short and plain.
- **Severity:** high (data loss, stuck, can't continue), medium (wrong or confusing but there is a way round), low (cosmetic or wording).
- **Where:** page and screen size (phone or desktop).
- **Steps:** numbered, so someone else can repeat them.
- **Expected** and **Actual**.
- **Screenshot:** path under `web/.bugbash/shots/` (not committed).

Finish with a "Worked fine" list. The orchestrator saves the report as `docs/bug-bash/<date>.md` with the outcome of each bug (fixed in PR #, planned, or on the polish list).
