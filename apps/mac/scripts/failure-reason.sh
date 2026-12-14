# Sourced by build-release.sh and publish-release.sh. Turns a step's log into
# the one line the Portal shows on a failed deploy (build/failure-reason.txt,
# sent by scripts/deploy-report.mjs): the first failing test or error line.
#
#   reason_line <text> [max]         one line, paths made relative, cut to max (REASON_CUT) characters
#   first_error_line <log>           the first error line in a log, or nothing
#   first_failing_test <log>         the first failing test in swift test output, or nothing
#   swift_test_reason <log>          "Mac tests: <test>: <first error line>"
#   notary_status <log>              "status id" from notarytool submit --wait output, or nothing
#
# It never prints a token: it only reads the logs the scripts write, and the
# scripts never put a secret in one.

REASON_CUT=300

# One line: no carriage returns or newlines, spaces squeezed, the checkout's
# path dropped, cut to REASON_CUT characters.
reason_line() {
  local text="$1" root
  for root in "${GITHUB_WORKSPACE:-}" "${REASON_ROOT:-}"; do
    [[ -n "$root" ]] && text="${text//$root\//}"
  done
  printf '%s' "$text" | tr '\r\n\t' '   ' | tr -s ' ' | sed -e 's/^ //' -e 's/ $//' | cut -c1-"${2:-$REASON_CUT}"
}

# The first line that reads as an error: a compiler or XCTest "file:line: error:",
# a bare "error:", a Swift Testing "✘" issue, an "Error" or "failed" line, and
# failing those, the last line that says anything (codesign, stapler and curl
# put their message there).
first_error_line() {
  local log="$1" line=""
  [[ -s "$log" ]] || return 0
  line="$(grep -m1 -E ': error: ' "$log" || true)"
  [[ -n "$line" ]] || line="$(grep -m1 -E '^[[:space:]]*(error|fatal error): ' "$log" || true)"
  [[ -n "$line" ]] || line="$(grep -m1 -F '✘' "$log" | grep -v -E ' failed after ' || true)"
  [[ -n "$line" ]] || line="$(grep -m1 -F '✘' "$log" || true)"
  [[ -n "$line" ]] || line="$(grep -m1 -E '[Ee]rror|ERROR' "$log" || true)"
  [[ -n "$line" ]] || line="$(grep -m1 -iE 'failed|rejected|invalid' "$log" || true)"
  [[ -n "$line" ]] || line="$(grep -E '[^[:space:]]' "$log" | tail -n 1 || true)"
  reason_line "$line"
}

# The first failing test: XCTest on macOS ("Test Case '-[Module.Class test]' failed"),
# XCTest elsewhere ("Test Case 'Class.test' failed") or Swift Testing
# ("✘ Test name() failed" / "recorded an issue"). Class.test, or the test's name.
first_failing_test() {
  local log="$1" line name=""
  [[ -s "$log" ]] || return 0
  line="$(grep -m1 -E "Test Case '.*' failed" "$log" || true)"
  if [[ -n "$line" ]]; then
    name="$(sed -E "s/.*Test Case '(-\[)?([^]']+)\]?' failed.*/\2/" <<<"$line")"
  else
    line="$(grep -m1 -E '✘ Test .* (failed|recorded an issue)' "$log" || true)"
    if [[ -n "$line" ]]; then
      name="$(sed -E 's/.*✘ Test (.*) (failed after|recorded an issue).*/\1/' <<<"$line")"
    else
      # An XCTest error line names its test: "file:42: error: -[Module.Class test] : …".
      line="$(grep -m1 -E ': error: -\[[^]]+\]' "$log" || true)"
      [[ -n "$line" ]] && name="$(sed -E 's/.*: error: -\[([^]]+)\].*/\1/' <<<"$line")"
    fi
  fi
  # "Module.Class test" (XCTest on macOS) reads Class.test, and so does Module.Class.test.
  if [[ "$name" =~ ^[A-Za-z0-9_.]+\ [A-Za-z0-9_]+$ ]]; then
    name="${name%% *}.${name##* }"
  fi
  if [[ "$name" =~ ^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){2,}$ ]]; then
    name="$(awk -F. '{ print $(NF-1) "." $NF }' <<<"$name")"
  fi
  reason_line "$name" 120
}

# "Mac tests: <first failing test>: <first error line>", or as much of it as
# the log holds.
swift_test_reason() {
  local log="$1" test err
  test="$(first_failing_test "$log")"
  err="$(first_error_line "$log")"
  if [[ -n "$test" && -n "$err" ]]; then
    printf 'Mac tests: %s: %s' "$test" "$err"
  elif [[ -n "$err" ]]; then
    printf 'Mac tests: %s' "$err"
  elif [[ -n "$test" ]]; then
    printf 'Mac tests: %s failed' "$test"
  else
    printf 'Mac tests: swift test failed with no error line. See the run log.'
  fi
}

# "Invalid 2efe2717-…" from notarytool submit --wait: the last status and id it printed.
notary_status() {
  local log="$1" status id
  [[ -s "$log" ]] || return 0
  status="$(grep -E '^[[:space:]]*status: ' "$log" | tail -n 1 | sed -E 's/^[[:space:]]*status: //' | tr -d '\r' || true)"
  id="$(grep -E '^[[:space:]]*id: ' "$log" | tail -n 1 | sed -E 's/^[[:space:]]*id: //' | tr -d '\r' || true)"
  [[ -n "$status" ]] && printf '%s %s' "$status" "$id"
  return 0
}
