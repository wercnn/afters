# ADR-0007: Sign-in with email + 6-digit code, via custom SMTP

- Status: accepted
- Date: 2026-12-19
- Tasks: 1.1, 1.7, 1.8
- PRs: #8, #9
- Docs affected: docs/auth-and-privacy.md

## Context
Anonymous guest sign-in is zero-friction but ties identity to one device: switching phones or clearing cookies creates a "new person" and splits uploads and face claims. The owner confirmed friends are fine signing in with email once.

## Decision
- Require email sign-in from the start, using Supabase email OTP (a 6-digit code), not magic links. Links often open in in-app browsers (Gmail, Instagram) and the session ends up in the wrong place.
- Send auth emails through a custom SMTP provider (Resend or Brevo free tier) from the owner's domain. Supabase's default sender only delivers to the project team's addresses, so friends would never receive codes.

## Alternatives considered
- Anonymous sign-in with optional email later — technically easy (an email can be attached to an anonymous user, keeping the same ID) but more states to handle; not needed since friends accept email.
- Magic links — the in-app browser problem above.

## Consequences
Needs a domain and an email provider account. One stable identity per person across devices, which face consent and awards rely on.
