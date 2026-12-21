#!/usr/bin/env bash
# Integration tests for the /ingest Edge Function.
#
# Requires a provisioned test device. Create one with:
#   select * from private.provision_device('<owner_uuid>', '<plant_uuid>', 'test-node');
# then:
#   BONSAI_DEVICE_TOKEN=<token> ./scripts/test-ingest.sh
#
# Every check asserts, so a non-zero exit means something regressed.

set -uo pipefail

URL="${BONSAI_INGEST_URL:-https://bepkkirkhmfbkztkzuss.supabase.co/functions/v1/ingest}"
TOK="${BONSAI_DEVICE_TOKEN:?set BONSAI_DEVICE_TOKEN to a provisioned device token}"

pass=0; fail=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then echo "  PASS  $1"; pass=$((pass+1))
  else echo "  FAIL  $1 (expected '$2', got '$3')"; fail=$((fail+1)); fi
}
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
post() { curl -s -X POST "$URL" -H "Authorization: Bearer $TOK" -H "content-type: application/json" -d "$1"; }
field() { python -c "import sys,json;print(json.load(sys.stdin).get('$1'))"; }

echo "auth"
check "bad token rejected"   401 "$(code -X POST "$URL" -H "Authorization: Bearer WRONG" -H 'content-type: application/json' -d '{"readings":[]}')"
check "missing token rejected" 401 "$(code -X POST "$URL" -H 'content-type: application/json' -d '{"readings":[]}')"

echo "validation"
check "malformed json rejected" 400 "$(code -X POST "$URL" -H "Authorization: Bearer $TOK" -H 'content-type: application/json' -d 'not json')"
python -c "import json;print(json.dumps({'readings':[{'seq':900000+i,'moisture':40} for i in range(501)]}))" > /tmp/bonsai_big.json
check "oversized batch rejected" 413 "$(code -X POST "$URL" -H "Authorization: Bearer $TOK" -H 'content-type: application/json' --data-binary @/tmp/bonsai_big.json)"

echo "ingest + idempotency"
BASE=$(( $(date +%s) % 100000 * 10 ))
check "fresh batch accepted"  3 "$(post "{\"readings\":[{\"seq\":$((BASE+1)),\"moisture\":41.2},{\"seq\":$((BASE+2)),\"moisture\":40.8},{\"seq\":$((BASE+3)),\"moisture\":40.1}]}" | field accepted)"
check "replay dropped"        0 "$(post "{\"readings\":[{\"seq\":$((BASE+1)),\"moisture\":99},{\"seq\":$((BASE+2)),\"moisture\":99}]}" | field accepted)"
check "partial overlap"       2 "$(post "{\"readings\":[{\"seq\":$((BASE+3)),\"moisture\":50},{\"seq\":$((BASE+4)),\"moisture\":39.5},{\"seq\":$((BASE+5)),\"moisture\":39.0}]}" | field accepted)"

echo "injection resistance"
# A device claiming source=manual and someone else's plant_id must be ignored.
# Verify in SQL afterwards that this row landed as source='device' on its own plant.
check "spoofed source/plant accepted but neutralised" 1 \
  "$(post "{\"readings\":[{\"seq\":$((BASE+6)),\"moisture\":12.3,\"source\":\"manual\",\"plant_id\":\"99999999-9999-9999-9999-999999999999\"}]}" | field accepted)"

echo "commands"
check "GET returns desired_state" 200 "$(code -X GET "$URL" -H "Authorization: Bearer $TOK")"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
