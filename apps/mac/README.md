# Mac app

The Warehaus app on a staff Mac (see "Mac app" in `GLOSSARY.md`). It is
**Warehaus Portal**: the Portal in its own window, plus a menu bar runner that
keeps the production runner going headless. Its bundle ID stays
`co.warehaus.runner.app` from when it was named Warehaus Runner, so installed
copies keep updating; an update moves a copy still named `Warehaus Runner.app`
to `Warehaus Portal.app` in the same folder. Full record:
`docs/adr/0006-multi-platform-portal.md`.

Nothing here is a Node workspace.

**Staff:** this page is for developers and maintainers. To set up a Mac as a
runner, see [`tools/runner/FIRST-RUN.md`](../../tools/runner/FIRST-RUN.md). No
staff step uses a terminal.

## Layout

```
apps/mac/
  Package.swift                 Swift package: the modules and their tests
  runtime.lock                  the Node and gh versions bundled in the app
  Sources/RunnerSupervisor/     the runner supervisor, checklist and update rules (Foundation only)
  Sources/PortalWindow/         the Portal window and the Mac adapter of the native bridge
  Sources/NotificationRouting/  the one notification center delegate, routing clicks by source
  Sources/RunnerMenu/           menu bar dropdown, checklist and pairing windows, Remove dialog,
                                login item, notifications, self-update
  Tests/RunnerSupervisorTests/  state mapping, checklist, update rules, against a fake runner
  Tests/PortalWindowTests/      origin policy, link routing, bridge scripts, alerts and badge
  Tests/RunnerMenuTests/        the self-update coordinator, against fake files and swaps
  Tests/NotificationRoutingTests/ click routing by source
  App/WarehausRunner.xcodeproj  the app target: a thin @main that links RunnerMenu
  scripts/build-release.sh      signed, notarized, stapled release build (a Mac or CI)
  scripts/bundle-runtime.sh     fills Contents/Resources/runner: Node, gh, tools/runner
  scripts/ci-keychain.sh        CI only: the certificate in a temporary keychain
  scripts/publish-release.sh    CI only: publishes the zip to the Portal (production)
```

## Modules

Two deep modules that never talk to each other, with the menu bar and
notifications on top of both (ADR-0006, decision 8):

- **RunnerSupervisor** starts the Node runner (`tools/runner`) as a child
  process with `start --supervised --mode headless --parallel 4` (plus `--production` in
  release builds) and reads its state lines: one `@@warehaus {json}` line per
  change on stdout. It maps them to the menu states, Ready, Working,
  Paused, Needs attention and Waiting (Claude's usage limit, which ends on its
  own and never notifies) (`MenuState.from`). Pause and Resume are `pause`
  and `resume` on the runner's stdin; the runner then sends `paused` on every
  heartbeat, so the Portal chip reads Paused. A run in progress always
  finishes first. Remove runs `remove`, which revokes the runner in the
  Portal (`POST /agent/unpair`, with its own secret), removes the old launchd
  agent and deletes the Keychain secret. It restarts a runner that stops, and
  says Needs attention when it stops three times in five minutes.
- **RunnerMenu** draws the approved design (Figma, Mac runner app, node
  `1115-38617`): the dropdown, the Remove confirm dialog, Start at login
  (`SMAppService.mainApp`, on from the first launch in release builds) and
  notifications only when a person must act (`AttentionReason.needsPerson`).
