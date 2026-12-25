# Data model

Purpose: every table, its columns and its row-level security policies. Any migration change updates this file in the same PR.

The schema supports many groups even though one friend group uses it first. Every event belongs to a group, and membership controls access.

## Tables
To be filled in by task 0.5a (tables) and task 0.5b (RLS policies).

## Jobs
Background work is rows in `jobs`, which the worker polls (ADR-0002).

## Related decisions
ADR-0002
