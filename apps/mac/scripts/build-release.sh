#!/usr/bin/env bash
# Builds Warehaus Portal for release: Developer ID signed with the hardened
# runtime and a secure timestamp, notarized, stapled, and checked by
# Gatekeeper. The same script runs on a staff Mac and in GitHub Actions
# (.github/workflows/runner-app-release.yml).
#
#   apps/mac/scripts/build-release.sh [--skip-notarize | --unsigned] [--stage build|sign|notarize]
#
# Needs "Developer ID Application: Warehaus LLC (7XQWUC33C7)" with its private
# key in a keychain (never in the repo). On a Mac that is the login keychain;
# CI imports it into a temporary one (scripts/ci-keychain.sh).
#
# Notarization uses, in this order:
#   - an App Store Connect API key, when NOTARY_KEY_PATH, NOTARY_KEY_ID and
#     NOTARY_ISSUER_ID are all set (CI, from repository secrets)
#   - otherwise the notarytool keychain profile "warehaus-notary" (a staff Mac)
#
# Optional environment:
#   BUILD_NUMBER      CFBundleVersion. The app updates to a higher one. CI sets
#                     it to the commit count on main. Default: the project's.
#   MARKETING_VERSION CFBundleShortVersionString, overriding the Xcode
#                     project's. Deploy to main sets it to the number the
#                     Portal gives the release (1.4, 1.5); no one types it. A
#                     release build (notarized) refuses an empty or malformed
#                     value. Unset: the project's.
#   SIGNING_KEYCHAIN  the keychain that holds the identity. Default: the search list.
#
# --skip-notarize builds and checks the Developer ID signature, without
# notarizing. --unsigned needs no certificate at all: it builds, signs ad hoc
# with the hardened runtime and checks that (the PR dry run, which reads no
# secrets). Neither leaves a zip, because only a notarized build is published.
#
# --stage runs one stage, so a caller can report each one (Deploy to main,
# .github/workflows/portal-deploy.yml). Run them in order in one checkout:
#   build     tests the supervisor and builds Release (xcodebuild)
#   sign      bundles Node, gh and the runner, signs with the hardened runtime
#             and checks the signature
#   notarize  notarizes, staples, checks Gatekeeper and writes release.json
#             (with --skip-notarize or --unsigned: the Gatekeeper check only)
# Without --stage it runs all three.
#
# Output: apps/mac/build/Warehaus Portal.app, and after notarization
# Warehaus-Portal.zip plus release.json (version, build, sha256, size,
# minMacOS) for scripts/publish-release.sh. A failure writes its reason, one
# line, to build/failure-reason.txt, which the deploy workflow reports: what
# failed and its first failing test or error line (scripts/failure-reason.sh).
# A supervisor test failure reads "Mac tests: <first failing test>: <first
# error line>". Each step's output is kept in build/ (swift-test.log,
# xcodebuild.log, sign.log, notarize.log, staple.log) and still streamed to
# the run log.
#
# MAC_BUILD_DIR moves build/ (scripts/tests/failure-reason.test.sh uses a
# temporary one).
set -euo pipefail

IDENTITY="Developer ID Application: Warehaus LLC (7XQWUC33C7)"
TEAM_ID="7XQWUC33C7"
PROFILE="warehaus-notary"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=failure-reason.sh
source "$HERE/scripts/failure-reason.sh"
REASON_ROOT="$(cd "$HERE/../.." && pwd)"
OUT="${MAC_BUILD_DIR:-$HERE/build}"
DERIVED="$OUT/DerivedData"
APP="$OUT/Warehaus Portal.app"
ZIP="$OUT/Warehaus-Portal.zip"
META="$OUT/release.json"
REASON_FILE="$OUT/failure-reason.txt"
NOTARIZE=1
ADHOC=0
STAGE=""
usage() { echo "Usage: $0 [--skip-notarize | --unsigned] [--stage build|sign|notarize]" >&2; exit 2; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-notarize) NOTARIZE=0 ;;
    --unsigned) NOTARIZE=0; ADHOC=1 ;;
    --stage)
      case "${2:-}" in build|sign|notarize) STAGE="$2"; shift ;; *) usage ;; esac ;;
    *) usage ;;
  esac
  shift
