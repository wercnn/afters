# ADR-0001: Next.js + Supabase + one Python worker

- Status: accepted (storage part superseded by ADR-0006)
- Date: 2026-12-19
- Tasks: 0.1
- PRs:
- Docs affected: docs/architecture.md

## Context
Built mostly by coding agents with little human time. Must be usable by one friend group quickly and able to grow to many groups later. The biggest risk is time lost on infrastructure, not the UI.

## Decision
Three pieces: a Next.js app on Vercel, Supabase (Postgres + pgvector, Auth, Storage), and one Python worker for all image and ML work.

## Alternatives considered
- Cloudflare R2 for storage — zero egress fees don't matter at friend scale; it adds another service and more CORS setup. Revisit when egress costs matter.
- Separate auth provider (Clerk) — Supabase Auth covers anonymous guests and magic links.
- GPU host (Modal/RunPod) — InsightFace on CPU handles hundreds of photos per event fine.

## Consequences
Few moving parts, and local development works fully offline with the Supabase CLI. Storage and worker hosting sit behind small modules so they can be swapped when scaling.