- **PortalWindow** shows the hosted Portal in one WKWebView under a
  transparent 40px title bar strip that drags the window (Figma, Projects /
  Mac app, 1440 and 1024 frames; minimum 1024 x 768). It is the Mac adapter
  of the native bridge (`packages/native-bridge/swift`): it adds the
  `warehaus` script message handler, sends `shell.hello` with
  `openExternal` after every page load, opens `openExternal` links (https
  only) in the default browser, accepts and ignores `attention`, and logs
  and drops anything the decoder refuses. A `warehaus://` link opened
  anywhere on the Mac (Info.plist `CFBundleURLTypes`) opens the window and
  goes to the page raw with `navigate`. Portal-origin navigations stay in the
  window; every other link goes to the default browser (`LinkRouter`). It
  never imports RunnerSupervisor. The menu's Open Portal opens this window.

  `attention` from the page sets the Dock badge to the count (none at 0) and
  posts one notification per alert id not seen before (Figma, Projects /
  Mac app / Needs you and Ready to Ship notifications). Seen ids live in
  UserDefaults (the newest 200), so a reload or relaunch never notifies
  twice, and the first `attention` after launch only seeds them. Permission
  is asked the first time an alert would notify, never at launch. The hello
  claims `badge` and `openExternal` always and `notify` only while the Mac
  allows it, and is sent again when that changes. Clicking a notification
  opens the window and hands the alert's raw link to the page.

  Dock and window: the app always has a Dock icon (no `LSUIElement`). Every
  launch, by hand or at login, opens the window; a Dock click always brings
  it to the front, building it again if needed. Closing it (red button or
  Cmd-W) only hides it: the app, the runner and the Dock icon stay, and only
  Quit stops the app.

  Matching the web: every load and reload clears the WKWebView disk and
  memory caches (never cookies or local storage) and loads past the cache.
  When production runs a newer web build than the page, the page sends
  `webUpdateReady` with whether someone is typing or has a modal open. The
  window reloads the page it is on at the next focus, or after 2 minutes
  with no input (`WebReload`), never while typing or with a modal open, and
  at most once per deployed commit.
  Runner actions: the Runner status modal sends `updateNow` (check now, and
  with an update waiting send the runner's hold again at once, so it installs
  at the next safe moment) or `restartRunner` (supervisor stop and start).
  The window takes them only from the Portal's main frame on a staff page
  (one that sent `attention` since it loaded, `RunnerActionGate`), hands them
  to `RunnerAppModel` through `RunnerActionHandling`, and always answers with
  `runnerActionResult`. The hello claims `runnerControl` only while a runner
  model is attached.
- **NotificationRouting** is the one `UNUserNotificationCenter` delegate.
  The window tags its notifications `source: portal`, the runner menu tags
  its act-only ones `source: runner`, and the app delegate registers a click
  handler for each. Neither module imports the other for this.

The seams, each a small protocol with a live and a fake side:

| Seam | Live | Where |
| --- | --- | --- |
| `RunnerLocating` | Release: the bundled runner in `Contents/Resources/runner`. Debug: this checkout and Homebrew Node | RunnerSupervisor |
| `PairingReading`, `PauseStoring` | The saved runner file; the remembered pause | RunnerSupervisor |
| `SetupSystem` | `gh`, the Claude Code installer, `setup --supervised`, the old launchd agent | RunnerMenu |
| `ReleaseSource`, `UpdateWorkspace`, `AppSwapping` | `app-release`; the Updates folder; swapping the app bundle | RunnerMenu |
| `LoginItem`, `AttentionNotifying`, `URLOpening` | `SMAppService.mainApp`; notifications; the browser | RunnerMenu |

## First launch

Until the app runs its own runner, it shows the checklist (GitHub, Claude
Code, Pair with the Portal), then the pairing window, which shows the code
from `setup --supervised --production` and opens `/?runnerPair=<code>`. An
existing pairing is adopted ("Already paired as …"). An old
`co.warehaus.runner.prod` launchd agent is offered as Replace it, and the app
starts no runner until it is replaced.

## Self-update

Between runs, never during one (Portal decision 0005, ADR-0005 amendment of
2026-11-26). The rules are in `AppUpdate.swift` (RunnerSupervisor), the file
and process work in `AppUpdater.swift` (RunnerMenu).

Silent and automatic on every staff Mac: no prompt, no terminal, no
re-pairing, and no Check for update item.

