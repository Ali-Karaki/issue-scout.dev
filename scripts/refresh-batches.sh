#!/usr/bin/env bash
# Calls the refresh-batch endpoint BATCHES times, PAUSE_SECONDS apart.
# Stops at the end of a cycle, or after a batch that refreshed nothing (GitHub or
# Upstash trouble): the endpoint keeps its position, so the next run resumes there.
set -uo pipefail
: "${CRON_SECRET:?CRON_SECRET is required}"
SITE_URL="${SITE_URL:-$(jq -r '.url' config/site.json)}"
BATCHES="${BATCHES:-8}"
PAUSE_SECONDS="${PAUSE_SECONDS:-240}"

for ((i = 1; i <= BATCHES; i++)); do
  if ! body=$(curl -sS --fail-with-body --max-time 330 -X POST \
    -H "Authorization: Bearer $CRON_SECRET" \
    "$SITE_URL/api/cron/refresh-batch"); then
    echo "Batch $i/$BATCHES failed: $body" >&2
    exit 1
  fi
  echo "Batch $i/$BATCHES: $body"
  if jq -e '.skipped == true' <<<"$body" >/dev/null; then
    echo "Another refresh holds the lock."
  elif jq -e '(.refreshed | length) == 0' <<<"$body" >/dev/null; then
    echo "Nothing was refreshed; stopping." >&2
    exit 1
  elif jq -e '.cycleComplete == true' <<<"$body" >/dev/null; then
    echo "Cycle complete."
    exit 0
  fi
  if ((i < BATCHES)); then sleep "$PAUSE_SECONDS"; fi
done
