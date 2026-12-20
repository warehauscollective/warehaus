import Combine
import Foundation
import NativeBridge
import XCTest
@testable import RunnerMenu
@testable import RunnerSupervisor

private final class FakeSource: ReleaseSource, @unchecked Sendable {
    var release: AppRelease?
    var unreachable = false
    var asked = 0
    init(release: AppRelease?) { self.release = release }
    func latest() async throws -> AppRelease? {
        asked += 1
        if unreachable { throw RunnerReleaseSource.Failed(errorDescription: "offline") }
        return release
    }
}

@MainActor
private final class FakeWorkspace: UpdateWorkspace {
    var facts: DownloadFacts
    var measured: (Int, String)
    var discarded = 0
    var unzipped = 0

    init(facts: DownloadFacts, measured: (Int, String)) {
        self.facts = facts
        self.measured = measured
    }

    func download(_ release: AppRelease) async throws -> URL { URL(fileURLWithPath: "/tmp/fake/Warehaus-Portal.zip") }
    func measure(_ zip: URL) throws -> (size: Int, sha256: String) { measured }
    func unzip(_ zip: URL) async throws -> URL {
        unzipped += 1
        return URL(fileURLWithPath: "/tmp/fake/Warehaus Portal.app")
    }
    func inspect(_ app: URL) async -> DownloadFacts { facts }
    func discard() { discarded += 1 }
}

@MainActor
private final class FakeSwapper: AppSwapping {
    var writable = true
    var swapped = 0
    var launched = 0
    var checksIn = true
    var newAppRuns = true
    var rolledBack = 0
    var finished = 0
    let checkInFlag = URL(fileURLWithPath: "/tmp/fake/checked-in")

    func canReplace() -> Bool { writable }
    func swap(in newApp: URL) throws { swapped += 1 }
    func launchReplacement(checkIn: URL) async throws -> pid_t {
        launched += 1
        return 4242
    }
    func isRunning(_ pid: pid_t) -> Bool { newAppRuns }
    func checkedIn(_ flag: URL) -> Bool { checksIn }
    func rollBack(stopping pid: pid_t) throws { rolledBack += 1 }
    func finish() { finished += 1 }
}

@MainActor
final class AppUpdaterTests: XCTestCase {
    let sha = String(repeating: "d", count: 64)
    lazy var release = AppRelease(version: "0.1.1", build: 312, sha256: sha, size: 5000, url: URL(string: "https://x.convex.cloud/f")!)
    lazy var goodFacts = DownloadFacts(size: 0, sha256: "", signatureValid: true, teamIdentifier: "7XQWUC33C7",
                                       bundleIdentifier: "co.warehaus.runner.app", build: 312, gatekeeperAccepted: true)
    var stops = 0
    var starts = 0
    var holds = 0
    var releases = 0
    var repeats = 0
    var clock = Date(timeIntervalSince1970: 1_800_000_000)
    /// The order the updater called the runner and window hooks in.
    var calls: [String] = []
    /// A runner held for the update with nothing running.
    let held: RunnerSnapshot = {
        var snapshot = RunnerSnapshot(activity: .idle)
        snapshot.heldForUpdate = true
        return snapshot
    }()

    private func updater(_ workspace: FakeWorkspace, _ swapper: FakeSwapper, release: AppRelease?) -> AppUpdater {
        updater(workspace, swapper, source: FakeSource(release: release))
    }

    private func updater(_ workspace: FakeWorkspace, _ swapper: FakeSwapper, source: FakeSource) -> AppUpdater {
        AppUpdater(
            current: AppBuild(version: "0.1.0", build: 309),
            source: source,
            workspace: workspace,
            swapper: swapper,
            stopRunner: { [unowned self] in self.stops += 1; self.calls.append("stop") },
            startRunner: { [unowned self] in self.starts += 1; self.calls.append("start") },
            holdRunner: { [unowned self] in self.holds += 1; self.calls.append("hold") },
            releaseRunner: { [unowned self] in self.releases += 1; self.calls.append("release") },
            repeatHold: { [unowned self] in self.repeats += 1; self.calls.append("repeatHold") },
            saveWindow: { [unowned self] in self.calls.append("saveWindow") },
            system: OperatingSystemVersion(majorVersion: 15, minorVersion: 0, patchVersion: 0),
            sleep: { [unowned self] seconds in self.slept.append(seconds); await Task.yield() },
            now: { [unowned self] in self.clock }
        )
    }

