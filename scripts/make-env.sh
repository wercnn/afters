#!/usr/bin/env bash
# Creates .env from .env.example, filling local keys from `supabase status` (local dev only).
# Usage: make env   (Supabase must be running: `supabase start`)
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env already exists; not overwriting." >&2; exit 0; fi
status="$(supabase status -o env)"
get() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p"; }
sed \
  -e "s|^S3_ACCESS_KEY_ID=.*|S3_ACCESS_KEY_ID=$(get S3_PROTOCOL_ACCESS_KEY_ID)|" \
  -e "s|^S3_SECRET_ACCESS_KEY=.*|S3_SECRET_ACCESS_KEY=$(get S3_PROTOCOL_ACCESS_KEY_SECRET)|" \
  -e "s|^SUPABASE_ANON_KEY=.*|SUPABASE_ANON_KEY=$(get PUBLISHABLE_KEY)|" \
  -e "s|^SUPABASE_SERVICE_ROLE_KEY=.*|SUPABASE_SERVICE_ROLE_KEY=$(get SECRET_KEY)|" \
  .env.example > .env
echo "Wrote .env with local Supabase keys."
