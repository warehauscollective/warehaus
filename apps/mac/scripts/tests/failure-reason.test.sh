#!/usr/bin/env bash
# Checks the one-line reasons the Mac app scripts write to failure-reason.txt
# for the Portal: build-release.sh fails on sample swift test output and names
# the first failing test and its first error line, and the parsers in
# failure-reason.sh read xcodebuild, codesign, notarytool and curl output.
# Offline, no Xcode, no certificate: a fake `swift` replays a fixture.
#
#   apps/mac/scripts/tests/failure-reason.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")/../.." && pwd)"
FIXTURES="$HERE/scripts/tests/fixtures"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/failure-reason-test.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
fails=0

# shellcheck source=../failure-reason.sh
source "$HERE/scripts/failure-reason.sh"
export GITHUB_WORKSPACE=/Users/runner/work/warehaus/warehaus

expect() { # expect <name> <actual> <expected>
  if [[ "$2" == "$3" ]]; then
    echo "ok   $1"
  else
    echo "FAIL $1"; echo "     got:  $2"; echo "     want: $3"; fails=$((fails + 1))
  fi
}

XCTEST_REASON='Mac tests: SupervisorTests.testRestartsAfterCrash: apps/mac/Tests/SupervisorTests/SupervisorTests.swift:42: error: -[SupervisorTests.SupervisorTests testRestartsAfterCrash] : XCTAssertEqual failed: ("stopped") is not equal to ("running")'

expect "XCTest: the first failing test" "$(first_failing_test "$FIXTURES/swift-test-xctest-failed.log")" "SupervisorTests.testRestartsAfterCrash"
expect "XCTest: the reason" "$(swift_test_reason "$FIXTURES/swift-test-xctest-failed.log")" "$XCTEST_REASON"
expect "Swift Testing: the reason" "$(swift_test_reason "$FIXTURES/swift-test-swift-testing-failed.log")" \
  "Mac tests: restartsAfterCrash(): ✘ Test restartsAfterCrash() recorded an issue at SupervisorTests.swift:42:5: Expectation failed: (state → .stopped) == .running"
expect "A compile error has no test, only its error line" "$(swift_test_reason "$FIXTURES/swift-test-compile-failed.log")" \
  "Mac tests: apps/mac/Sources/Supervisor/Updater.swift:118:17: error: cannot find 'loadFresh' in scope"
: >"$TMP/empty.log"
expect "No output still gives a reason" "$(swift_test_reason "$TMP/empty.log")" "Mac tests: swift test failed with no error line. See the run log."

printf '%s\n' 'Warehaus Portal.app: errSecInternalComponent' >"$TMP/codesign.log"
expect "codesign: its message" "$(first_error_line "$TMP/codesign.log")" "Warehaus Portal.app: errSecInternalComponent"
printf '%s\n' 'Error: HTTP status code: 401. Unable to authenticate. Invalid issuer ID.' >"$TMP/notary-auth.log"
expect "notarytool: an auth error" "$(first_error_line "$TMP/notary-auth.log")" "Error: HTTP status code: 401. Unable to authenticate. Invalid issuer ID."
cat >"$TMP/notary.log" <<'LOG'
Conducting pre-submission checks for Warehaus-Portal.zip and initiating connection to the Apple notary service...
Submission ID received
  id: 2efe2717-52ef-43a5-96dc-0797e4ca1041
Successfully uploaded file
  id: 2efe2717-52ef-43a5-96dc-0797e4ca1041
  path: /tmp/Warehaus-Portal.zip
Waiting for processing to complete.
Current status: Invalid.....
Processing complete
  id: 2efe2717-52ef-43a5-96dc-0797e4ca1041
  status: Invalid
LOG
expect "notarytool: the status and submission id" "$(notary_status "$TMP/notary.log")" "Invalid 2efe2717-52ef-43a5-96dc-0797e4ca1041"
long="$(reason_line "$(printf 'x%.0s' {1..400})")"
expect "A long line is cut" "${#long}" "300"

# build-release.sh itself: a fake swift replays the sample output and fails.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/swift" <<FAKE
#!/usr/bin/env bash
cat "$FIXTURES/swift-test-xctest-failed.log"
exit 1
FAKE
chmod +x "$TMP/bin/swift"
out="$(PATH="$TMP/bin:$PATH" MAC_BUILD_DIR="$TMP/build" "$HERE/scripts/build-release.sh" --unsigned --stage build 2>&1)"; code=$?
expect "build-release.sh fails on the sample output" "$code" "1"
expect "build-release.sh writes the reason" "$(cat "$TMP/build/failure-reason.txt" 2>/dev/null)" "$XCTEST_REASON"
expect "build-release.sh keeps the test output" "$(cmp -s "$TMP/build/swift-test.log" "$FIXTURES/swift-test-xctest-failed.log" && echo same)" "same"
grep -qF "testRestartsAfterCrash]' failed" <<<"$out" && echo "ok   the output still streams to the run log" \
  || { echo "FAIL the output still streams to the run log"; fails=$((fails + 1)); }
expect "build-release.sh stops before xcodebuild" "$([[ -e "$TMP/build/xcodebuild.log" ]] && echo ran || echo stopped)" "stopped"

# publish-release.sh: a refused release names what the Portal said.
mkdir -p "$TMP/pub"
printf 'zip' >"$TMP/pub/Warehaus-Portal.zip"
jq -n --arg sha "$(shasum -a 256 "$TMP/pub/Warehaus-Portal.zip" | awk '{print $1}')" \
  '{version: "1.5", build: 500, sha256: $sha, size: 3, minMacOS: "14.0"}' >"$TMP/pub/release.json"
cat >"$TMP/bin/curl" <<'FAKE'
#!/usr/bin/env bash
cat >/dev/null 2>&1 || true
for arg in "$@"; do
  case "$arg" in
    */runner-app/upload-url) echo '{"uploadUrl":"https://example.test/upload"}'; exit 0 ;;
    https://example.test/upload) echo '{"storageId":"kg1"}'; exit 0 ;;
    */runner-app/release) echo '{"error":"Build 500 is lower than the latest release, 512."}'; echo 'curl: (22) The requested URL returned error: 409' >&2; exit 22 ;;
  esac
done
exit 1
FAKE
chmod +x "$TMP/bin/curl"
PATH="$TMP/bin:$PATH" MAC_BUILD_DIR="$TMP/pub" RUNNER_APP_PUBLISH_TOKEN=test-token \
  "$HERE/scripts/publish-release.sh" >"$TMP/pub.out" 2>&1; code=$?
expect "publish-release.sh fails on a refusal" "$code" "1"
expect "publish-release.sh writes what the Portal said" "$(cat "$TMP/pub/failure-reason.txt" 2>/dev/null)" \
  "Publish: The Portal refused the release: Portal: Build 500 is lower than the latest release, 512."
if grep -qF test-token "$TMP/pub.out" "$TMP/pub/publish.log" "$TMP/pub/failure-reason.txt"; then
  echo "FAIL the token never reaches a log"; fails=$((fails + 1))
else
  echo "ok   the token never reaches a log"
fi

if [[ $fails -gt 0 ]]; then echo "$fails failed"; exit 1; fi
echo "All passed"
