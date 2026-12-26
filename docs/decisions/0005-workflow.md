# ADR-0005: Agent workflow — small PRs, model split, auto-merge

- Status: accepted (review part amended by ADR-0010)
- Date: 2026-12-19
- Tasks: all
- PRs:
- Docs affected: CLAUDE.md

## Context
The owner has little time to supervise. The repo should be easy to follow from the outside, with every change traceable to a task and the reasoning behind it.

## Decision
- One task per branch and PR, within ≤ 10 files / ≤ 400 lines. Amended 2026-12-26 (owner): UI-only work whose approved design comes from an options or before/after page may go to 600 lines; sign-in, database, storage, deletion and config stay at 400. The orchestrator may make small fixes (under about 50 lines, tests not counted) itself, still with a fresh reviewer.
- Opus orchestrates, implements risky tasks (`{opus}`), and reviews every PR from a fresh context.
- Sonnet implements all other tasks.
- CI must pass. The reviewer posts an APPROVE/CHANGES comment (GitHub doesn't allow self-approval).
- Auto-merge (squash) when both are green. Can be turned off with `AUTO_MERGE=false`.
- Decision records only for real choices. PRs and commits link to task IDs and decision IDs.

## Alternatives considered
- Owner merges every PR — safer but defeats the low-supervision goal.
- A doc for every commit — too much noise. Topic docs plus decision records carry the same information.

## Consequences
Same-model review shares blind spots, so CI tests remain the main gate. The owner should skim merged PRs weekly.
