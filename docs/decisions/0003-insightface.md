# ADR-0003: InsightFace behind `faces.py`

- Status: accepted
- Date: 2026-12-19
- Tasks: 2.1
- PRs:
- Docs affected: docs/worker.md, docs/auth-and-privacy.md

## Context
Faces need detecting and grouping so nobody tags photos by hand. Face embeddings are biometric data under UK GDPR.

## Decision
Use InsightFace `buffalo_l` (ONNX, CPU) for detection and 512-dim embeddings, accessed only through `worker/app/faces.py`. Faces are linked to a person only after consent ("That's me"). Users can turn matching off and delete their embeddings.

## Alternatives considered
- Cloud face APIs (e.g. AWS Rekognition) — commercial-friendly, but cost and an extra account; send biometric data to a third party.
- DeepFace / face_recognition — lower accuracy in group shots.

## Consequences
The pretrained InsightFace models are licensed for non-commercial use only. Fine for a personal/portfolio project. Any commercial launch must swap the model, which `faces.py` keeps to a single-file change.