- Checks on launch, every 15 minutes (`AppUpdateRule.checkInterval`) and 10
  seconds after each wake from sleep (`NSWorkspace.didWakeNotification`,
  `AppUpdateRule.wakeDelay`), once the app runs its own runner, through
  `app-release` (`POST /agent/app-release` with the runner secret, decision
  0005): one small Portal read per check. A wake check that can't reach the
  Portal (Wi-Fi still joining) tries once more a minute later. The schedule
  is `AppUpdater.startChecking`; the tests drive it with fake ticks and wakes.
  Newer means a higher build number (`git rev-list --count HEAD` on main, so
  every publish is higher); the version string is never compared.
- Timing: an idle Mac picks up a new release within 15 minutes of publish. A
  Mac that slept through the publish updates within a minute of waking. A Mac
  in the middle of a run downloads the update, holds, and installs when the
  run ends: the runner's hold triggers the install at once, and each later
  check (tick or wake) tries the install again, so it never waits past one
  tick once idle.
- Downloads to `~/Library/Application Support/co.warehaus.runner.app/Updates`
  and checks size and SHA-256, then `codesign --verify`, team `7XQWUC33C7`,
  bundle id `co.warehaus.runner.app`, the build named by the release, and
  `spctl`. A download that fails any check is thrown away and never
  installed; the current version keeps running and the next check tries
  again. The menu says "Update failed, will retry", and after three failures
  in a row Needs attention.
- With an update downloaded, the supervisor holds the runner
  (`RunnerSupervisor.holdForUpdate`): the same `pause` as Pause after these
  runs, but never saved and never shown as Paused in the menu. Runs in
  progress finish; nothing new is claimed. A run is never cut short.
- Installs once the runner has confirmed the hold (its `paused` line), or is
  paused or stopped (`InstallGate`): saves the Portal window (open or not,
  its frame and page, `WindowRestore` in UserDefaults), stops the runner,
  swaps the bundle (rollback copy in `Updates/rollback`), and opens the new
  app with `-UpdateCheckIn <file>`. The old app rolls back if there is no
  check-in within 45 seconds, and the runner takes work again.
- The new app puts the window back where it was and starts the runner with
  the saved Pause choice, so the queue goes on, and a paused Mac comes back
  Paused. Pausing stops runs, not updates.
- The swap keeps the bundle id and the team signing, and the runner secret
  stays in the Keychain under the `warehaus-runner` service, which the runner
  reads through `security`. So an update never asks to pair again.
  `RunnerRegistrationTests` fails if any of the three changes.
- The menu shows "Version 1.4, up to date", or "Version 1.4, updating to 1.5"
  while an update downloads, waits for a run or installs.
- An app it cannot replace in place says "Can't update here. Move the app to
  Applications."

### Macs on an older app

Macs on the 2026-12-06 build (or any build since 2026-11-26) already have the
self-updater, so the first release after the Deploy error fixes milestone
reaches them by itself, with no manual download. Until they take that release
they check every 15 minutes and not on wake; after it, they check on wake too.
If one has not updated an hour after publish, use the manual download below
once.

A Mac on a version from before 15-minute silent updates takes one manual
download: Download the Mac app from the runner health chip in the Portal,
quit the old app and replace it in Applications. The new app finds the
runner registration in the Keychain and the saved runner file, so it does
not pair again. Every later release arrives on its own.

## Production only

- Release builds run against production `unique-turtle-383` only and read
  `~/.config/warehaus/runner.prod.env`. A pairing to any other deployment is
  Needs attention, never used.
- The release window loads only the production Portal,
  `https://warehaus-portal.vercel.app` (the Vercel project's only production
  domain). Debug windows load only `http://localhost:<port>` (default 3100,
  or `-PortalURL http://localhost:3190/projects`), and block production
  Convex: a WebKit content rule blocks every request naming
  `unique-turtle-383`, and a script replaces the page with a refusal if it
  tries (`ConvexGuard`).
- Debug builds run against shared dev and read `runner.env`. They refuse
  production. **A plain debug run starts a real dev runner if this Mac is
  paired to dev**, and it runs Claude headless. Use a fixture to look at the
  menu instead.

## Build and test

```bash
cd apps/mac && swift test
```

