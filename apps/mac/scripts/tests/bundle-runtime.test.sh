#!/usr/bin/env bash
# Checks that bundle-runtime.sh refuses a runtime file whose SHA-256 does not
# match runtime.lock, and refuses URLs that are not the official ones. Offline:
# the "downloads" are placed in a temporary cache first.
#
#   apps/mac/scripts/tests/bundle-runtime.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$HERE/scripts/bundle-runtime.sh"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/bundle-runtime-test.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
fails=0

check() { # check <name> <expected exit: 0|nonzero> <grep pattern> -- command...
  local name="$1" want="$2" pattern="$3"; shift 4
  local out code
  out="$("$@" 2>&1)"; code=$?
  if { [[ "$want" == 0 && $code -eq 0 ]] || [[ "$want" != 0 && $code -ne 0 ]]; } && grep -q -- "$pattern" <<<"$out"; then
    echo "ok   $name"
  else
    echo "FAIL $name (exit $code)"; echo "$out" | sed 's/^/     /'; fails=$((fails + 1))
  fi
}

mkdir -p "$TMP/cache" "$TMP/Fake.app/Contents"
printf 'not node' > "$TMP/cache/node.tar.gz"
printf 'not gh' > "$TMP/cache/gh.zip"
good_node="$(shasum -a 256 "$TMP/cache/node.tar.gz" | awk '{print $1}')"

lock() { # lock <file> <node url> <node sha>
  cat > "$1" <<LOCK
NODE_VERSION=0.0.0
NODE_FILE=node.tar.gz
NODE_URL=$2
NODE_SHA256=$3
GH_VERSION=0.0.0
GH_FILE=gh.zip
GH_URL=https://github.com/cli/cli/releases/download/v0/gh.zip
GH_SHA256=0000000000000000000000000000000000000000000000000000000000000000
LOCK
}

lock "$TMP/bad-node.lock" https://nodejs.org/dist/v0/node.tar.gz 1111111111111111111111111111111111111111111111111111111111111111
check "a wrong Node checksum stops the build" 1 "Checksum mismatch for node.tar.gz" -- \
  env RUNTIME_LOCK="$TMP/bad-node.lock" RUNTIME_CACHE="$TMP/cache" "$SCRIPT" "$TMP/Fake.app"
[[ -f "$TMP/cache/node.tar.gz" ]] && { echo "FAIL the mismatched file stays in the cache"; fails=$((fails + 1)); } \
  || echo "ok   the mismatched file is removed from the cache"

printf 'not node' > "$TMP/cache/node.tar.gz"
lock "$TMP/bad-gh.lock" https://nodejs.org/dist/v0/node.tar.gz "$good_node"
check "a matching Node passes and a wrong gh checksum still stops it" 1 "Checksum mismatch for gh.zip" -- \
  env RUNTIME_LOCK="$TMP/bad-gh.lock" RUNTIME_CACHE="$TMP/cache" "$SCRIPT" "$TMP/Fake.app"

lock "$TMP/evil.lock" https://example.com/node.tar.gz "$good_node"
check "a download from an unofficial URL is refused" 1 "not an official URL" -- \
  env RUNTIME_LOCK="$TMP/evil.lock" RUNTIME_CACHE="$TMP/empty-cache" "$SCRIPT" "$TMP/Fake.app"

printf 'NODE_VERSION=1\n' > "$TMP/short.lock"
check "a lock file without every pin is refused" 1 "missing NODE_FILE" -- \
  env RUNTIME_LOCK="$TMP/short.lock" "$SCRIPT" "$TMP/Fake.app"

check "the real lock pins sha-256 values" 0 "" -- \
  bash -c "source '$HERE/runtime.lock' && [[ \$NODE_SHA256 =~ ^[0-9a-f]{64}\$ && \$GH_SHA256 =~ ^[0-9a-f]{64}\$ ]]"

