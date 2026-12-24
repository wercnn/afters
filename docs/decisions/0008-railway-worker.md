# ADR-0008: Worker on Railway Hobby with lazy model loading

- Status: accepted
- Date: 2026-12-19
- Tasks: 1.4, 1.8, 2.1
- PRs:
- Docs affected: docs/worker.md

## Context
The worker must be always on to poll jobs. Railway Hobby is $5/month and that fee covers the first $5 of usage. Memory is billed at about $10 per GB-month, so a worker that keeps InsightFace loaded (~1 GB) would cost about $10–12/month.

## Decision
Run the worker on Railway Hobby. Load InsightFace only when a face job arrives, and unload it after 5 idle minutes, so idle memory stays around 150–250 MB and the bill stays near $5/month. Set a usage limit in Railway.

## Alternatives considered
- Owner's laptop — free, but nothing processes while it's off; no public demo.
- Serverless GPU (Modal etc.) — overkill at this volume, another account, cold starts.

## Consequences
The first face job after an idle period waits a few seconds for the model to load. Acceptable for after-event processing.
