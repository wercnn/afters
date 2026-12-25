# YOUR_CHECKLIST.md — the only things you need to do

All human work is bunched into short sessions. In between, Claude works on its own and writes NEEDS_YOU.md when it needs you.
Your habit: open NEEDS_YOU.md. Empty → say "continue". Not empty → do what it says.

Expected running cost: Railway about $5/month, domain about £10/year, vision model pennies per event. Everything else free.

## Session 1 — before starting (~25 min)
- [ ] Install: Git, Node 20+, Python 3.12 via uv, Docker Desktop (running), Supabase CLI, GitHub CLI.
- [ ] `gh auth login`.
- [ ] Create an empty **public** GitHub repo, clone it, unzip the starter files into it.
- [ ] Put 20–30 of your own photos in `worker/fixtures/photos/` (gitignored): some iPhone HEIC, a dark pub photo, a big group shot, a screenshot/forwarded photo with no EXIF, and two near-identical shots.
- [ ] Start Claude Code **on Opus** in the repo (`claude --model opus`) and say:
  > Read CLAUDE.md and PLAN.md and work through the plan. Stop only on the stop conditions in CLAUDE.md.
- [ ] **Watch the first hour.** When Claude asks for permission on a safe command, choose "always allow". After a few tasks it should stop asking.

## Session 1b — branch protection (~5 min), when Claude stops at 0.4
- [ ] GitHub repo → Settings → Rules/Branches → protect `main`: require a pull request, require the CI check, block force pushes. Don't require approvals.
- [ ] Say "continue".

## Session 2 — deploy accounts, when Claude stops at 1.7
Two stages, so you can deploy before picking the product name. NEEDS_YOU.md has the exact steps. Values go in `.env.production`.

**Stage 1, no domain (~30 min):**
- [ ] **Cloudflare R2:** create an account (no domain needed), an R2 bucket (ours is `afters-photo`) and an R2 API token with read/write on that bucket.
- [ ] **Supabase:** create a project (EU/London region). Built-in email is enough for now; it only reaches your own Supabase account address.
- [ ] **Vercel:** sign in with GitHub, import the repo (root `web`), add the env vars Claude lists, and note the `.vercel.app` address.
- [ ] **Railway:** sign up for Hobby ($5/month), create a service from the repo (root `worker`), add the env vars Claude lists, and **set a usage limit** (e.g. $10).
- [ ] For the smoke test, use the email you signed up to Supabase with.
- [ ] Say "continue".

**Stage 2, once you've picked the name (~20 min), when Claude stops at 1.8c:**
- [ ] **Cloudflare:** buy the domain (Registrar).
- [ ] **Email (Resend or Brevo, free tier):** create an account and verify the domain (add its DNS records in Cloudflare). Then in Supabase → Authentication → SMTP Settings, enable custom SMTP with its details, and raise the email rate limit to 30/hour.
- [ ] **Vercel:** add the domain.
- [ ] Tell Claude the domain and say "continue".

## Session 3 — real use (one evening)
- [ ] Open the live URL on your phone, sign in, upload some photos, download one.
- [ ] Send the invite link to friends.
- [ ] Tell Claude anything that broke or annoyed people.

## Session 4 — label one event (~20 min), when Claude stops at 2.7
- [ ] Open `/label/<event>` locally and click through the faces.
- [ ] Say "continue".

## Session 5 — vision-model key (~10 min), when Claude stops at 3.1
- [ ] Pick the cheapest current vision model (Claude can compare). **Set a monthly spending limit first** (e.g. £5).
- [ ] Put the key, `VLM_PROVIDER` and `VLM_MODEL` in `.env` and in Railway.
- [ ] Say "continue".

## Session 6 — finish (~15 min)
- [ ] Choose demo photos you're allowed to show.
- [ ] Read the README once and fix anything that doesn't sound like you.

## Weekly habit (~10 min)
- [ ] Skim merged PRs and docs/DECISIONS.md. If you disagree with a decision, tell Claude; it writes a new record that supersedes the old one.

## Friends phase privacy
- Tell friends faces are grouped automatically and they can turn it off or delete themselves in settings.
- Don't post friends' photos publicly without asking.