# A whole bundle from stand-in archives: npm comes with the pinned Node, and
# the runner can run it as bin/node lib/node_modules/npm/bin/npm-cli.js.
REAL_NODE="$(command -v node)"
fake_node() { # fake_node <dir> <with npm: yes|no>
  mkdir -p "$1/node-v0/bin"
  printf '#!/bin/sh\nexec "%s" "$@"\n' "$REAL_NODE" > "$1/node-v0/bin/node"; chmod 0755 "$1/node-v0/bin/node"
  echo "node licence" > "$1/node-v0/LICENSE"
  if [[ "$2" == yes ]]; then
    mkdir -p "$1/node-v0/lib/node_modules/npm/bin"
    printf "console.log('9.9.9');\n" > "$1/node-v0/lib/node_modules/npm/bin/npm-cli.js"
    printf "console.log('npx');\n" > "$1/node-v0/lib/node_modules/npm/bin/npx-cli.js"
    printf '{"name":"npm","version":"9.9.9"}\n' > "$1/node-v0/lib/node_modules/npm/package.json"
    echo "npm licence" > "$1/node-v0/lib/node_modules/npm/LICENSE"
    # As in the real npm: undici's CommonJS carries a JSDoc type import and an
    # extensionless require, neither of which names a file on disk.
    local ws="$1/node-v0/lib/node_modules/npm/node_modules/undici/lib/web/websocket"
    mkdir -p "$ws"
    cat > "$ws/util.js" <<'JS'
'use strict'
const { states } = require('./constants')
/**
 * @param {import('./websocket').WebSocket} ws
 */
function isEstablished (ws) { return ws.readyState === states.OPEN }
module.exports = { isEstablished }
JS
  fi
  tar -czf "$1/node.tar.gz" -C "$1" node-v0
}
mkdir -p "$TMP/whole/cache" "$TMP/whole/gh/gh_0/bin" "$TMP/Whole.app/Contents" "$TMP/NoNpm.app/Contents"
printf '#!/bin/sh\necho gh 0\n' > "$TMP/whole/gh/gh_0/bin/gh"; chmod 0755 "$TMP/whole/gh/gh_0/bin/gh"
echo "gh licence" > "$TMP/whole/gh/gh_0/LICENSE"
ditto -c -k "$TMP/whole/gh" "$TMP/whole/cache/gh.zip"
whole_lock() { # whole_lock <file> <node archive dir>
  cat > "$1" <<LOCK
NODE_VERSION=0.0.0
NODE_FILE=node.tar.gz
NODE_URL=https://nodejs.org/dist/v0/node.tar.gz
NODE_SHA256=$(shasum -a 256 "$2/node.tar.gz" | awk '{print $1}')
GH_VERSION=0.0.0
GH_FILE=gh.zip
GH_URL=https://github.com/cli/cli/releases/download/v0/gh.zip
GH_SHA256=$(shasum -a 256 "$TMP/whole/cache/gh.zip" | awk '{print $1}')
LOCK
}
fake_node "$TMP/whole/node" yes
cp "$TMP/whole/node/node.tar.gz" "$TMP/whole/cache/node.tar.gz"
whole_lock "$TMP/whole.lock" "$TMP/whole/node"
check "a bundle carries npm with the pinned Node" 0 "npm 9.9.9" -- \
  env RUNTIME_LOCK="$TMP/whole.lock" RUNTIME_CACHE="$TMP/whole/cache" "$SCRIPT" "$TMP/Whole.app"
RUNNER="$TMP/Whole.app/Contents/Resources/runner"
check "the runner runs the bundled npm-cli.js with the bundled node" 0 "9.9.9" -- \
  "$RUNNER/bin/node" "$RUNNER/lib/node_modules/npm/bin/npm-cli.js" --version
check "bin/npm and bin/npx link into the bundled npm" 0 "npx-cli.js" -- \
  bash -c "readlink '$RUNNER/bin/npm' | grep -q 'npm-cli.js' && readlink '$RUNNER/bin/npx'"
