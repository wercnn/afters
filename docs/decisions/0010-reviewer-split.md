# ADR-0010: Opus reviews risky PRs, Sonnet reviews small ones

- Status: accepted (amends ADR-0005); amended 2026-12-25 for docs-only PRs (owner's choice, PR #50) and 2026-12-26 for UI/test-only PRs and loosened tests (owner's choice)
- Date: 2026-12-19
- Tasks: all
- PRs: #50, (review rules 2)
- Docs affected: CLAUDE.md

## Context
Opus reviewing every PR uses up usage limits fastest and stalls progress. Most PRs are small and well covered by tests.

## Decision
- `reviewer` (Opus): PRs of `{opus}` tasks and any PR touching migrations, RLS, auth, storage access or deletion.
- `reviewer-light` (Sonnet): all other PRs.
- **Docs-only PRs** (only `docs/`, PLAN.md, PROGRESS.md, NEEDS_YOU.md or YOUR_CHECKLIST.md) get one `reviewer-light` pass, even for an `{opus}` task. A verdict that has only non-blocking points needs no second round. Anything touching code, config, auth, the database or CLAUDE.md keeps the rule above. This was added on 2026-12-25 at the owner's request, to cut wait time on plan and doc updates that CI and the next code PR review cover anyway.

- **UI-and-test-only PRs** (2026-12-26, owner's choice) also get `reviewer-light`, which must check that each bug-fix test really fails without the fix. **Any PR that deletes, skips or loosens an existing test** (removed or weaker checks, longer timeouts, added retries) gets the full `reviewer` even if it's UI only, and its description lists each one with the reason. This keeps the cheaper review where tests carry the safety, and the stronger one wherever the safety net itself is being changed.

## Alternatives considered
- Opus for everything — best reviews, slowest progress.
- Sonnet for everything — risky for security and data-model changes.

## Consequences
Small PRs get a lighter review; CI tests remain the main gate. If problems slip through in the weekly skim, move that kind of PR to the Opus reviewer.
