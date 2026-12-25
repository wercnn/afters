# ADR-0016: Image pipeline: Pillow + pillow-heif + numpy, our own pHash and blur

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.4b, 1.4c, 3.3, 1.6d1
- PRs: #14, #15, #28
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
  - Duplicates re-pointed to a new original (task 1.6a) may be up to twice the near-duplicate threshold from that original, because the distance is measured to the old one.
  - This assumes one worker. With several workers, two near-identical photos processed at the same moment could both stay `ready`.
- **Images over Pillow's decompression-bomb limit** (about 179 megapixels) are marked `failed` and not retried.

## Alternatives considered
- imagehash. It's the standard library for this, but it adds SciPy (tens of MB) for a single DCT.
- OpenCV for Laplacian blur. Same reason, and it is an even bigger wheel.
- JPEG thumbnails. WebP is about 30% smaller at the same quality, and every current browser supports it.

## Check on real photos (2026-12-25)
96 real party photos from the owner's group chat were added to `worker/fixtures/photos/` (gitignored). They were downloaded from Instagram, so they are JPEGs 1170 px wide or 2480×3307, and none has EXIF:
- All 96 decode and get thumbnails, and `test_real_photo` passes.
- Of the 4,560 pairs, the closest two are 8 and 10 bits apart. Both are burst shots of the same scene a few seconds apart with different poses, which should both stay visible. The next closest are 16 bits apart (for example the same people, one sharp and one very blurry), and the remaining 4,543 pairs are 20 or more bits apart.
- No hash counted as low-detail.
- Blur scores range from 2 to 1564 (median 129). The lowest scores are visibly shaky shots.
- The near-duplicate threshold of **6 stays**. It catches re-shares and re-encodes (0–2 bits apart) and keeps burst shots. The margin to the closest real burst pair is only 2 bits, so check it again on photos uploaded straight from phones.
- Instagram strips EXIF, so photos shared through it have no `taken_at_local`. The time-based awards (Night Owl, First Home) skip an event if fewer than 50% of its photos have a time, so friends should upload from their phones, not from Instagram (task 3.3).

## Consequences
Small dependencies and low idle memory. Hash and blur values are our own, so they're stable across library upgrades, but they aren't comparable with other tools' pHashes. The near-duplicate threshold is a guess backed by synthetic tests. It was checked against 96 real photos (see above) and kept; check again on photos uploaded straight from phones.
