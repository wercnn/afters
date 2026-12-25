# ADR-0019: Contact-sheet design and the "Who was there" rule

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.6e (1.6e1–1.6e7)
- PRs: (filled in as each part merges)
- Docs affected: docs/design.md, docs/architecture.md, docs/awards.md

## Context
After trying the app locally, the owner found the plain look and navigation unclear. There was no way to see a group's other events from an event, and the big "I was there" button wasn't explained and felt pointless. The app is mostly used on phones. The owner compared three style options and then chose a fourth, the "contact sheet" design described in `docs/design.md`, with reference images in `docs/design/`.

## Decision
- **Look:** follow `docs/design.md`. It uses one light theme (no dark mode) and a fixed set of tokens in `globals.css` under `@theme`. Barlow Condensed is the main type, with VT323 for date stamps and the code boxes. Corners are square, and the primary colour is red.
- **Film strips:** all strip drawing (sprocket holes, frame numbers, tilt, blank frames) lives in one `FilmStrip` component. One constant, `FILM_GRID` in `web/lib/config.ts`, switches the event grid between strips and a plain grid, so dropping the strips later is a one-line change.
- **Frame numbers** follow upload order (oldest is 1), so they don't shift when new photos arrive. The newest photo is still shown first.
- **Navigation:** a 256 px sidebar from 1024 px. Below that there's a top bar plus a slide-in menu holding the same sidebar. The event chips row was dropped after owner feedback; the menu is the only event list on phone.
- **Who was there** = everyone who has a photo in the event (any status) **∪** everyone with an `event_attendees` row. Uploading is enough, so nobody has to tap anything after a normal night.
  - The attendance control is a quiet text link. "+ I was there too" is shown only to someone with no photos in the event who hasn't marked themselves. "I wasn't there" is shown only to someone who has marked themselves.
  - Someone with photos counts as there however the mark is set, so they see neither link.
  - Later, people recognised in photos (face matching, milestone 2) join this set. Awards (3.3) already define "attended" as attendee ∪ uploader ∪ appears, so this rule matches it.
- **Not built** although the pictures show them, because there is no data for them:
  - "Tom invited you" (invite links belong to the group, not a person);
  - friend and event counts before joining;
  - zip progress and size;
  - "New photos since the last zip".

- **One actions element.** "Upload photos" and "Download all" are rendered once: a bar pinned to the bottom on phone and inline in the header on desktop. Text and role queries then match one element, and the zip states can't drift between two copies. Only one red button shows per view, so the zip buttons are secondary.

## Alternatives considered
- **Keep the big "I was there" button:** rejected. Most people would never tap it, and uploads already tell us who came.
- **Drop attendance marking entirely:** rejected. It's the only way to count someone who came but is in no photos and took none.
- **Photo-first dark, warm and playful, and clean minimal styles:** shown as options and not chosen.
- **A UI component library:** not allowed by the fixed stack (CLAUDE.md). Plain Tailwind is enough.

## Consequences
- Upload, retry, delete and zip behaviour don't change (ADR-0014, ADR-0017, ADR-0018). Only their wording and layout do, and the e2e tests change with them.
- Reading "Who was there" needs the event's uploaders. The event page already loads the photos with their uploader, so no new query or index is needed.
- No schema or RLS change: `event_attendees` already lets members mark and unmark themselves.
- The invite and sign-in pages show only blank frames, never the group's photos, to people who haven't joined.
