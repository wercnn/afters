#!/usr/bin/env bash
# CI only (1.8xh): start the local Supabase stack. If a port is already in use, log which process holds the Supabase
# ports, stop the half-started stack and try once more. Any other failure fails at once.
set -uo pipefail
EXCLUDE=realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor

holders() {
  echo "--- who holds 54320-54329 ---"
  sudo ss -ltnp 'sport >= :54320 and sport <= :54329' || true
  sudo ss -tanp 'sport >= :54320 and sport <= :54329' || true
}

# Stream the output (so a hang still shows progress) and keep a copy to check the reason.
log=$(mktemp)
supabase start -x "$EXCLUDE" 2>&1 | tee "$log"; code=${PIPESTATUS[0]}
[ "$code" -eq 0 ] && exit 0
if ! grep -q "address already in use" "$log"; then exit "$code"; fi

echo "::warning::Supabase start found a port in use; starting once more (1.8xh)"
holders
supabase stop --no-backup || true
sleep 5
holders
supabase start -x "$EXCLUDE"
