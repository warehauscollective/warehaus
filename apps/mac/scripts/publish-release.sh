#!/usr/bin/env bash
# CI only. Publishes the notarized zip from scripts/build-release.sh as the
# latest runner app release, through the Portal's publish path (Convex,
# apps/portal/convex/runnerApp.ts):
#
#   1. POST /runner-app/upload-url   a one-time Convex storage upload URL
#   2. POST <upload URL>             the zip; Convex answers with its storageId
#   3. POST /runner-app/release      version, build, sha256, size, minMacOS, storageId,
#                                    and sha: the main commit built (GITHUB_SHA, or
#                                    DEPLOY_SHA when the deploy workflow checked
#                                    out another commit). Deploy to main measures
#                                    Mac app changes from it.
#
# Steps 1 and 3 send RUNNER_APP_PUBLISH_TOKEN as a bearer token. A retried
# publish of the same build and hash is a no-op; a lower build is refused (409).
#
# This writes to PRODUCTION Convex. Only the release job in
# .github/workflows/runner-app-release.yml runs it, from main, by hand.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=failure-reason.sh
source "$HERE/scripts/failure-reason.sh"
OUT="${MAC_BUILD_DIR:-$HERE/build}"
ZIP="$OUT/Warehaus-Portal.zip"
META="$OUT/release.json"
REASON_FILE="$OUT/failure-reason.txt"
# What curl and the Portal answered, for the reason. Never holds the token.
PUBLISH_LOG="$OUT/publish.log"
# fail <reason> [log]: the reason goes to the log and, one line, to
# REASON_FILE for the Portal. With a log, it ends with what the Portal
# answered, or else the log's first error line (curl's message).
fail() {
  local reason="$1" line=""
  if [[ -n "${2:-}" ]]; then
    line="$(grep -m1 '^Portal: ' "$2" 2>/dev/null || true)"
    if [[ -n "$line" ]]; then line="$(reason_line "$line")"; else line="$(first_error_line "$2")"; fi
  fi
  [[ -n "$line" ]] && reason="${reason%.}: $line"
  echo "$reason" >&2
  mkdir -p "$OUT"
  printf '%s\n' "$(reason_line "Publish: $reason" 480)" >"$REASON_FILE"
  exit 1
}
mkdir -p "$OUT"
: >"$PUBLISH_LOG"

[[ -n "${RUNNER_APP_PUBLISH_TOKEN:-}" ]] || fail "RUNNER_APP_PUBLISH_TOKEN is not set."
SITE="${CONVEX_SITE_URL:-https://unique-turtle-383.convex.site}"
[[ "$SITE" == "https://unique-turtle-383.convex.site" ]] \
  || fail "Refusing to publish to $SITE: runner app releases go to production only."
[[ -f "$ZIP" && -f "$META" ]] || fail "Run scripts/build-release.sh (with notarization) first."

SHA256="$(shasum -a 256 "$ZIP" | awk '{print $1}')"
[[ "$SHA256" == "$(jq -r .sha256 "$META")" ]] || fail "The zip does not match release.json."

# The commit the release was built from. The deploy workflow runs on main and
# checks out DEPLOY_SHA, so that wins over GITHUB_SHA (main's head at dispatch).
COMMIT="${DEPLOY_SHA:-${GITHUB_SHA:-}}"
if [[ -n "$COMMIT" && ! "$COMMIT" =~ ^[0-9a-f]{40}$ ]]; then
  fail "The release commit \"$COMMIT\" is not a full commit sha."
fi

# The token goes to curl on stdin, never on its command line or in the log.
authed() {
  printf 'header = "Authorization: Bearer %s"\n' "$RUNNER_APP_PUBLISH_TOKEN" \
    | curl --config - --fail-with-body --silent --show-error --retry 2 "$@"
}

echo "Publishing $(jq -r '"version \(.version), build \(.build), \(.size) bytes"' "$META")"

# answer <response>: what the Portal said, for the reason: its "error", or the
# body's first line. Logged in PUBLISH_LOG after curl's own message.
answer() {
  local said
  said="$(jq -r '.error // empty' <<<"$1" 2>/dev/null || true)"
  [[ -n "$said" ]] || said="$(head -n 1 <<<"$1")"
  [[ -n "$said" ]] && printf 'Portal: %s\n' "$said" >>"$PUBLISH_LOG"
  return 0
}

# Each call keeps curl's message (stderr) in PUBLISH_LOG; it never holds the
# token or the one-time upload URL.
RESPONSE="$(authed -X POST "$SITE/runner-app/upload-url" 2>>"$PUBLISH_LOG")" || { answer "${RESPONSE:-}"; fail "The Portal did not give an upload URL for the release." "$PUBLISH_LOG"; }
UPLOAD_URL="$(jq -er .uploadUrl <<<"$RESPONSE")" \
  || { answer "$RESPONSE"; fail "The Portal did not give an upload URL for the release." "$PUBLISH_LOG"; }
RESPONSE="$(curl --fail-with-body --silent --show-error -X POST \
  -H "Content-Type: application/zip" --data-binary "@$ZIP" "$UPLOAD_URL" 2>>"$PUBLISH_LOG")" \
  || { answer "${RESPONSE:-}"; fail "Uploading the release zip to the Portal failed." "$PUBLISH_LOG"; }
STORAGE_ID="$(jq -er .storageId <<<"$RESPONSE")" \
  || { answer "$RESPONSE"; fail "Uploading the release zip to the Portal failed." "$PUBLISH_LOG"; }
BODY="$(jq -c --arg storageId "$STORAGE_ID" --arg sha "$COMMIT" \
  '. + {storageId: $storageId} + (if $sha == "" then {} else {sha: $sha} end)' "$META")"
RESULT="$(authed -X POST -H "Content-Type: application/json" --data "$BODY" "$SITE/runner-app/release" 2>>"$PUBLISH_LOG")" \
  || { answer "${RESULT:-}"; fail "The Portal refused the release." "$PUBLISH_LOG"; }
echo "$RESULT" | jq .
[[ "$(jq -r .ok <<<"$RESULT")" == "true" ]] || { answer "$RESULT"; fail "The release was not recorded." "$PUBLISH_LOG"; }
echo "Published. Staff see it in Set up runner; runners pick it up between runs."
