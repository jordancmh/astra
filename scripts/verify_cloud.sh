#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-}"
if [[ -z "$BASE_URL" ]]; then
  echo "Usage: $0 http://<EC2_PUBLIC_IP_OR_HOST>"
  exit 1
fi
BASE_URL="${BASE_URL%/}"

PASS=0
FAIL=0

pass() { echo "[PASS] $1"; PASS=$((PASS + 1)); }
fail() { echo "[FAIL] $1"; FAIL=$((FAIL + 1)); }

http_req() {
  local method="$1"
  local path="$2"
  local data="${3:-}"
  local out_file
  out_file=$(mktemp)

  local meta
  if [[ -n "$data" ]]; then
    meta=$(curl -sS -o "$out_file" -w "%{http_code} %{time_total}" \
      -X "$method" \
      -H "Origin: ${BASE_URL}" \
      -H "Content-Type: application/json" \
      -d "$data" \
      "${BASE_URL}${path}")
  else
    meta=$(curl -sS -o "$out_file" -w "%{http_code} %{time_total}" \
      -X "$method" \
      -H "Origin: ${BASE_URL}" \
      "${BASE_URL}${path}")
  fi

  HTTP_CODE=$(echo "$meta" | awk '{print $1}')
  HTTP_MS=$(python3 -c "print(f'{float(\"$(echo "$meta" | awk '{print $2}')\") * 1000:.1f}')")
  HTTP_BODY=$(cat "$out_file")
  rm -f "$out_file"
}

echo "================================================================"
echo " ASTRA Cloud Endpoint Verification (Issue #23)"
echo " Target : ${BASE_URL}"
echo " Date   : $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
echo "================================================================"

# 1. Frontend SPA root & deep-link fallback
http_req GET "/"
[[ "$HTTP_CODE" == "200" ]] && pass "SPA root / -> 200 OK (${HTTP_MS} ms)" || fail "SPA root / -> HTTP ${HTTP_CODE}"

http_req GET "/dashboard"
[[ "$HTTP_CODE" == "200" ]] && pass "SPA fallback /dashboard -> 200 OK (${HTTP_MS} ms)" || fail "SPA fallback /dashboard -> HTTP ${HTTP_CODE}"