done
# True when this run includes the stage: all of them without --stage.
stage() { [[ -z "$STAGE" || "$STAGE" == "$1" ]]; }

step() { printf '\n== %s\n' "$1"; }
# fail <reason> [log]: the reason goes to the log and, one line, to
# REASON_FILE for the Portal. With a log, it ends with the log's first error line.
fail() {
  local reason="$1" line=""
  [[ -n "${2:-}" ]] && line="$(first_error_line "$2")"
  [[ -n "$line" ]] && reason="${reason%.}: $line"
  echo "$reason" >&2
  mkdir -p "$OUT"
  printf '%s\n' "$(reason_line "$reason" 480)" >"$REASON_FILE"
  exit 1
}
# logged <log> <command…>: runs the command with its output streamed to the
# run log and appended to <log>. Its exit status is the command's.
logged() {
  local log="$1"; shift
  mkdir -p "$OUT"
  "$@" 2>&1 | tee -a "$log"
  return "${PIPESTATUS[0]}"
}
rm -f "$REASON_FILE"

# A release build takes its version from the Portal, so a missing or bad one
# stops it before anything is built.
VERSION_PATTERN='^[0-9]{1,3}\.[0-9]{1,3}(\.[0-9]{1,4})?$'
if [[ -n "${MARKETING_VERSION+set}" ]] && ! [[ "$MARKETING_VERSION" =~ $VERSION_PATTERN ]]; then
  if [[ "$NOTARIZE" == 1 ]]; then
    fail "MARKETING_VERSION must look like 1.4 or 1.4.0 on a release build, not \"$MARKETING_VERSION\"."
  fi
  echo "Ignoring MARKETING_VERSION \"$MARKETING_VERSION\": not a version, and this build is not released." >&2
  unset MARKETING_VERSION
fi

# What codesign signs with: the Developer ID, or "-" (ad hoc, no timestamp).
SIGN_ID="$IDENTITY"
TIMESTAMP="--timestamp"
KEYCHAIN_ARGS=()
if [[ "$ADHOC" == 1 ]]; then
  SIGN_ID="-"
  TIMESTAMP="--timestamp=none"
elif [[ -n "${SIGNING_KEYCHAIN:-}" ]]; then
  KEYCHAIN_ARGS=(--keychain "$SIGNING_KEYCHAIN")
fi

