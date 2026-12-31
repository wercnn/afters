## Blocked on: nothing urgent. Unattended evening run (31 Dec) in progress; C will wait for your look.
Why: you asked me to do everything that doesn't need you. 1.8xc, 1.8xd and 1.8xe are merged (#124–#126). The one download button on laptops (1.8y, decision C) is being built as two PRs that will **not** be merged until you've seen it on the real app at laptop size.
What you need to do (when you're back, no rush):
1. **Look at C:** before/after screenshots at laptop size: https://claude.ai/artifact/Qh2juNyMiQVxbzntCcYkFa. Say "merge C" or what to change.
   - **Size:** the button PR (#130) is about 1,270 changed lines against the 600 limit, mostly the rewritten download test and removed old zip code. It can't be split into parts whose tests pass on their own. OK to merge it as one PR?
2. **1.8c Domain and email:** still the only blocker for friends signing in. Buy a domain and set up an SMTP sender (see YOUR_CHECKLIST.md), then tell me.
What to give me back: your verdict on C; the domain + SMTP details when you have them.
Estimated time for you: C about 5–10 minutes; domain and SMTP about 30–60 minutes.
Open PRs (waiting for you, do not merge): https://github.com/wercnn/afters/pull/129 (C server side), https://github.com/wercnn/afters/pull/130 (C the button, stacked on #129).

### Questions (no rush), all in one place
1. "I was there" (design question 6): parked, unchanged. Options: https://claude.ai/artifact/HaG5gaUVDeNhMCBecVJa1G
2. Screenshot rule for CLAUDE.md: parked; agents self-check screenshots meanwhile.
3. Vercel's free plan has a daily deploy limit; only main deploys (#94). Keep waiting rather than paying for Pro.
4. Android saving (plain downloads) has never been tried on a real Android phone. If a friend has one, a 2-minute try would confirm it.
5. On a phone, tapping "✓ Download started" again (Android, or an iPhone fallback) downloads every photo again without saying so. Keep, or ask first? (from 1.8y)
