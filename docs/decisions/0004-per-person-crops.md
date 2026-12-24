# ADR-0004: Per-person crops for vision-model attributes

- Status: accepted
- Date: 2026-12-19
- Tasks: 3.2
- PRs:
- Docs affected: docs/worker.md, docs/awards.md

## Context
Awards like "Most Likely to Have a Drink" need to know *which person* is holding a drink. A whole-photo vision-model call can say "someone is holding a beer" but can't reliably say who.

## Decision
For each face linked to a consenting user, crop the face box widened 1.6× and extended down 3× face height (to include hands), and send one vision-model call per crop returning strict JSON. Results are cached per face + model.

## Alternatives considered
- One whole-photo call asking the model to describe each person — attribution is unreliable in group shots.
- Object detector + hand-pose proximity (YOLO + MediaPipe) — more code and tuning for a similar result.

## Consequences
More calls (one per person-appearance) but each is cheap; capped per event. Crops can cut off a drink held far from the body. The accuracy is measured in task 3.6.
