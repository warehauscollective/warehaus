import Foundation
import XCTest
@testable import RunnerSupervisor

final class AppUpdateRuleTests: XCTestCase {
    let release = AppRelease(version: "0.1.1", build: 312, sha256: String(repeating: "a", count: 64), size: 1000,
                             url: URL(string: "https://unique-turtle-383.convex.cloud/api/storage/x")!)

    func testOutOfDateMeansAHigherBuild() {
        XCTAssertTrue(AppUpdateRule.needsUpdate(installed: 309, latest: release))
        XCTAssertFalse(AppUpdateRule.needsUpdate(installed: 312, latest: release))
        XCTAssertFalse(AppUpdateRule.needsUpdate(installed: 400, latest: release))
        XCTAssertFalse(AppUpdateRule.needsUpdate(installed: 309, latest: nil))
        XCTAssertTrue(AppUpdateRule.needsUpdate(installed: nil, latest: release))
    }

    func testMinimumMacOS() {
        XCTAssertTrue(AppUpdateRule.runs(on: OperatingSystemVersion(majorVersion: 14, minorVersion: 0, patchVersion: 0), minMacOS: "14.0"))
        XCTAssertTrue(AppUpdateRule.runs(on: OperatingSystemVersion(majorVersion: 27, minorVersion: 3, patchVersion: 0), minMacOS: "14.0"))
        XCTAssertFalse(AppUpdateRule.runs(on: OperatingSystemVersion(majorVersion: 14, minorVersion: 2, patchVersion: 0), minMacOS: "15.0"))
    }

    func testParsesTheRunnerLine() throws {
        let line = #"@@warehaus {"type":"app_release","release":{"version":"0.1.1","build":312,"sha256":"\#(String(repeating: "a", count: 64))","size":1000,"minMacOS":"14.0","publishedAt":5,"url":"https://unique-turtle-383.convex.cloud/api/storage/x"},"at":1}"#
        XCTAssertEqual(AppRelease.parse(line: line), .some(release))
        XCTAssertEqual(AppRelease.parse(line: #"@@warehaus {"type":"app_release","release":null,"at":1}"#), .some(nil))
        XCTAssertNil(AppRelease.parse(line: "[runner] hello"))
        XCTAssertNil(AppRelease.parse(line: #"@@warehaus {"type":"idle","at":1}"#))
    }
}

final class UpdateVerifierTests: XCTestCase {
    let release = AppRelease(version: "0.1.1", build: 312, sha256: String(repeating: "b", count: 64), size: 2000, url: URL(string: "https://x.convex.cloud/f")!)
    let current = AppBuild(version: "0.1.0", build: 309)

    var good: DownloadFacts {
        DownloadFacts(size: 2000, sha256: String(repeating: "B", count: 64), signatureValid: true, teamIdentifier: "7XQWUC33C7",
                      bundleIdentifier: "co.warehaus.runner.app", build: 312, gatekeeperAccepted: true)
    }

    func testAGoodDownloadPasses() {
        XCTAssertNil(UpdateVerifier.verdict(good, release: release, current: current))
    }

    func testShaOrSizeMismatchIsRefused() {
        var facts = good
        facts.sha256 = String(repeating: "c", count: 64)
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .checksumMismatch)
        facts = good
        facts.size = 1999
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .sizeMismatch)
        XCTAssertEqual(UpdateVerifier.zipVerdict(size: 2000, sha256: "00", release: release), .checksumMismatch)
    }

    func testAWrongTeamOrAppIsRefused() {
        var facts = good
        facts.teamIdentifier = "ABCDE12345"
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .wrongTeam)
        facts.teamIdentifier = nil
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .wrongTeam)
        facts = good
        facts.bundleIdentifier = "com.example.other"
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .wrongApp)
        facts = good
        facts.signatureValid = false
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .badSignature)
    }

    func testALowerOrEqualBuildIsRefused() {
        let same = AppBuild(version: "0.1.1", build: 312)
        XCTAssertEqual(UpdateVerifier.verdict(good, release: release, current: same), .notNewer)
        XCTAssertEqual(UpdateVerifier.verdict(good, release: release, current: AppBuild(version: "0.2.0", build: 400)), .notNewer)
        var facts = good
        facts.build = 311
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .wrongBuild)
    }

    func testNotNotarizedIsRefused() {
        var facts = good
        facts.gatekeeperAccepted = false
        XCTAssertEqual(UpdateVerifier.verdict(facts, release: release, current: current), .notNotarized)
    }
}

final class InstallGateTests: XCTestCase {
    func testNeverDuringARun() {
        let work = WorkInfo(kind: .task, milestone: "Launch", taskOrder: 3)
        XCTAssertFalse(InstallGate.safeToInstall(RunnerSnapshot(activity: .working(work))))
        XCTAssertFalse(InstallGate.safeToInstall(RunnerSnapshot(activity: .starting)))
        XCTAssertTrue(InstallGate.safeToInstall(RunnerSnapshot(activity: .paused)))
        XCTAssertTrue(InstallGate.safeToInstall(RunnerSnapshot(activity: .stopped)))
    }

    func testIdleInstallsOnlyOnceTheRunnerHoldsForTheUpdate() {
        var idle = RunnerSnapshot(activity: .idle)
        XCTAssertFalse(InstallGate.safeToInstall(idle), "idle but not held: it could claim work any moment")
        idle.heldForUpdate = true
        XCTAssertTrue(InstallGate.safeToInstall(idle))
    }

