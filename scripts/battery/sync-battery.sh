#!/bin/bash
set -euo pipefail
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:$PATH"
# Sync MacBook, Keyboard, Mouse, AirPods battery, and Now Playing media to Ambient Dashboard
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_FILE="${CONFIG_FILE:-$HOME/.config/ambient-dashboard/reminders.env}"

DASHBOARD_API_URL="${DASHBOARD_API_URL:-}"
CRON_SECRET="${CRON_SECRET:-}"

if [[ -f "$CONFIG_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$CONFIG_FILE"
fi

if [[ -z "${DASHBOARD_API_URL:-}" || -z "${CRON_SECRET:-}" ]]; then
  echo "Error: DASHBOARD_API_URL and CRON_SECRET must be set (configure $CONFIG_FILE)" >&2
  exit 1
fi

NODE_BIN="$(command -v node || echo "/usr/local/bin/node")"
BATTERY_JSON="$("$NODE_BIN" "$SCRIPT_DIR/extract-battery.js")"

if [[ "${1:-}" == "--dry-run" ]]; then
  echo "Target: ${DASHBOARD_API_URL%/}/api/battery"
  echo "$BATTERY_JSON"
  exit 0
fi

if [[ "$BATTERY_JSON" == {* ]]; then
  CACHE_DIR="$HOME/.cache/ambient-dashboard"
  HASH_FILE="$CACHE_DIR/battery.hash"
  HEARTBEAT_SEC=600
  mkdir -p "$CACHE_DIR"

  CURRENT_HASH="$(printf '%s' "$BATTERY_JSON" | md5 -q 2>/dev/null || printf '%s' "$BATTERY_JSON" | shasum -a 256 | awk '{print $1}')"
  NOW_TS="$(date +%s)"

  if [[ "${1:-}" != "--force" && -f "$HASH_FILE" ]]; then
    read -r PREV_HASH PREV_TS < "$HASH_FILE" || true
    if [[ "${PREV_HASH:-}" == "$CURRENT_HASH" && -n "${PREV_TS:-}" && $((NOW_TS - PREV_TS)) -lt $HEARTBEAT_SEC ]]; then
      exit 0
    fi
  fi

  CURL_RC=0
  RESPONSE="$(curl -sS --connect-timeout 5 --max-time 15 -w "\n%{http_code}" -X POST "${DASHBOARD_API_URL%/}/api/battery" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${CRON_SECRET}" \
    -d "$BATTERY_JSON")" || CURL_RC=$?
  if [[ "$CURL_RC" -eq 6 || "$CURL_RC" -eq 7 || "$CURL_RC" -eq 28 ]]; then
    # Offline / DNS not ready yet; skip cleanly until next 2-min poll
    exit 0
  elif [[ "$CURL_RC" -ne 0 ]]; then
    exit "$CURL_RC"
  fi
  HTTP_CODE="${RESPONSE##*$'\n'}"
  if [[ ! "$HTTP_CODE" =~ ^2[0-9][0-9]$ ]]; then
    echo "Error syncing battery: HTTP $HTTP_CODE" >&2
    exit 1
  fi
  printf '%s %s\n' "$CURRENT_HASH" "$NOW_TS" > "$HASH_FILE"
fi
