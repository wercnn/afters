# ADR-0009: Keep all face data for now

- Status: accepted (revisit before a second friend group joins)
- Date: 2026-12-19
- Tasks: 2.1, 2.2
- PRs:
- Docs affected: docs/auth-and-privacy.md

## Context
Clustering computes embeddings for every detected face, including strangers in the background. Deleting unclaimed faces after an event is better for privacy but adds a cleanup job.

## Decision
Keep all face data during the friends phase. Personal, non-commercial use within one group. Consenting users can still turn matching off or delete their account, which removes their data (task 2.5).

## Alternatives considered
- Delete unclaimed embeddings 14 days after an event, keeping one averaged face per consenting user — the planned approach once the app goes beyond one group.

## Consequences
Simpler for now. Adding the cleanup later is straightforward because claimed faces are already distinguishable (`faces.user_id`, `face_clusters.status`). Must be done before any other group uses the app.