    func testAResentHoldInstallsWhenIdleButNeverMidRun() {
        XCTAssertTrue(InstallGate.safeToInstall(RunnerSnapshot(activity: .idle), holdResent: true))
        let work = WorkInfo(kind: .task, milestone: "Launch", taskOrder: 3)
        XCTAssertFalse(InstallGate.safeToInstall(RunnerSnapshot(activity: .working(work)), holdResent: true))
        XCTAssertFalse(InstallGate.safeToInstall(RunnerSnapshot(activity: .starting), holdResent: true))
    }
}

final class UpdateScheduleTests: XCTestCase {
    func testChecksEveryFifteenMinutes() {
        XCTAssertEqual(AppUpdateRule.checkInterval, 15 * 60)
        XCTAssertEqual(AppUpdateRule.failuresBeforeAttention, 3)
    }

    func testChecksSoonAfterWakeWellInsideTheFifteenMinutes() {
        XCTAssertGreaterThan(AppUpdateRule.wakeDelay, 0, "the network needs a moment after wake")
        XCTAssertLessThan(AppUpdateRule.wakeDelay + AppUpdateRule.wakeRetryDelay, AppUpdateRule.checkInterval)
    }

    /// Builds are `git rev-list --count HEAD` on main, so each publish is higher.
    func testEveryHigherBuildIsAnUpdateWhateverTheVersionSays() {
        let next = AppRelease(version: "1.0", build: 1201, sha256: "", size: 1, url: URL(string: "https://x.convex.cloud/f")!)
        XCTAssertTrue(AppUpdateRule.needsUpdate(installed: 1200, latest: next), "the version string is never compared")
        XCTAssertFalse(AppUpdateRule.needsUpdate(installed: 1201, latest: next))
    }
}

/// The swap must keep what the runner registration hangs on, so an updated
/// app never has to pair again (brief, Macs on the current version).
final class RunnerRegistrationTests: XCTestCase {
    private let repo = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()

    private func text(_ path: String) throws -> String {
        try String(contentsOf: repo.appendingPathComponent(path), encoding: .utf8)
    }

    func testTheBundleIdNeverChanges() throws {
        XCTAssertEqual(AppUpdateRule.bundleIdentifier, "co.warehaus.runner.app")
        let project = try text("apps/mac/App/WarehausRunner.xcodeproj/project.pbxproj")
        let ids = project.split(whereSeparator: \.isNewline)
            .filter { $0.contains("PRODUCT_BUNDLE_IDENTIFIER =") }
            .map { $0.split(separator: "=")[1].trimmingCharacters(in: CharacterSet(charactersIn: " ;\"")) }
        XCTAssertFalse(ids.isEmpty)
        XCTAssertEqual(Set(ids), [AppUpdateRule.bundleIdentifier], "a new bundle id loses the saved window, pause and login item")
        XCTAssertTrue(try text("apps/mac/App/Info.plist").contains("<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>"))
    }

    func testTheTeamSigningNeverChanges() throws {
        XCTAssertEqual(AppUpdateRule.teamIdentifier, "7XQWUC33C7")
        XCTAssertTrue(try text("apps/mac/App/WarehausRunner.xcodeproj/project.pbxproj").contains("DEVELOPMENT_TEAM = \(AppUpdateRule.teamIdentifier);"))
        XCTAssertTrue(try text("apps/mac/scripts/build-release.sh").contains("TEAM_ID=\"\(AppUpdateRule.teamIdentifier)\""))
    }

    func testTheKeychainServiceNeverChanges() throws {
        XCTAssertEqual(AppUpdateRule.keychainService, "warehaus-runner")
        XCTAssertTrue(
            try text("tools/runner/src/lib.mjs").contains("export const KEYCHAIN_SERVICE = '\(AppUpdateRule.keychainService)';"),
            "the runner secret moves to a new Keychain item and every Mac must pair again"
        )
    }
}

final class SwapOutcomeTests: XCTestCase {
    func testTheRunnerLineForEachPhase() {
        XCTAssertEqual(UpdatePhase.upToDate.runnerLine, #"update {"phase":"up-to-date"}"#)
        XCTAssertNil(UpdatePhase.checking.runnerLine)
        XCTAssertEqual(UpdatePhase.downloading(version: "1.2").runnerLine, #"update {"phase":"downloading","version":"1.2"}"#)
        XCTAssertEqual(UpdatePhase.ready(version: "1.2").runnerLine, #"update {"phase":"ready","version":"1.2"}"#)
        XCTAssertEqual(UpdatePhase.installing(version: "1.2").runnerLine, #"update {"phase":"installing","version":"1.2"}"#)
        XCTAssertEqual(UpdatePhase.failed(reason: "a \"quoted\"\nreason").runnerLine, #"update {"phase":"failed","reason":"a \"quoted\"\nreason"}"#)
        XCTAssertEqual(UpdatePhase.notWritable.runnerLine, #"update {"phase":"not-writable"}"#)
    }

    func testSwapOutcome() {
        XCTAssertEqual(SwapOutcome.decide(checkedIn: true, newAppRunning: true, waited: 1), .keepNew)
        XCTAssertEqual(SwapOutcome.decide(checkedIn: false, newAppRunning: true, waited: 1), .keepWaiting)
        XCTAssertEqual(SwapOutcome.decide(checkedIn: false, newAppRunning: false, waited: 4), .rollBack)
        XCTAssertEqual(SwapOutcome.decide(checkedIn: false, newAppRunning: true, waited: SwapOutcome.checkInTimeout), .rollBack)
    }
}