# 2. Runtime Mapbox token injection & no-store header (without leaking token)
ENV_HEADERS=$(curl -sS -D - -o /tmp/astra_env.js "${BASE_URL}/env.js")
ENV_CODE=$(echo "$ENV_HEADERS" | head -n 1 | awk '{print $2}')
if [[ "$ENV_CODE" == "200" ]] && echo "$ENV_HEADERS" | grep -iq "no-store"; then
  TOKEN_LEN=$(python3 -c "
import re
txt = open('/tmp/astra_env.js').read()
m = re.search(r'MAPBOX_ACCESS_TOKEN\s*:\s*[\"\x27]([^\"\x27]*)[\"\x27]', txt)
print(len(m.group(1)) if m else 0)
")
  if [[ "$TOKEN_LEN" -gt 10 ]]; then
    pass "/env.js -> 200 OK, Cache-Control: no-store, token injected (${TOKEN_LEN} chars)"
  else
    fail "/env.js served but MAPBOX_ACCESS_TOKEN appears empty (len=${TOKEN_LEN})"
  fi
else
  fail "/env.js failed (HTTP ${ENV_CODE}) or missing Cache-Control: no-store"
fi
rm -f /tmp/astra_env.js

# 3. Backend Health via Nginx /api/ proxy
http_req GET "/api/v1/health"
HEALTH_OK=$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(d.get('status')=='UP' and d.get('database')=='UP')" "$HTTP_BODY" 2>/dev/null || echo "False")
if [[ "$HTTP_CODE" == "200" && "$HEALTH_OK" == "True" ]]; then
  pass "GET /api/v1/health -> 200 UP + PostGIS UP (${HTTP_MS} ms)"
else
  fail "GET /api/v1/health -> HTTP ${HTTP_CODE} body=${HTTP_BODY}"
fi

# 4. Reset clean state -> Seed 5 corridor vehicles -> Start simulation
http_req DELETE "/api/v1/anomalies"
http_req DELETE "/api/v1/simulation/reset"

http_req POST "/api/v1/simulation/seed"
SEED_COUNT=$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(d.get('vehicleCount', len(d.get('vehicles', []))))" "$HTTP_BODY" 2>/dev/null || echo "0")
if [[ "$HTTP_CODE" == "200" && "$SEED_COUNT" -ge 5 ]]; then
  pass "POST /api/v1/simulation/seed -> ${SEED_COUNT} vehicles seeded (${HTTP_MS} ms)"
else
  fail "POST /api/v1/simulation/seed -> HTTP ${HTTP_CODE} count=${SEED_COUNT} body=${HTTP_BODY}"
fi

http_req GET "/api/v1/fleet"
FLEET_TOTAL=$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(len(d.get('vehicles', [])))" "$HTTP_BODY" 2>/dev/null || echo "0")
[[ "$HTTP_CODE" == "200" && "$FLEET_TOTAL" -ge 5 ]] && pass "GET /api/v1/fleet -> ${FLEET_TOTAL} active vehicles (${HTTP_MS} ms)" || fail "GET /api/v1/fleet -> HTTP ${HTTP_CODE}"

http_req POST "/api/v1/simulation/start"
[[ "$HTTP_CODE" == "200" ]] && pass "POST /api/v1/simulation/start -> ticker started (${HTTP_MS} ms)" || fail "POST /api/v1/simulation/start -> HTTP ${HTTP_CODE}"

# 5. Inject Federal Highway Road Closure (Multi-agent conflict: V-001 P5 vs V-005 P1)
START_TS=$(python3 -c "import time; print(time.time())")
ANOMALY_PAYLOAD='{"anomalyType":"ROAD_CLOSURE","severity":"HIGH","latitude":3.0833,"longitude":101.5833,"radiusMeters":600.0}'
http_req POST "/api/v1/anomalies" "$ANOMALY_PAYLOAD"
if [[ "$HTTP_CODE" == "201" || "$HTTP_CODE" == "200" ]]; then
  ANOMALY_ID=$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(d.get('id') or d.get('anomaly',{}).get('id','UNKNOWN'))" "$HTTP_BODY" 2>/dev/null || echo "UNKNOWN")
  pass "POST /api/v1/anomalies (Federal Hwy) -> HTTP ${HTTP_CODE}, id=${ANOMALY_ID} (${HTTP_MS} ms)"
else
  fail "POST /api/v1/anomalies -> HTTP ${HTTP_CODE} body=${HTTP_BODY}"
  ANOMALY_ID="UNKNOWN"
fi

# 6. Wait for Python MAS over MCP SSE to negotiate & commit detours (up to 16s)
REROUTED_OK="False"
ELAPSED_S="0"
for attempt in $(seq 1 8); do
  sleep 2
  http_req GET "/api/v1/fleet"
  REROUTING_CNT=$(python3 -c "
import json, sys
d = json.loads(sys.argv[1])
vs = d.get('vehicles', [])
print(sum(1 for v in vs if v.get('status') == 'REROUTING'))
" "$HTTP_BODY" 2>/dev/null || echo "0")

  http_req GET "/api/v1/events?limit=10"
  MATCHED_EVENTS=$(python3 -c "
import json, sys
raw = json.loads(sys.argv[1])
evts = raw if isinstance(raw, list) else raw.get('events', [])
aid = sys.argv[2]
print(sum(1 for e in evts if aid == 'UNKNOWN' or e.get('anomalyId') == aid or aid in str(e)))
" "$HTTP_BODY" "$ANOMALY_ID" 2>/dev/null || echo "0")

  if [[ "$REROUTING_CNT" -ge 1 && "$MATCHED_EVENTS" -ge 1 ]]; then
    ELAPSED_S=$(python3 -c "import time; print(f'{time.time() - float(\"${START_TS}\"):.2f}')")
    REROUTED_OK="True"
    break
  fi
done

if [[ "$REROUTED_OK" == "True" ]]; then
  pass "MAS MCP SSE Negotiation & Reroute -> ${REROUTING_CNT} vehicle(s) REROUTING, ${MATCHED_EVENTS} event(s) logged in ${ELAPSED_S}s"
else
  fail "MAS did not complete rerouting within 16s (rerouting=${REROUTING_CNT}, events=${MATCHED_EVENTS})"
fi

# 7. Cleanup & verify Fleet Normalization back to NOMINAL
http_req POST "/api/v1/simulation/stop"
http_req DELETE "/api/v1/anomalies"
if [[ "$HTTP_CODE" == "200" || "$HTTP_CODE" == "204" ]]; then
  http_req GET "/api/v1/fleet"
  NOMINAL_CNT=$(python3 -c "
import json, sys
vs = json.loads(sys.argv[1]).get('vehicles', [])
print(sum(1 for v in vs if v.get('status') == 'NOMINAL'))
" "$HTTP_BODY" 2>/dev/null || echo "0")
  [[ "$NOMINAL_CNT" -ge 5 ]] && pass "DELETE /api/v1/anomalies -> normalized ${NOMINAL_CNT}/5 vehicles back to NOMINAL" || fail "Normalization incomplete (nominal=${NOMINAL_CNT})"
else
  fail "DELETE /api/v1/anomalies -> HTTP ${HTTP_CODE}"
fi

http_req DELETE "/api/v1/simulation/reset"
[[ "$HTTP_CODE" == "200" || "$HTTP_CODE" == "204" ]] && pass "DELETE /api/v1/simulation/reset -> clean teardown complete" || fail "Reset failed (HTTP ${HTTP_CODE})"

echo "================================================================"
echo " SUMMARY: ${PASS} PASSED | ${FAIL} FAILED"
echo "================================================================"
[[ "$FAIL" -eq 0 ]]