NOTARY_ARGS=(--keychain-profile "$PROFILE")
if [[ -n "${NOTARY_KEY_PATH:-}" || -n "${NOTARY_KEY_ID:-}" || -n "${NOTARY_ISSUER_ID:-}" ]]; then
  [[ -f "${NOTARY_KEY_PATH:-}" && -n "${NOTARY_KEY_ID:-}" && -n "${NOTARY_ISSUER_ID:-}" ]] \
    || fail "Set all of NOTARY_KEY_PATH (an existing .p8), NOTARY_KEY_ID and NOTARY_ISSUER_ID, or none."
  NOTARY_ARGS=(--key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID")
fi

if [[ "$ADHOC" == 0 && "$STAGE" != notarize ]]; then
  step "Checking the signing identity"
  security find-identity -v -p codesigning ${SIGNING_KEYCHAIN:+"$SIGNING_KEYCHAIN"} | grep -F "$IDENTITY" >/dev/null \
    || fail "Missing a valid \"$IDENTITY\" in the keychain."
fi

if stage build; then
  step "Testing the supervisor"
  # The output streams to the run log and stays in swift-test.log, which
  # names the first failing test and its first error line for the Portal.
  TEST_LOG="$OUT/swift-test.log"
  rm -f "$TEST_LOG"
  if ! logged "$TEST_LOG" swift test --quiet --package-path "$HERE"; then
    fail "$(swift_test_reason "$TEST_LOG")"
  fi

  step "Building Release (Apple silicon, macOS 14+)"
  rm -rf "$APP" "$ZIP" "$META"
  BUILD_SETTINGS=()
  [[ -n "${BUILD_NUMBER:-}" ]] && BUILD_SETTINGS+=("CURRENT_PROJECT_VERSION=$BUILD_NUMBER")
  [[ -n "${MARKETING_VERSION:-}" ]] && BUILD_SETTINGS+=("MARKETING_VERSION=$MARKETING_VERSION")
  if [[ "$ADHOC" == 1 ]]; then
    BUILD_SETTINGS+=("CODE_SIGN_IDENTITY=-" "DEVELOPMENT_TEAM=" "OTHER_CODE_SIGN_FLAGS=--timestamp=none")
  elif [[ -n "${SIGNING_KEYCHAIN:-}" ]]; then
    BUILD_SETTINGS+=("OTHER_CODE_SIGN_FLAGS=--timestamp --keychain $SIGNING_KEYCHAIN")
  fi
  BUILD_LOG="$OUT/xcodebuild.log"
  rm -f "$BUILD_LOG"
  logged "$BUILD_LOG" xcodebuild -project "$HERE/App/WarehausRunner.xcodeproj" -scheme "Warehaus Portal" \
    -configuration Release -derivedDataPath "$DERIVED" -destination "generic/platform=macOS" \
    ${BUILD_SETTINGS[@]+"${BUILD_SETTINGS[@]}"} build -quiet \
    || fail "Mac build: the Release build failed (xcodebuild)." "$BUILD_LOG"
  cp -R "$DERIVED/Build/Products/Release/Warehaus Portal.app" "$APP"
fi

# The later stages pick up the app the build stage left.
[[ -d "$APP" ]] || fail "Missing $APP. Run the build stage first."

if stage sign; then
  step "Signing with the hardened runtime"
  # Node, gh and the runner, signed inside out (Node with App/Node.entitlements).
  # Without --identity it signs them ad hoc (the --unsigned dry run). It finds the
  # identity through the keychain search list, where CI puts its temporary keychain.
  BUNDLE_ARGS=()
  [[ "$ADHOC" == 0 ]] && BUNDLE_ARGS=(--identity "$IDENTITY")
  SIGN_LOG="$OUT/sign.log"
  rm -f "$SIGN_LOG"
  logged "$SIGN_LOG" "$HERE/scripts/bundle-runtime.sh" "$APP" ${BUNDLE_ARGS[@]+"${BUNDLE_ARGS[@]}"} \
    || fail "Bundling Node, gh and the runner into the app failed." "$SIGN_LOG"
  : >"$SIGN_LOG"
  logged "$SIGN_LOG" codesign --force --options runtime "$TIMESTAMP" ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} \
    --entitlements "$HERE/App/WarehausRunner.entitlements" --sign "$SIGN_ID" "$APP" \
    || fail "Signing the app with the Developer ID failed (codesign)." "$SIGN_LOG"
  : >"$SIGN_LOG"
  logged "$SIGN_LOG" codesign --verify --deep --strict --verbose=2 "$APP" \
    || fail "The app's signature did not verify (codesign)." "$SIGN_LOG"

  step "Checking the signature"
  SIG="$(codesign -dvv "$APP" 2>&1)"
  grep -qE 'flags=.*runtime' <<<"$SIG" || fail "The hardened runtime is off."
  if [[ "$ADHOC" == 1 ]]; then
    grep -qF "Signature=adhoc" <<<"$SIG" || fail "Expected an ad hoc signature."
    echo "Ad hoc, hardened runtime. No certificate was used."
  else
    grep -qF "Authority=$IDENTITY" <<<"$SIG" || fail "Not signed by \"$IDENTITY\"."
    grep -qF "TeamIdentifier=$TEAM_ID" <<<"$SIG" || fail "Team identifier is not $TEAM_ID."
    grep -qE '^Timestamp=' <<<"$SIG" || fail "No secure timestamp."
    echo "Developer ID, team $TEAM_ID, hardened runtime, secure timestamp."
  fi
fi

VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
BUILD="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$APP/Contents/Info.plist")"
MIN_MACOS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist")"
echo "Version $VERSION, build $BUILD, macOS $MIN_MACOS or later."
if [[ -n "${MARKETING_VERSION:-}" && "$VERSION" != "$MARKETING_VERSION" ]]; then
  fail "The app reads version $VERSION, not $MARKETING_VERSION from the Portal."
