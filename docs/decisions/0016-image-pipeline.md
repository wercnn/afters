# ADR-0016: Image pipeline: Pillow + pillow-heif + numpy, our own pHash and blur

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.4b, 1.4c, 3.3
- PRs: #14, #15
- Docs affected: docs/worker.md

## Context
`process_photo` must decode JPEG, PNG, WebP and iPhone HEIC. It applies the EXIF rotation and makes a thumbnail. It also reads when the photo was taken and computes a perceptual hash, used to find near-duplicates, and a blur score, used for "Shakiest Hands". The worker runs on Railway Hobby, where memory costs money (ADR-0008).

## Decision
- **Libraries:**
  - Pillow decodes and resizes images.
  - pillow-heif adds HEIC/HEIF support.
  - numpy does the maths.
  - We don't use imagehash, which pulls in SciPy and PyWavelets, or OpenCV, a large native library. Both jobs are about 10 lines of numpy each: pHash is a 32×32 DCT-II done by matrix multiplication, and blur is a 4-neighbour Laplacian done by array slicing.
- **Thumbnail:** WebP, longest side 1000 px, quality 80, upright (EXIF orientation applied), RGB (alpha flattened onto white). The original in storage is never changed.
- **Time taken:**
  - `taken_at_local` comes from EXIF DateTimeOriginal, or DateTimeDigitized if that's missing. Plain DateTime is ignored because editors rewrite it.
  - `taken_at_offset` comes from OffsetTimeOriginal (or OffsetTimeDigitized), in minutes east of UTC. It is null if absent or malformed.
  - Bad EXIF never fails a photo.
- **pHash:** 64 bits, stored as 16 hex characters. A Hamming distance of **6 or less** means near-duplicate (`NEAR_DUPLICATE_MAX_DISTANCE`). In tests, a re-encoded, 5%-brighter copy came out 0–2 bits away, and different scenes 22–34 bits away.
- **Blur score:** the variance of the Laplacian on a grey copy scaled to a 1000 px longest side, so scores don't depend on the camera's resolution. Higher means sharper.

- **Near-duplicate marking (1.4c):**
  - A new photo becomes `duplicate` of the earliest `ready` photo in the same event within the threshold.
  - Hashes with fewer than 16 or more than 48 bits set are "low detail" (flat, black or pocket shots) and never match, because they all collapse to nearly the same hash.
  - This assumes one worker. With several workers, two near-identical photos processed at the same moment could both stay `ready`.
- **Images over Pillow's decompression-bomb limit** (about 179 megapixels) are marked `failed` and not retried.

## Alternatives considered
- imagehash. It's the standard library for this, but it adds SciPy (tens of MB) for a single DCT.
- OpenCV for Laplacian blur. Same reason, and it is an even bigger wheel.
- JPEG thumbnails. WebP is about 30% smaller at the same quality, and every current browser supports it.

## Consequences
Small dependencies and low idle memory. Hash and blur values are our own, so they're stable across library upgrades, but they aren't comparable with other tools' pHashes. The near-duplicate threshold is a guess backed by synthetic tests. Revisit it with real photos once `worker/fixtures/photos/` is filled; `test_real_photo` runs on them automatically.