check "the npm version is recorded" 0 "npm 9.9.9" -- cat "$RUNNER/VERSIONS"
check "the bundled npm's undici util.js is in the bundle" 0 "" -- \
  test -f "$RUNNER/lib/node_modules/npm/node_modules/undici/lib/web/websocket/util.js"
check "the import check passes on a bundle with the realistic npm" 0 "Every runner import resolves" -- \
  node "$HERE/scripts/check-runner-imports.mjs" "$RUNNER"
printf "import { gone } from './not-bundled.mjs';\n" > "$RUNNER/tools/runner/src/broken.mjs"
check "a runner import of a missing file still fails beside the realistic npm" 1 "tools/runner/src/broken.mjs imports ./not-bundled.mjs" -- \
  node "$HERE/scripts/check-runner-imports.mjs" "$RUNNER"
check "only the runner's import is reported, not npm's" 1 "" -- \
  bash -c "node '$HERE/scripts/check-runner-imports.mjs' '$RUNNER' 2>&1 | grep -q 'undici'"
rm "$RUNNER/tools/runner/src/broken.mjs"

mkdir -p "$TMP/nonpm/cache"
fake_node "$TMP/nonpm/node" no
cp "$TMP/nonpm/node/node.tar.gz" "$TMP/nonpm/cache/node.tar.gz"
cp "$TMP/whole/cache/gh.zip" "$TMP/nonpm/cache/gh.zip"
whole_lock "$TMP/nonpm.lock" "$TMP/nonpm/node"
check "a Node archive without npm stops the build" 1 "The Node archive has no npm" -- \
  env RUNTIME_LOCK="$TMP/nonpm.lock" RUNTIME_CACHE="$TMP/nonpm/cache" "$SCRIPT" "$TMP/NoNpm.app"

# The import check: a bundle missing a file the runner imports stops the build.
CHECK="$HERE/scripts/check-runner-imports.mjs"
mkdir -p "$TMP/bundle/tools/runner/src" "$TMP/bundle/scripts"
printf "import { a } from '../../../scripts/preview-pr.mjs';\n" > "$TMP/bundle/tools/runner/src/preview.mjs"
check "a bundle missing an imported file is refused" 1 "preview.mjs imports ../../../scripts/preview-pr.mjs" -- \
  node "$CHECK" "$TMP/bundle"
printf "export const a = 1;\n" > "$TMP/bundle/scripts/preview-pr.mjs"
check "a bundle with every imported file passes" 0 "Every runner import resolves" -- \
  node "$CHECK" "$TMP/bundle"
printf "const m = await import('../../../../outside.mjs');\n" > "$TMP/bundle/tools/runner/src/far.mjs"
: > "$TMP/outside.mjs"
check "an import from outside the bundle is refused" 1 "far.mjs imports ../../../../outside.mjs" -- \
  node "$CHECK" "$TMP/bundle"

rm "$TMP/bundle/tools/runner/src/far.mjs"
# npm, as it ships with Node, carries JSDoc type imports that are not runner
# imports. The runtime's lib/ is skipped; the same line in the runner is not.
mkdir -p "$TMP/bundle/lib/node_modules/npm/node_modules/undici/lib/web/websocket"
printf "/** @param {import('./websocket').WebSocket} ws */\n" \
  > "$TMP/bundle/lib/node_modules/npm/node_modules/undici/lib/web/websocket/util.js"
check "npm in the runtime's lib/ is not read as runner imports" 0 "Every runner import resolves" -- \
  node "$CHECK" "$TMP/bundle"
mkdir -p "$TMP/bundle/tools/runner/node_modules/dep"
printf "/** @param {import('./websocket').WebSocket} ws */\n" > "$TMP/bundle/tools/runner/node_modules/dep/util.js"
check "the runner's own node_modules are still checked" 1 "util.js imports ./websocket" -- \
  node "$CHECK" "$TMP/bundle"

[[ $fails -eq 0 ]] && echo "All bundle-runtime checks passed" || { echo "$fails failed"; exit 1; }
