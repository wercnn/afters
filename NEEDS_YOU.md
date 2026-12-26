## Today's run (owner's list of 26 Dec): in progress

### Shipped (live, `make smoke` green after each app change)
- #81 **Delete event** (owner only, type the name; "Event deleted" message after). #82 **"✓ Link copied"** on Invite friends.
- #74 Workflow rules; #79 PRs only waiting for you don't count toward the two in review.
- #75 **Invite friends** never leaves the page (share sheet on phones, copy on desktop). Known gap: no visible "copied" on desktop yet → 1.8n.
- #77 **Loading placeholders** match the page.
- #76 **Photo delete rule** (uploader or group owner), migration applied to production with your approval and checked (read-only).
- #80 **Owners can delete members' photos** ("Delete Sam’s photo" → "Really delete Sam’s photo?").
- #78 Worker job that cleans up a deleted event's storage 15 min later.

### In progress
- #83 your speed-ups as rules (batched records PRs, Fix round / Missed bug lines, review at PR open): in review.
- 1.8o screenshot sweep of everything shipped: running. You'll get one page with the shots and findings; fixes in one or two PRs.
- Then: 1.8p lazy-load grid photos, 1.6k zip rebuild after a delete, 1.6l save-to-phone test page, 1.8m follow-ups, 1.8q photo speed.

### Waiting for you
- Nothing right now. Coming: the 1.6l test page to try on your iPhone and an Android, and 1.8q asks before backfilling thumbnails in production.

### Questions (no rush), all in one place
0. **Vercel build rate limit (free plan):** Vercel refused new builds today ("build-rate-limit"). Merges may not go live until it resets (up to 24 h). Pro would lift it but costs money; my suggestion is to wait. Phone checks of new things may move to tomorrow.
0b. For the next records PR: add to the polish task "check whether 'Event deleted' and the error banners can get stuck in the address like the sign-out note did".
1. "I was there" (design question 6): left open, as you asked. It stays as it is. Options when you're ready: https://claude.ai/artifact/HaG5gaUVDeNhMCBecVJa1G (plus D: remove it from the event page, ask "Was anyone else there?" at the recap).
2. Screenshot rule for CLAUDE.md: parked by you. Meanwhile agents self-check screenshots (nothing comes to you except design changes), and an `expectVisible()` test helper goes into 1.8m.
3. Coming later, not yet: try the 1.6l test page on an iPhone and an Android; OK the 1.8q thumbnail backfill before it runs on production.

### Try on your phone
- Menu → **Invite friends**: the share sheet opens with the link, and you stay on the page.
- Open a friend's photo as the group owner: **Delete Sam’s photo** is there; as a member it isn't.
- Reload an event or group page: the grey placeholder lines up with the page.
