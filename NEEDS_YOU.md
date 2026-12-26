## Today (26 Dec): most of the list is merged; waiting for Vercel to deploy it

### Merged (tests green; live once Vercel's daily limit resets)
- Invite friends: share on phones, "✓ Link copied" on desktop (#75, #82); digicam sound + whole-menu flash (#98).
- Photo delete by uploader or group owner (#76 migration applied, #80); Delete event with storage cleanup (#78, #81).
- Zip rebuilds itself about a minute after the last photo delete (#93).
- Loading placeholders match the page (#77); grid photos load first-row-first (#84).
- Sweep fixes (#85); "Photos by" filter row + one download button with "Made HH:MM" (#91); "20 DEC ’26" stamp (#95).
- Sign out: plain form, full page load, this device only, warns if uploads are running (#96).
- Google-app top bar fix (#88, live); photo viewer fills the screen sideways + `?debug=viewport` diagnostic (#92).
- Follow-ups (#97): flaky zip test, stricter sign-in test helper, `expectVisible()`, `?by=` through sign-in, long names, duplicate-only albums.
- Process/CI: #74, #79, #83, #89 (rules), #90 (CI split, ~1.8 min faster), #94 (only main deploys).
- Save-to-phone test page `/lab/save-test` (#99).

### Waiting for you
- **Phone check after the deploy** (I'll send one list then).
- **1.8q photo speed:** measure first; I'll ask before backfilling smaller thumbnails on production.

### Questions (no rush), all in one place
1. "I was there" (design question 6): parked, unchanged. Options: https://claude.ai/artifact/HaG5gaUVDeNhMCBecVJa1G
2. Screenshot rule for CLAUDE.md: parked; agents self-check screenshots meanwhile.
3. Vercel's free plan hit its daily deploy limit today; only main deploys now (#94). Pro would lift the limit but costs money; my suggestion is to keep waiting.
4. For the next records PR: add to the polish task "check whether 'Event deleted' and the error banners can get stuck in the address like the sign-out note did".