CI builds with Xcode 16.4 (Swift 6.1) on `macos-15`, pinned with
`DEVELOPER_DIR` in `runner-app-release.yml` and `portal-deploy.yml`. A newer
local Xcode accepts code that Swift 6.1 rejects (for example a
`MainActor.assumeIsolated` closure whose last expression returns a value inside
a `Void` callback), so a green local `swift test` does not prove the deploy
builds: check the pull request's "Build and check" run.

Or in Xcode: open `apps/mac/App/WarehausRunner.xcodeproj` and run the
**Warehaus Portal** scheme. The tests run from the package (`xcodebuild
-scheme WarehausMac-Package test -destination platform=macOS` in `apps/mac`).

Debug launch arguments, ticked under Product › Scheme › Edit Scheme › Run ›
Arguments. None of them touch this Mac's real gh, Claude Code, pairing or
launchd agent:

- `-RunnerFixture ready|working|working-several|paused|attention|waiting|waiting-working`:
  the menu states with fixture data and no runner. `working-several` shows
  three runs at once. `waiting` is the usage-limit wait; `waiting-working` is
  the wait while two runs finish.
- `-MenuSnapshot <folder>`: writes every menu state, Dark and Light, as PNGs
  for the design check, then quits. No runner starts.
- `-SetupFixture fresh|signed-out|github-code|installing|claude-signin|pairing|expired|takeover|done`:
  the checklist and pairing windows; clicks move the fixture along.
- `-SetupSnapshot <folder>`: writes every checklist and pairing state, Dark
  and Light, as PNGs for the design check, then quits.
- `-UpdateRelease <release.json>`: reads the release from a file instead of
  the Portal (a `file://` zip is fine), to try self-update end to end. Debug
  builds only, and never against production.

To check the Portal window against a local fixtures preview (no Convex):

```bash
PORTAL_PORT=3190 NEXT_PUBLIC_SITE_URL=http://localhost:3190 NEXT_PUBLIC_PORTAL_FIXTURES=1 npm run dev -w @warehaus/portal
```

Then run the debug app with `-RunnerFixture ready
-PortalURL http://localhost:3190/projects` (the window opens at launch;
`-OpenPortalWindow NO` keeps it closed). Debug-only arguments
`-PortalWindowSize 1024x768`, `-PortalAppearance dark|light` and
`-PortalWindowSnapshot <folder>` size the window, force the appearance and
write a PNG plus what the page made of the shell (`data-shell`, the hello,
the inset) and the native state (badge, permission, delivered
notifications) without screen recording permission.
`-AttentionFixture needs-you|ready-to-ship|both|clear` has the page post
fixture `attention` messages through the real bridge handler (an empty seed,
then the fixture), until the Convex attention feed exists.

A signed and notarized build:

```bash
apps/mac/scripts/build-release.sh
```

