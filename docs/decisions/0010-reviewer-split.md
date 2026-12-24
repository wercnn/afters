# ADR-0010: Opus reviews risky PRs, Sonnet reviews small ones

- Status: accepted (amends ADR-0005)
- Date: 2026-12-19
- Tasks: all
- PRs:
- Docs affected: CLAUDE.md

## Context
Opus reviewing every PR uses up usage limits fastest and stalls progress. Most PRs are small and well covered by tests.

## Decision
- `reviewer` (Opus): PRs of `{opus}` tasks and any PR touching migrations, RLS, auth, storage access or deletion.
- `reviewer-light` (Sonnet): all other PRs.

## Alternatives considered
- Opus for everything — best reviews, slowest progress.
- Sonnet for everything — risky for security and data-model changes.

## Consequences
Small PRs get a lighter review; CI tests remain the main gate. If problems slip through in the weekly skim, move that kind of PR to the Opus reviewer.
