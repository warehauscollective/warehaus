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

: "${RUNNER_APP_PUBLISH_TOKEN:?RUNNER_APP_PUBLISH_TOKEN is not set}"
SITE="${CONVEX_SITE_URL:-https://unique-turtle-383.convex.site}"
[[ "$SITE" == "https://unique-turtle-383.convex.site" ]] \
  || { echo "Refusing to publish to $SITE: runner app releases go to production only." >&2; exit 1; }

HERE="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="$HERE/build/Warehaus-Portal.zip"
META="$HERE/build/release.json"
REASON_FILE="$HERE/build/failure-reason.txt"
# The reason goes to the log and, one line, to REASON_FILE for the Portal.
fail() {
  echo "$1" >&2
  mkdir -p "$HERE/build"
  printf '%s\n' "$1" >"$REASON_FILE"
  exit 1
}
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

UPLOAD_URL="$(authed -X POST "$SITE/runner-app/upload-url" | jq -er .uploadUrl)" \
  || fail "The Portal did not give an upload URL for the release."
STORAGE_ID="$(curl --fail-with-body --silent --show-error -X POST \
  -H "Content-Type: application/zip" --data-binary "@$ZIP" "$UPLOAD_URL" | jq -er .storageId)" \
  || fail "Uploading the release zip to the Portal failed."
BODY="$(jq -c --arg storageId "$STORAGE_ID" --arg sha "$COMMIT" \
  '. + {storageId: $storageId} + (if $sha == "" then {} else {sha: $sha} end)' "$META")"
RESULT="$(authed -X POST -H "Content-Type: application/json" --data "$BODY" "$SITE/runner-app/release")" \
  || fail "The Portal refused the release: $(jq -r '.error // empty' <<<"${RESULT:-}" 2>/dev/null)"
echo "$RESULT" | jq .
[[ "$(jq -r .ok <<<"$RESULT")" == "true" ]] || fail "The release was not recorded."
echo "Published. Staff see it in Set up runner; runners pick it up between runs."
