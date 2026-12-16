# Why Deploy to main fails to release the Mac app

Milestone: Deploy error fixes. Task 01, the investigation. Written 2026-12-13.

Sources, read-only: `gh run list` and `gh run view --log-failed` for
`portal-deploy.yml` and `runner-app-release.yml`, pull request check results,
and a local reproduction. No deploy or release workflow was started or rerun.

## Summary

The last Mac app publish was the standalone `runner-app-release` run
[47602837477](https://github.com/warehauscollective/warehaus/actions/runs/47602837477)
on 2026-12-06. Every Deploy to main with the Mac app ticked since then failed.

| Run | Date (UTC) | Workflow at | Built commit | Failed step | First error line |
| --- | --- | --- | --- | --- | --- |
| [49011770399](https://github.com/warehauscollective/warehaus/actions/runs/49011770399), [49012319122](https://github.com/warehauscollective/warehaus/actions/runs/49012319122), [49019951257](https://github.com/warehauscollective/warehaus/actions/runs/49019951257), [49020117283](https://github.com/warehauscollective/warehaus/actions/runs/49020117283) | 2026-12-12 | a78bcff | a78bcff | Check the inputs | `mac_version must look like 1.4 when the Mac app is a target` |
| [49027790335](https://github.com/warehauscollective/warehaus/actions/runs/49027790335) | 2026-12-12 | 1a9accc | a78bcff | Mac: Check the Mac app version from the Portal (web went live) | `mac_version must look like 1.4 when the Mac app is a target, not "".` |
| [49199295470](https://github.com/warehauscollective/warehaus/actions/runs/49199295470) | 2026-12-14 | 1738ebf | a78bcff | Mac: Build (tests and Release build) | `Set all of NOTARY_KEY_PATH (an existing .p8), NOTARY_KEY_ID and NOTARY_ISSUER_ID, or none.` |
| [49200705459](https://github.com/warehauscollective/warehaus/actions/runs/49200705459) | 2026-12-14 | 8727275 | a78bcff | Mac: Build (tests and Release build) | `PortalWindowController.swift:399:23: error: conflicting arguments to generic parameter 'T' ('Void' vs. 'WKNavigation?')`, reported as "The supervisor tests failed." |

Runner image for every Mac job: `macos-15`, Xcode 16.4 (build 16F6), Apple
Swift 6.1. The last two runs are Retry Mac release of the same Portal deploy
run (`DEPLOY_SKIP: convex,vercel`, `DEPLOY_SHA` a78bcff, `DEPLOY_MAC_VERSION`
1.0).

Causes 1 and 2 are already fixed on main. Cause 3 is the one that fails today.
Causes 4 to 9 are why it reached main, why it is hard to see, and why a fix
on main still would not release.

## Cause 1. The Portal sent no Mac app version, and the plan job refused the whole deploy (fixed)

Evidence: four runs on 2026-12-12 (table above) failed in "Check the inputs
against the allow-list" with `DEPLOY_MAC_VERSION:` empty, so the web deploy was
skipped too. Production Convex was one deploy behind the code that asks for a
version.

Fix: done in #264 (1a9accc, "Deploy survives a Portal one deploy behind"). The
version check moved into the Mac job, so run 49027790335 put web and Convex
live and failed only the Mac job. A later Retry Mac release sent `1.0`.

Covered by: already shipped. No task needed.

## Cause 2. The build stage saw the notary key path but not its id and issuer (fixed)

Evidence: run 49199295470, step "Build (tests and Release build)":
`Set all of NOTARY_KEY_PATH (an existing .p8), NOTARY_KEY_ID and NOTARY_ISSUER_ID, or none.`
"Write the App Store Connect API key" puts `NOTARY_KEY_PATH` in `GITHUB_ENV`
for every later step, but the workflow at 1738ebf set `NOTARY_KEY_ID` and
`NOTARY_ISSUER_ID` only on the notarize step. `build-release.sh` (line 108)
checks the three at every stage.

Fix: done in #267 (8727275, "Mac release notary key reaches every stage"),
which sets both on the whole Mac job. Run 49200705459 got past this check.

Covered by: already shipped. Cause 7 is the general problem behind it.

## Cause 3. `PortalWindowController.swift` does not compile on Xcode 16.4 (fixed on this branch, task 02)

Evidence: run 49200705459, step "Build (tests and Release build)":

```
apps/mac/Sources/PortalWindow/PortalWindowController.swift:399:23: error: conflicting arguments to generic parameter 'T' ('Void' vs. 'WKNavigation?')
error: fatalError
The supervisor tests failed.
```

The code, added in #263 (a78bcff, Mac App Updates) in `loadFresh(_:)`:

```swift
WKWebsiteDataStore.default().removeData(ofTypes: caches, modifiedSince: .distantPast) { [weak self] in
    MainActor.assumeIsolated {
        self?.webView?.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
    }
}
```

`MainActor.assumeIsolated` is generic over its return type `T`. The
single-expression closure returns `WKNavigation?` from `load(_:)`, while the
outer `removeData` completion expects `Void`. Swift 6.1 (Xcode 16.4) can't pick
`T` and fails. Newer Swift accepts it.

Local reproduction on this Mac (Xcode 27.2, Swift 6.4.2): `swift test` in
`apps/mac` passes (89 XCTest tests, 0 failures, across RunnerSupervisorTests,
RunnerMenuTests, PortalWindowTests and NotificationRoutingTests), and
`apps/mac/scripts/build-release.sh --unsigned` succeeds. So no test fails: the
test target can't be built on the CI toolchain. It is not timing and not the
`packages/native-bridge/swift` dependency. It is code on main that only a
newer compiler accepts.

The same error failed the pull request dry-run of #263 (runs
[48217135935](https://github.com/warehauscollective/warehaus/actions/runs/48217135935),
[48217864994](https://github.com/warehauscollective/warehaus/actions/runs/48217864994)),
#265 ([49031040456](https://github.com/warehauscollective/warehaus/actions/runs/49031040456))
and #266 ([49194425142](https://github.com/warehauscollective/warehaus/actions/runs/49194425142)).

Proposed fix: discard the result so the closure is `Void`, for example
`_ = self?.webView?.load(...)`, or name the type:
`MainActor.assumeIsolated { () -> Void in ... }`. Then build and test on
Xcode 16.4 (the `macos-15` image) before merging. Also pin the Xcode version
in the workflows (`sudo xcode-select -s /Applications/Xcode_16.4.app` or the
`maxim-lobanov/setup-xcode` action), so a runner-image change can't change the
compiler under a deploy, and note in `apps/mac/README` that local builds use a
newer Xcode than CI.

Covered by: task "Fix the failing Mac supervisor tests and the code behind them
so the build stage passes on macos-15". Pinning Xcode is not named in any task;
it fits that task.

Fixed (task 02): `loadFresh(_:)` now uses
`MainActor.assumeIsolated { () -> Void in _ = self?.webView?.load(...) }`. Every
other `assumeIsolated` call in `apps/mac/Sources` was checked: none returns a
value into a `Void` callback. Xcode is pinned to 16.4 with `DEVELOPER_DIR` on
the Mac jobs of `runner-app-release.yml` (dry-run and release) and
`portal-deploy.yml`, and `apps/mac/README.md` says local builds use a newer
Xcode than CI. Locally (Xcode 27.2) `swift test` passes (89 tests),
`build-release.sh --unsigned` builds and `bundle-runtime.test.sh` passes. No
Xcode 16.4 is installed on this Mac, so the proof on the CI compiler is the
pull request's "Build and check (unsigned, no notarize, no publish)" run on
`macos-15`. No test was skipped, disabled or weakened: no test failed, the
test target did not compile.

## Cause 4. A red Mac dry-run does not stop a merge

Evidence: #263, #265 and #266 each merged with "Build and check (unsigned, no
notarize, no publish)" failed (`gh pr view` status rollup), merged by
`github-actions` through `portal-merge.yml`. `main` has no branch protection
and no ruleset (`gh api .../branches/main/protection` answers "Branch not
protected"; rulesets is empty). The `portal-merge.yml` check job runs only the
Portal, portal-sync, preview, merge-report, runner and native-bridge
TypeScript checks. It runs no Swift build or test and does not read the pull
request's own check results.

Proposed fix: in `portal-merge.yml`, when the merged tree changes `apps/mac/**`,
`tools/runner/**` or `packages/native-bridge/swift/**`, run the Mac dry-run (on
`macos-15`, same Xcode as the deploy) before merging, or refuse to merge while
any required check on the pull request is red. A failure sends the milestone
back to Building (per the brief). The deploy keeps its own tests as the final
guard.

Covered by: task "Run the Mac supervisor tests in pull request checks and
Portal merge checks whenever apps/mac or the bundled runner changes".

## Cause 5. The pull request dry-run misses the native bridge Swift package

Evidence: `.github/workflows/runner-app-release.yml` runs on pull requests
that touch `apps/mac/**`, `tools/runner/**` or the workflow itself.
`apps/mac/Package.swift` depends on `../../packages/native-bridge/swift`, which
is not in the list. `native-bridge-swift.yml` tests that package alone, not
`apps/mac` built against it, so a change there that breaks the Mac app passes.

Proposed fix: add `packages/native-bridge/swift/**` to the dry-run paths, and
use the same list in the merge check of cause 4.

Covered by: task "Run the Mac supervisor tests in pull request checks and
Portal merge checks ...". The task title names apps/mac and the runner only;
the native bridge path must be added there.

## Cause 6. Retry Mac release can never pick up a fix

Evidence: runs 49199295470 and 49200705459 are retries of one Portal deploy
run. Both build `DEPLOY_SHA` a78bcff, the commit Peter first deployed, even
though main had moved to 1738ebf and 8727275. The Mac job checks out
`DEPLOY_SHA` ("Check out the commit, from main only"). So once a deployed
commit has broken Mac code, every retry of that deploy fails the same way.
After cause 3 is fixed and merged, Peter needs a new Deploy to main (it will
rebuild the Mac app from the new commit), not Retry Mac release.

Proposed fix: when the Mac step failed in the build stage, the Portal should
say so: "This commit's Mac app does not build. Merge a fix, then Deploy to main
again." Retry stays for failures outside the code (signing, notarization,
publish, a flaky runner). Optionally, a Retry Mac release could offer the
current main head when it is newer, if Peter agrees.

Covered by: no task. Closest is the reporting task. Needs a decision.

## Cause 7. The deploy workflow comes from main's head, the scripts from the deployed commit

Evidence: the Mac job checks out `ref: main` (so GitHub runs the workflow file
from main's head) and then `git checkout --detach "$DEPLOY_SHA"`, so
`apps/mac/scripts/build-release.sh`, `publish-release.sh` and
`scripts/deploy-report.mjs` come from the deployed commit. Run 49199295470 ran
the 1738ebf workflow against a78bcff scripts. That mismatch is how cause 2
appeared: the workflow and the script it calls disagreed about which
environment variables each stage gets. Any later change to one without the
other can break a retry of an older deploy the same way.

Proposed fix: keep the contract between `portal-deploy.yml` and
`build-release.sh` narrow and documented in both files, and have the workflow
check the script's interface version (for example a `--stage` list or a
`BUILD_RELEASE_API=1` line it greps) before it runs, failing with a clear
reason. Or run the build scripts from main's head while building the app
source of `DEPLOY_SHA`.

Covered by: no task.

## Cause 8. The Portal shows "The supervisor tests failed." with no error

Evidence: `build-release.sh` line 122 runs `swift test --quiet` and on any
failure writes the one line "The supervisor tests failed." to
`apps/mac/build/failure-reason.txt`. `scripts/deploy-report.mjs`
(`failureReason`) sends only the first line of that file. So the Portal shows
a test failure, while the real cause was a compile error in `PortalWindow`
(not the supervisor) and is only in the run log. The label is also wrong:
`swift test` builds and tests all four targets, not only the supervisor.

Proposed fix: in `build-release.sh`, capture `swift test` output, and write
the reason as the stage plus the first `error:` line or first failing
`XCTAssert`/`Test Case ... failed` line (for example "Mac tests: compile
error, PortalWindowController.swift:399: conflicting arguments to generic
parameter 'T'"). Rename the label to "The Mac app tests failed". Send the run
log link with every failure report (the workflow URL is already in
`WORKFLOW_URL`), and show the step, the line and the link on the Portal.

Covered by: task "Report the failed Mac step with the first failing test or
error line and the run log link".

## Cause 9. Installed Macs: update checks miss wake and depend on the runner

This does not stop a release, but it decides whether "every paired Mac
updates by itself" holds once one publishes.

Evidence:

- `RunnerAppModel.startUpdateChecks()` checks once, then every 15 minutes
  (`AppUpdateRule.checkInterval`) with a `Timer`. There is no
  `NSWorkspace.didWakeNotification` observer, so a Mac that slept through a
  publish waits up to 15 minutes after wake, and timers can be delayed further
  by App Nap and sleep.
- Checks start only when the app runs its own runner (the check goes through
  the runner's `app-release` command and its secret). A Mac whose runner files
  are missing or not started never checks (`RunnerReleaseSource.latest` throws
  "runner files missing").
- The update decision is `AppUpdateRule.needsUpdate`: the published build
  number must be higher than the installed `CFBundleVersion`. The build number
  is `git rev-list --count HEAD` at the built commit, in both
  `portal-deploy.yml` and `runner-app-release.yml`, so it rises with main.
  `publish-release.sh` refuses a lower build. That rule is sound.
- An app that can't write its own folder (for example `/Applications` owned
  by an admin) stops at "Can't update here. Move the app to Applications."
  (`notWritable`) and never retries until relaunch.
- The installed Macs run the 2026-12-06 build, which has the self-updater
  (since 2026-11-26). So a fixed release should reach them without a manual
  download. The swap and check-in path has not yet been seen working on a
  production release; the first publish after this milestone is its test.

Proposed fix: check on wake (`didWakeNotification`, after a short delay for
the network) and on runner start, keep the 15-minute timer, and record the
last successful check time so the Portal's runner chip can show "app out of
date" when a Mac has not updated within 15 minutes of an idle period. Retry a
`notWritable` check daily and tell the owner once by notification.

Covered by: task "Make paired Macs update within 15 minutes of publish when
idle, on wake after sleep, and never mid-run".

Fixed (task 05): `AppUpdater.startChecking` checks at start, every 15 minutes
and 10 seconds after each `NSWorkspace.didWakeNotification` (once more a
minute later if the Portal was out of reach). A check while an update waits
retries the install, so a Mac that goes idle installs within one tick. The
build-number rule was confirmed sound and is unchanged. `notWritable` already
retries at every check (the check only skips while downloading, ready or
installing). `deployParts` now also counts `packages/native-bridge/swift` as
a Mac app change. Installed Macs (2026-12-06 build) have the self-updater, so
no manual download is needed; the Portal "app out of date" chip is not built.

## Earlier failure, for the record

`runner-app-release` run
[46343815606](https://github.com/warehauscollective/warehaus/actions/runs/46343815606)
(2026-11-30) failed at "Publish to the Portal (production)" with
`curl: (22) The requested URL returned error: 500`. The release three minutes
later succeeded after "Runner app release fix-up: prune missing zips". Not a
current cause.

## Not covered by any task

- Cause 6, Retry Mac release rebuilds the old commit. Needs Peter's decision
  on what Retry should build.
- Cause 7, workflow and script version skew.
- Pinning Xcode in the Mac workflows (part of cause 3): done in task 02.
- `packages/native-bridge/swift/**` in the check paths (part of cause 5); fits
  the pull request checks task.

Related milestone: "Resolve deployment issue with Claude" is in Awaiting Go on
the same project and may overlap.

## What Peter needs to do after the fixes land

1. Merge the fix for cause 3 (Shipped in the Portal).
2. Press Deploy to main for the new main head. Do not use Retry Mac release on
   the old deploy run: it rebuilds a78bcff and fails again (cause 6).