It runs `bundle-runtime.sh` first, which downloads the Node and `gh` pinned in
`runtime.lock`, checks their SHA-256, and copies them with `tools/runner`,
`packages/runner-protocol`, `scripts/preview-pr.mjs` and
`scripts/preflight-portal-dev.mjs` into `Contents/Resources/runner` (Node is
signed with `App/Node.entitlements`: allow-jit, allow-unsigned-executable-memory
and disable-library-validation, so installs and preview servers can load native
addons such as Next's SWC binary). It then runs
`scripts/check-runner-imports.mjs`, which stops the build if any bundled file
imports one the bundle does not have: such a runner exits on launch and the
app restarts it over and over. `BUILD_NUMBER` sets the build number.

It signs with "Developer ID Application: Warehaus LLC (7XQWUC33C7)" using
`--options runtime --timestamp`, notarizes with `xcrun notarytool submit
--keychain-profile warehaus-notary --wait`, staples, and checks
`spctl -a -vv`, failing unless it reports `accepted` and
`source=Notarized Developer ID`. The certificate and the notary profile live in
the Mac's keychain, never in the repo. `--skip-notarize` checks the Developer
ID signature without notarizing. `--unsigned` needs no certificate: it signs ad
hoc with the hardened runtime. Neither leaves a zip.

After notarization it writes `build/Warehaus-Portal.zip` and
`build/release.json` (version, build, sha256, size, minMacOS).

## Release on CI

`.github/workflows/runner-app-release.yml` runs the same script on `macos-15`.

- **Release** (`workflow_dispatch`, from `main` only; any other ref fails).
  Run it by hand after a production deploy that changes `apps/mac` or
  `tools/runner`. It imports the certificate into a temporary keychain,
  notarizes with the App Store Connect API key, staples, checks Gatekeeper and
  publishes with `scripts/publish-release.sh` to production Convex
  (`/runner-app/upload-url`, then `/runner-app/release`). The build number is
  the commit count on `main`, so each release is higher than the last. Running
  it twice on the same commit is refused (409), which is expected.
- **Dry run** (pull requests that change `apps/mac/**` or `tools/runner/**`).
  Runs `build-release.sh --unsigned`: tests, builds and signs ad hoc. It reads
  no secrets, so the certificate never reaches pull request code, and it runs
  on forks too. No Developer ID, no notarization, no publish.

Nothing runs on push, tag or schedule. Deploys are manual, and so is this.

### Repository secrets

Added by Peter in GitHub › Settings › Secrets and variables › Actions. Never
commit them, paste them in chat or print them in a log.

| Secret | What it is | How to make it |
| --- | --- | --- |
| `MAC_DEVELOPER_ID_P12_BASE64` | "Developer ID Application: Warehaus LLC (7XQWUC33C7)" with its private key, as a .p12, base64 | Keychain Access › export the identity as .p12, then `base64 -i DeveloperID.p12 \| pbcopy` |
| `MAC_DEVELOPER_ID_P12_PASSWORD` | The password set on that .p12 export | The password chosen at export |
| `ASC_API_KEY_P8_BASE64` | The App Store Connect API key "Warehaus notarization" (.p8), base64 | `base64 -i AuthKey_<KEY_ID>.p8 \| pbcopy` |
| `ASC_API_KEY_ID` | That key's Key ID | App Store Connect › Users and Access › Integrations › Team Keys |
| `ASC_API_ISSUER_ID` | The team's Issuer ID (a UUID) | Same page, above the key list |
| `RUNNER_APP_PUBLISH_TOKEN` | The publish token. The same value must be set as `RUNNER_APP_PUBLISH_TOKEN` in the production Convex env. 32 characters or more | `openssl rand -hex 32 \| pbcopy`, then set it in both places |

Only the release job reads these secrets. It runs by hand, from `main` only.

## Rules

- Developer ID signed and notarized, downloaded only from the Portal. Never the
  App Store: its sandbox would block the runner.
- Apple silicon, macOS 14 or later.
- The window session and the runner's Keychain registration stay separate. The
  app never reads the runner secret; the runner does.
- Swift never parses `warehaus://` links. It hands them to the page with
  `navigate`.

## Cursor key

Cursor builds need the staff member's own Cursor API key on their Mac. It is
optional: Not set is a normal state and never stops the checklist being
complete, and Claude Code builds never need it.

- The checklist has a Cursor key row under the three steps (Not set, Set with
  Replace and Remove, the entry field, the rejected-key error). After set-up,
  Cursor key… in the menu opens the checklist at that row.
- The app checks a pasted key with Cursor (`GET https://api.cursor.com/v0/me`)
  and saves only a key Cursor accepts. It writes it with the Security framework
  (`CursorKeyStore.swift`), never as a command argument, as its own entry under
  the runner's service: `warehaus-runner`, account `cursor-api-key`. The entry's
  access list trusts the app and `/usr/bin/security`.
- The runner reads the entry fresh at the start of each Cursor build, so Replace
  and Remove need no restart. The app never reads the key back, never shows it,
  never logs it and never puts it in the runner's environment or arguments.
- Remove runner deletes the key too.
- With no key, or a key Cursor rejects, only that Cursor build blocks (cause
  Failed). The note names the runner and says to enter or replace the key here,
  and its Ask waits on the staff member who paired that runner, or on Peter.
  Once the key is fixed, staff press Rerun.
