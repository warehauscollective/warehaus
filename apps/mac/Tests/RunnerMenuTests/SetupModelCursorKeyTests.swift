import Foundation
import RunnerSupervisor
import XCTest
@testable import RunnerMenu

/// Entering, replacing and removing the Cursor key in the checklist, with a
/// fake system. Cursor checks the key first; only an accepted key is saved,
/// and the key never lands in the model's state.
@MainActor
final class SetupModelCursorKeyTests: XCTestCase {
    let fakeKey = "key_5e1c9a7b3d2f80461b9e7c3a5d0f2e84"

    func model(_ system: FakeCursorSystem, key: CursorKeyFact = .notSet) -> SetupModel {
        let facts = SetupFacts(github: .signedIn(login: "maya"), claude: .signedIn(email: nil), pair: .paired(runnerId: "maya-mbp-prod"), cursorKey: key)
        return SetupModel(policy: DeploymentPolicy(flavor: .release), system: system, facts: facts)
    }

    func testSavesOnlyAKeyCursorAccepts() async {
        let system = FakeCursorSystem(answer: .accepted)
        let setup = model(system)
        setup.perform(.enterCursorKey)
        XCTAssertEqual(setup.facts.cursorKey, .entering(error: nil))
        await setup.submitCursorKey("  \(fakeKey) ")
        XCTAssertEqual(system.checked, [fakeKey])
        XCTAssertEqual(system.saved, [fakeKey])
        XCTAssertEqual(setup.facts.cursorKey, .set)
        XCTAssertFalse(String(describing: setup.facts).contains(fakeKey))
        XCTAssertFalse(String(describing: setup.checklist).contains(fakeKey))
    }

    func testARejectedKeyIsNotSavedAndSaysSo() async {
        let system = FakeCursorSystem(answer: .rejected)
        let setup = model(system, key: .set)
        setup.perform(.enterCursorKey)
        await setup.submitCursorKey(fakeKey)
        XCTAssertEqual(system.saved, [])
        XCTAssertEqual(setup.facts.cursorKey, .entering(error: CursorKeyFact.rejectedMessage))
        XCTAssertEqual(setup.checklist.cursorKey.status, .entry(error: "Cursor rejected that key. Check it and paste it again."))
        XCTAssertFalse(String(describing: setup.checklist).contains(fakeKey))
        // Cancel goes back to what the Keychain holds.
        system.isSet = true
        setup.perform(.cancelCursorKey)
        XCTAssertEqual(setup.facts.cursorKey, .set)
    }

    func testUnreachableAndEmpty() async {
        let system = FakeCursorSystem(answer: .unreachable)
        let setup = model(system)
        await setup.submitCursorKey("   ")
        XCTAssertEqual(setup.facts.cursorKey, .entering(error: CursorKeyFact.emptyMessage))
        XCTAssertEqual(system.checked, [])
        await setup.submitCursorKey(fakeKey)
        XCTAssertEqual(setup.facts.cursorKey, .entering(error: CursorKeyFact.unreachableMessage))
        XCTAssertEqual(system.saved, [])
    }

    func testRemoveAndRemoveRunnerDeleteTheKey() {
        let system = FakeCursorSystem(answer: .accepted)
        let setup = model(system, key: .set)
        setup.perform(.removeCursorKey)
        XCTAssertEqual(setup.facts.cursorKey, .notSet)
        XCTAssertEqual(system.removed, 1)
        XCTAssertTrue(SetupWindows(model: setup).removeCursorKey())
        XCTAssertEqual(system.removed, 2)
        system.removeWorks = false
        setup.perform(.removeCursorKey)
        XCTAssertEqual(setup.facts.cursorKey, .removeFailed)
    }

    func testOpeningTheChecklistLaterDoesNotCloseItOrRestartTheRunner() async {
        let system = FakeCursorSystem(answer: .accepted)
        let setup = model(system)
        var completions = 0
        setup.onComplete = { _ in completions += 1 }
        setup.markComplete()
        await setup.check()
        XCTAssertEqual(completions, 0)
    }
}

@MainActor
final class FakeCursorSystem: SetupSystem {
    let answer: CursorKeyCheck
    var checked: [String] = []
    var saved: [String] = []
    var removed = 0
    var isSet = false
    var removeWorks = true

    init(answer: CursorKeyCheck) { self.answer = answer }

    func githubStatus() async -> GitHubFact { .signedIn(login: "maya") }
    func githubSignIn(code: @escaping @MainActor (String) -> Void) async -> GitHubFact { .signedIn(login: "maya") }
    func claudeStatus() async -> ClaudeFact { .signedIn(email: nil) }
    func installClaude() async -> ClaudeFact { .signedIn(email: nil) }
    func claudeSignIn() async -> ClaudeFact { .signedIn(email: nil) }
    func takeover() -> Takeover { Takeover(adopt: nil, oldAgent: .none) }
    func removeOldAgent() async -> String? { nil }
    func startPairing(_ events: @escaping @MainActor (PairingEvent?) -> Void) -> SetupCancel? { nil }
    func open(_ url: URL) {}
    func cursorKeyIsSet() -> Bool { isSet }
    func checkCursorKey(_ key: String) async -> CursorKeyCheck {
        checked.append(key)
        return answer
    }
    func saveCursorKey(_ key: String) -> Bool {
        saved.append(key)
        isSet = true
        return true
    }
    func removeCursorKey() -> Bool {
        removed += 1
        if removeWorks { isSet = false }
        return removeWorks
    }
}