fi

if ! stage notarize; then
  echo
  echo "Finished the $STAGE stage for $APP"
  exit 0
fi

if [[ "$NOTARIZE" == 1 ]]; then
  step "Notarizing (this waits for Apple)"
  ditto -c -k --keepParent "$APP" "$ZIP"
  NOTARY_LOG="$OUT/notarize.log"
  rm -f "$NOTARY_LOG"
  submitted=0
  logged "$NOTARY_LOG" xcrun notarytool submit "$ZIP" "${NOTARY_ARGS[@]}" --wait --timeout 30m || submitted=$?
  # The submission's last status and id: "Accepted <id>", "Invalid <id>", or
  # nothing when it never got that far.
  NOTARY_STATUS="" NOTARY_ID=""
  read -r NOTARY_STATUS NOTARY_ID <<<"$(notary_status "$NOTARY_LOG")" || true
  if [[ -z "$NOTARY_STATUS" && "$submitted" != 0 ]]; then
    fail "Notarization: notarytool submit failed (exit $submitted) before Apple gave a status." "$NOTARY_LOG"
  fi
  # No status but a clean exit: stapling below shows whether Apple accepted it.
  if [[ -n "$NOTARY_STATUS" && "$NOTARY_STATUS" != Accepted ]]; then
    # Apple's log names what it rejected. Reading it is best effort.
    why=""
    if [[ -n "$NOTARY_ID" ]] \
      && xcrun notarytool log "$NOTARY_ID" "${NOTARY_ARGS[@]}" "$OUT/notary-log.json" >/dev/null 2>&1; then
      why="$(jq -r '[.issues[]? | "\(.path // "app"): \(.message)"] | first // empty' "$OUT/notary-log.json" 2>/dev/null || true)"
    fi
    fail "Notarization: status $NOTARY_STATUS, submission ${NOTARY_ID:-unknown} (xcrun notarytool log ${NOTARY_ID:-<id>})${why:+: $why}"
  fi
  step "Stapling"
  STAPLE_LOG="$OUT/staple.log"
  rm -f "$STAPLE_LOG"
  logged "$STAPLE_LOG" xcrun stapler staple "$APP" \
    || fail "Stapling failed after notarization ${NOTARY_ID:-<id>} (status ${NOTARY_STATUS:-unknown})." "$STAPLE_LOG"
  : >"$STAPLE_LOG"
  logged "$STAPLE_LOG" xcrun stapler validate "$APP" || fail "The stapled ticket did not validate." "$STAPLE_LOG"
  rm -f "$ZIP"
  ditto -c -k --keepParent "$APP" "$ZIP"
fi

step "Gatekeeper"
GK="$(spctl -a -vv "$APP" 2>&1 || true)"
echo "$GK"
if [[ "$NOTARIZE" == 1 ]]; then
  printf '%s\n' "$GK" >"$OUT/gatekeeper.log"
  grep -qF "$APP: accepted" <<<"$GK" || fail "Gatekeeper did not accept the app." "$OUT/gatekeeper.log"
  grep -qF "source=Notarized Developer ID" <<<"$GK" \
    || fail "Gatekeeper does not see a notarized Developer ID app." "$OUT/gatekeeper.log"

  SHA256="$(shasum -a 256 "$ZIP" | awk '{print $1}')"
  SIZE="$(stat -f %z "$ZIP")"
  jq -n --arg version "$VERSION" --argjson build "$BUILD" --arg sha256 "$SHA256" \
    --argjson size "$SIZE" --arg minMacOS "$MIN_MACOS" \
    '{version: $version, build: $build, sha256: $sha256, size: $size, minMacOS: $minMacOS}' >"$META"
else
  echo "(Not notarized, so Gatekeeper is expected to refuse it. Nothing here is published.)"
fi

echo
echo "Built $APP"
if [[ -f "$ZIP" ]]; then
  echo "Zip for the Portal download: $ZIP"
  echo "Release metadata: $META"
fi