    var slept: [TimeInterval] = []
    let ticks = PassthroughSubject<Void, Never>()
    let wakes = PassthroughSubject<Void, Never>()

    private func settle() async {
        for _ in 0..<50 { await Task.yield() }
    }

    func testUpToDateDoesNothing() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let subject = updater(workspace, FakeSwapper(), release: AppRelease(version: "0.1.0", build: 309, sha256: sha, size: 1, url: release.url))
        await subject.check()
        XCTAssertEqual(subject.phase, .upToDate)
        XCTAssertEqual(workspace.unzipped, 0)
    }

    func testNeverInstallsDuringWorkingThenInstallsOnceIdle() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 2))))
        await settle()
        await subject.check()
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"))
        XCTAssertEqual(holds, 1, "the runner stops claiming new work once the update is downloaded")
        XCTAssertEqual(swapper.swapped, 0)
        XCTAssertEqual(stops, 0)
        XCTAssertEqual(subject.versionLine, "Version 0.1.0, updating to 0.1.1")

        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 3))))
        await settle()
        XCTAssertEqual(swapper.swapped, 0)

        // Idle, but the runner has not confirmed the hold yet: it could still claim.
        subject.runnerChanged(RunnerSnapshot(activity: .idle))
        await settle()
        XCTAssertEqual(swapper.swapped, 0)

        subject.runnerChanged(held)
        await settle()
        XCTAssertEqual(calls, ["hold", "saveWindow", "stop"], "the window is saved before the swap, the runner stopped only between runs")
        XCTAssertEqual(stops, 1)
        XCTAssertEqual(swapper.swapped, 1)
        XCTAssertEqual(swapper.launched, 1)
        XCTAssertEqual(swapper.finished, 1)
        XCTAssertEqual(swapper.rolledBack, 0)
        XCTAssertEqual(workspace.discarded, 1, "the download folder goes once the new app is up")
    }

    func testRollsBackWhenTheNewAppFailsToStart() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        swapper.checksIn = false
        swapper.newAppRuns = false
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(held)
        await settle()
        await subject.check()
        await settle()
        XCTAssertEqual(swapper.swapped, 1)
        XCTAssertEqual(swapper.rolledBack, 1)
        XCTAssertEqual(swapper.finished, 0)
        XCTAssertEqual(starts, 1, "the runner starts again on the old app")
        XCTAssertEqual(Array(calls.suffix(2)), ["release", "start"], "the hold is lifted before the runner starts again")
        XCTAssertEqual(subject.versionLine, "Update failed, will retry")
        XCTAssertEqual(subject.phase, .failed(reason: "the new version didn't start"))
    }

    func testAShaMismatchIsDiscardedBeforeUnzipping() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, String(repeating: "e", count: 64)))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(RunnerSnapshot(activity: .idle))
        await subject.check()
        await settle()
        XCTAssertEqual(subject.phase, .failed(reason: "the download didn't match"))
        XCTAssertEqual(workspace.unzipped, 0)
        XCTAssertEqual(workspace.discarded, 1)
        XCTAssertEqual(swapper.swapped, 0)
    }

    func testAWrongTeamIsNeverInstalled() async {
        var facts = goodFacts
        facts.teamIdentifier = "ZZZZZZZZZZ"
        let workspace = FakeWorkspace(facts: facts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(RunnerSnapshot(activity: .idle))
        await subject.check()
        await settle()
        XCTAssertEqual(subject.phase, .failed(reason: "it isn't signed by Warehaus"))
        XCTAssertEqual(workspace.discarded, 1)
        XCTAssertEqual(swapper.swapped, 0)
    }

    func testAnUnwritableAppStopsBeforeDownloading() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        swapper.writable = false
        let subject = updater(workspace, swapper, release: release)
        await subject.check()
        XCTAssertEqual(subject.phase, .notWritable)
        XCTAssertEqual(workspace.unzipped, 0)
    }

    func testAPausedRunnerStillInstalls() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(RunnerSnapshot(activity: .paused))
        await subject.check()
        await settle()
        XCTAssertEqual(swapper.swapped, 1, "pausing stops runs, not updates")
        XCTAssertEqual(swapper.finished, 1)
    }

    func testUpToDateSaysSoAndChecksAgainLater() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let subject = updater(workspace, FakeSwapper(), release: nil)
        await subject.check()
        XCTAssertEqual(subject.versionLine, "Version 0.1.0, up to date")
        XCTAssertEqual(holds, 0)
    }

    func testThreeFailuresInARowCountUpAndUpToDateResets() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, String(repeating: "e", count: 64)))
        let swapper = FakeSwapper()
        let source = FakeSource(release: release)
        let subject = updater(workspace, swapper, source: source)
        for expected in 1...3 {
            await subject.check()
            XCTAssertEqual(subject.failuresInARow, expected)
            XCTAssertEqual(subject.phase, .failed(reason: "the download didn't match"))
        }
        XCTAssertEqual(swapper.swapped, 0, "a bad download is never installed")
        XCTAssertEqual(holds, 0, "a bad download never holds the runner")
        source.release = nil
        await subject.check()
        XCTAssertEqual(subject.failuresInARow, 0)
    }

    // MARK: When it checks

    func testChecksAtStartOnEveryTickAndAfterWake() async {
        let source = FakeSource(release: nil)
        let subject = updater(FakeWorkspace(facts: goodFacts, measured: (5000, sha)), FakeSwapper(), source: source)
        subject.startChecking(ticks: ticks.eraseToAnyPublisher(), wakes: wakes.eraseToAnyPublisher())
        await settle()
        XCTAssertEqual(source.asked, 1, "checks once at start")
        XCTAssertTrue(subject.isScheduled)

        ticks.send()
        await settle()
        XCTAssertEqual(source.asked, 2, "checks on the 15-minute tick")

        wakes.send()
        await settle()
        XCTAssertEqual(source.asked, 3, "checks after wake, no click")
        XCTAssertEqual(slept.first, AppUpdateRule.wakeDelay, "waits for the network after wake")

        subject.startChecking(ticks: ticks.eraseToAnyPublisher(), wakes: wakes.eraseToAnyPublisher())
        await settle()
        XCTAssertEqual(source.asked, 3, "starting twice does not double the checks")
    }

    func testAMacThatSleptThroughAPublishUpdatesOnWake() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let source = FakeSource(release: nil)
        let subject = updater(workspace, swapper, source: source)
        subject.runnerChanged(held)
        subject.startChecking(ticks: ticks.eraseToAnyPublisher(), wakes: wakes.eraseToAnyPublisher())
        await settle()
        XCTAssertEqual(subject.phase, .upToDate)

        source.release = release // published while asleep
        wakes.send()
        await settle()
        XCTAssertEqual(swapper.swapped, 1)
        XCTAssertEqual(swapper.finished, 1)
    }

    func testAWakeCheckThatCannotReachThePortalTriesOnceMore() async {
        let source = FakeSource(release: nil)
        source.unreachable = true
        let subject = updater(FakeWorkspace(facts: goodFacts, measured: (5000, sha)), FakeSwapper(), source: source)
        subject.startChecking(ticks: ticks.eraseToAnyPublisher(), wakes: wakes.eraseToAnyPublisher())
        await settle()
        XCTAssertEqual(source.asked, 1)
        wakes.send()
        await settle()
        XCTAssertEqual(source.asked, 3, "after wake, then once more a minute later")
        XCTAssertEqual(slept, [AppUpdateRule.wakeDelay, AppUpdateRule.wakeRetryDelay])
    }

    func testTicksAndWakesNeverInstallMidRun() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1))))
        subject.startChecking(ticks: ticks.eraseToAnyPublisher(), wakes: wakes.eraseToAnyPublisher())
        await settle()
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"))
        ticks.send()
        wakes.send()
        await settle()
        XCTAssertEqual(swapper.swapped, 0, "a run in progress always finishes first")
        XCTAssertEqual(stops, 0)
        XCTAssertEqual(workspace.unzipped, 1, "a waiting update is not downloaded again")
    }

    func testAWaitingUpdateInstallsWithinOneTickOfGoingIdle() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1))))
        subject.startChecking(ticks: ticks.eraseToAnyPublisher(), wakes: wakes.eraseToAnyPublisher())
        await settle()
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"))

        // The run ends and the runner holds. Even if that change raced the
        // install, the next tick installs, with no prompt.
        subject.runnerChanged(held)
        await settle()
        ticks.send()
        await settle()
        XCTAssertEqual(swapper.swapped, 1)
        XCTAssertEqual(swapper.finished, 1)
        XCTAssertEqual(calls, ["hold", "saveWindow", "stop"])
    }

    // 2026-12-20: 1.2 downloaded and verified, the runner sat idle and never
    // confirmed the hold, so the Mac stayed on 1.1 for 20 minutes and more.
    func testAHoldTheRunnerNeverConfirmsIsSentAgainThenInstallsBetweenRuns() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        let idle = RunnerSnapshot(activity: .idle)
        subject.runnerChanged(idle)
        await settle()
        await subject.check()
        await settle()
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"))
        XCTAssertEqual(repeats, 0, "the runner gets its moment to confirm")
        XCTAssertTrue(slept.contains(AppUpdateRule.holdConfirmWait), "the wait is on a timer, not only on the next tick")

        clock += AppUpdateRule.holdConfirmWait
        subject.runnerChanged(idle)
        await settle()
        XCTAssertEqual(repeats, 1, "idle and unconfirmed too long: pause again")
        XCTAssertEqual(swapper.swapped, 0, "the runner gets time to read the pause")
        await subject.check()
        await settle()
        XCTAssertEqual(repeats, 1, "sent again once, not on every check")

        // The runner claimed something before it read the pause: it finishes first.
        clock += AppUpdateRule.holdResendGrace
        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1))))
        await settle()
        XCTAssertEqual(swapper.swapped, 0, "a run in progress always finishes first")

        subject.runnerChanged(idle)
        await settle()
        XCTAssertEqual(calls, ["hold", "repeatHold", "saveWindow", "stop"])
        XCTAssertEqual(swapper.swapped, 1)
        XCTAssertEqual(swapper.finished, 1)
    }

    func testAHoldIsNotSentAgainMidRunAndAConfirmedOneInstallsAtOnce() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        let working = RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1)))
        subject.runnerChanged(working)
        await settle()
        await subject.check()
        await settle()
        clock += AppUpdateRule.holdConfirmWait * 2
        await subject.check()
        await settle()
        XCTAssertEqual(repeats, 0, "a busy runner is not the stuck case")

        subject.runnerChanged(RunnerSnapshot(activity: .idle))
        await settle()
        XCTAssertEqual(repeats, 1, "idle and unconfirmed past the wait: pause again")
        XCTAssertEqual(swapper.swapped, 0)

        subject.runnerChanged(held)
        await settle()
        XCTAssertEqual(calls, ["hold", "repeatHold", "saveWindow", "stop"], "the runner confirmed: no need to wait out the grace")
        XCTAssertEqual(swapper.swapped, 1)
    }

    // Update now from the Portal: with 1.2 waiting and the hold never
    // confirmed, pause goes again at once, not after holdConfirmWait.
    func testUpdateNowSendsAnUnconfirmedHoldAgainAtOnce() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        let idle = RunnerSnapshot(activity: .idle)
        subject.runnerChanged(idle)
        await settle()
        await subject.check()
        await settle()
        XCTAssertEqual(repeats, 0)

        await subject.updateNow()
        await settle()
        XCTAssertEqual(repeats, 1, "no waiting out holdConfirmWait")
        XCTAssertEqual(swapper.swapped, 0, "the runner gets time to read the pause")
        XCTAssertTrue(slept.contains(AppUpdateRule.holdResendGrace))
        await subject.updateNow()
        await settle()
        XCTAssertEqual(repeats, 1, "sent again once")

        clock += AppUpdateRule.holdResendGrace
        subject.runnerChanged(idle)
        await settle()
        XCTAssertEqual(calls, ["hold", "repeatHold", "saveWindow", "stop"])
        XCTAssertEqual(swapper.swapped, 1)
    }

    func testUpdateNowMidRunNeitherSendsTheHoldAgainNorInstalls() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        let working = RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1)))
        subject.runnerChanged(working)
        await settle()
        await subject.check()
        await settle()
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"))

        await subject.updateNow()
        await settle()
        XCTAssertEqual(repeats, 0, "a busy runner is not the stuck case, even from the Portal")
        XCTAssertEqual(swapper.swapped, 0, "a run in progress always finishes first")
        XCTAssertEqual(RunnerAppModel.outcome(of: subject.phase), .updating(version: "0.1.1"))

        subject.runnerChanged(held)
        await settle()
        XCTAssertEqual(calls, ["hold", "saveWindow", "stop"])
        XCTAssertEqual(swapper.swapped, 1)
    }

    func testUpdateNowWithAConfirmedHoldInstallsAtOnce() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        let subject = updater(workspace, swapper, release: release)
        // Ready while a run finishes; the runner confirms the hold as it ends.
        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1))))
        await settle()
        await subject.check()
        await settle()
        var heldMidRun = RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1)))
        heldMidRun.heldForUpdate = true
        subject.runnerChanged(heldMidRun)
        await settle()
        XCTAssertEqual(swapper.swapped, 0)

        subject.runnerChanged(held)
        await subject.updateNow()
        await settle()
        XCTAssertEqual(repeats, 0, "a confirmed hold is never sent again")
        XCTAssertEqual(swapper.swapped, 1)
        XCTAssertEqual(swapper.finished, 1)
    }

    // A resent hold is per download: after a failed install, the next
    // verified download gets its own resend and installs between runs.
    func testAFailedInstallAfterAResentHoldResendsForTheNextDownload() async {
        let workspace = FakeWorkspace(facts: goodFacts, measured: (5000, sha))
        let swapper = FakeSwapper()
        swapper.checksIn = false
        swapper.newAppRuns = false
        let subject = updater(workspace, swapper, release: release)
        let idle = RunnerSnapshot(activity: .idle)
        subject.runnerChanged(idle)
        await settle()
        await subject.check()
        await settle()
        await subject.updateNow()
        await settle()
        XCTAssertEqual(repeats, 1)
        clock += AppUpdateRule.holdResendGrace
        subject.runnerChanged(idle)
        await settle()
        XCTAssertEqual(swapper.rolledBack, 1, "the new app didn't start")
        XCTAssertEqual(subject.phase, .failed(reason: "the new version didn't start"))
        XCTAssertEqual(RunnerAppModel.outcome(of: subject.phase), .failed(reason: "The update didn't go through: the new version didn't start."))

        swapper.checksIn = true
        swapper.newAppRuns = true
        await subject.updateNow()
        await settle()
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"), "Try again checks and downloads again")
        await subject.updateNow()
        await settle()
        XCTAssertEqual(repeats, 2, "the new download gets its own resend")
        clock += AppUpdateRule.holdResendGrace
        subject.runnerChanged(idle)
        await settle()
        XCTAssertEqual(swapper.swapped, 2)
        XCTAssertEqual(swapper.finished, 1)
    }

    func testRestartRefusalFitsTheBridge() {
        XCTAssertLessThanOrEqual(RunnerAppModel.installingRefusal.count, NativeBridge.runnerReasonMax)
    }

    func testUpdateNowWithNothingWaitingChecks() async {
        let source = FakeSource(release: release)
        let subject = updater(FakeWorkspace(facts: goodFacts, measured: (5000, sha)), FakeSwapper(), source: source)
        subject.runnerChanged(RunnerSnapshot(activity: .working(WorkInfo(kind: .task, milestone: "Launch", taskOrder: 1))))
        await settle()
        await subject.updateNow()
        XCTAssertEqual(source.asked, 1)
        XCTAssertEqual(subject.phase, .ready(version: "0.1.1"))
        XCTAssertEqual(RunnerAppModel.outcome(of: subject.phase), .updating(version: "0.1.1"))
    }

    func testUpdateNowOutcomes() {
        XCTAssertEqual(RunnerAppModel.outcome(of: .upToDate), .upToDate)
        XCTAssertEqual(RunnerAppModel.outcome(of: .checking), .updating(version: nil))
        XCTAssertEqual(RunnerAppModel.outcome(of: .installing(version: "1.2")), .updating(version: "1.2"))
        XCTAssertEqual(
            RunnerAppModel.outcome(of: .failed(reason: AppUpdater.unreachable)),
            .failed(reason: "The update didn't go through: couldn't reach the Portal.")
        )
        guard case let .failed(reason) = RunnerAppModel.outcome(of: .notWritable) else { return XCTFail("not writable is a failure") }
        XCTAssertLessThanOrEqual(reason.count, NativeBridge.runnerReasonMax)
    }
}
