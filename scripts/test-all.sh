#!/usr/bin/env bash
set -u
BASE="${BASE_URL:-http://127.0.0.1:8080}"
PASS=0; FAIL=0
check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "PASS: $name"; PASS=$((PASS+1));
  else echo "FAIL: $name"; FAIL=$((FAIL+1)); fi
}
echo "=== TributAI smoke tests ($BASE) ==="
check "health" curl -sf "$BASE/api/health"
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $FAIL
