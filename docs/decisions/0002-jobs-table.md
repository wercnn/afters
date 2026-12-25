# ADR-0002: Background jobs via a Postgres `jobs` table

- Status: accepted
- Date: 2026-12-19
- Tasks: 0.5a, 1.4
- PRs: #5, #13
- Docs affected: docs/worker.md, docs/data-model.md

## Context
Uploads need async processing (thumbnails, EXIF, faces). Volume is small: hundreds of photos per event.

## Decision
The web app inserts rows into `jobs`. The worker polls with `SELECT … FOR UPDATE SKIP LOCKED`, max 3 attempts, and stores errors on the row.

## Alternatives considered
- BullMQ/Redis, Trigger.dev, SQS — another service to run, configure and pay for, with no benefit at this volume.

## Consequences
Jobs are visible and debuggable in plain SQL. Polling adds a few seconds of latency. Revisit at thousands of jobs per minute.
