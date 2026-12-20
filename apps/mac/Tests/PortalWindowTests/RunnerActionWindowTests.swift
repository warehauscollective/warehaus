import NativeBridge
import XCTest
@testable import PortalWindow

/// Update now and Restart runner as the Portal window takes them from the
/// page: refused on a client page or with no runner, one of each at a time,
/// and handed to the menu bar app's model otherwise.
@MainActor
final class RunnerActionWindowTests: XCTestCase {
    final class FakeRunnerActions: RunnerActionHandling {
        var runnerId: String? = "peter-mbp-prod"
        var performed: [RunnerAction] = []
        var outcome: RunnerActionOutcome = .restarted
        func perform(_ action: RunnerAction) async -> RunnerActionOutcome {
            performed.append(action)
            return outcome
        }
    }

    private func window() -> PortalWindowController {
        PortalWindowController(
            origins: .release, appVersion: "0.1.0",
            notifier: AttentionHandlingTests.FakeNotifier(grants: .denied), seenAlerts: MemorySeenAlertStore()
        )
    }

    private func settle() async {
        for _ in 0..<10 { await Task.yield() }
    }

    func testAClientPageNeverReachesTheRunner() async {
        let actions = FakeRunnerActions()
        let subject = window()
        subject.runnerActions = actions
        subject.handleRunnerAction(.updateNow)
        subject.handleRunnerAction(.restartRunner)
        await settle()
        XCTAssertEqual(actions.performed, [], "no attention since the page loaded: not a staff page")
    }

    func testAStaffPageReachesTheRunnerOnceItSentAttention() async {
        let actions = FakeRunnerActions()
        let subject = window()
        subject.runnerActions = actions
        subject.handleAttention(count: 0, alerts: [])
        XCTAssertTrue(subject.runnerGate.staffPage)

        subject.handleRunnerAction(.restartRunner)
        await settle()
        XCTAssertEqual(actions.performed, [.restartRunner])

        subject.handleRunnerAction(.restartRunner)
        await settle()
        XCTAssertEqual(actions.performed, [.restartRunner, .restartRunner], "the answer frees the action for the next press")
    }

    func testOneOfEachActionWaitsForItsAnswer() async {
        let actions = FakeRunnerActions()
        let subject = window()
        subject.runnerActions = actions
        subject.handleAttention(count: 0, alerts: [])
        subject.handleRunnerAction(.updateNow)
        subject.handleRunnerAction(.updateNow)
        subject.handleRunnerAction(.restartRunner)
        await settle()
        XCTAssertEqual(actions.performed, [.updateNow, .restartRunner], "a second Update now while one runs is refused")
    }

    func testNothingRunsWithoutARunner() async {
        let subject = window()
        subject.handleAttention(count: 0, alerts: [])
        subject.handleRunnerAction(.updateNow)
        await settle()
        XCTAssertNil(subject.runnerActions)
        // Refused at once: the gate never marked it running.
        let actions = FakeRunnerActions()
        subject.runnerActions = actions
        subject.handleRunnerAction(.updateNow)
        await settle()
        XCTAssertEqual(actions.performed, [.updateNow])
    }
}
