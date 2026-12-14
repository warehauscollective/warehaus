import Foundation
import XCTest
@testable import RunnerSupervisor

/// The optional Cursor key row: its states, that it never counts toward a
/// complete checklist, and that nothing the app draws or logs holds the key.
final class CursorKeyTests: XCTestCase {
    let release = DeploymentPolicy(flavor: .release)
    let fakeKey = "key_5e1c9a7b3d2f80461b9e7c3a5d0f2e84"
    let done = SetupFacts(github: .signedIn(login: "maya"), claude: .signedIn(email: nil), pair: .paired(runnerId: "maya-mbp-prod"))

    func testRowStates() {
        XCTAssertEqual(CursorKeyRow.from(.notSet).status, .notSet)
        XCTAssertEqual(CursorKeyRow.from(.notSet).detail, "Not set. Only Cursor builds need it. Kept in this Mac’s Keychain.")
        XCTAssertEqual(CursorKeyRow.from(.set).status, .set)
        XCTAssertEqual(CursorKeyRow.from(.set).detail, "Set. Kept in this Mac’s Keychain for Cursor builds.")
        XCTAssertEqual(CursorKeyRow.from(.entering(error: nil)).status, .entry(error: nil))
        XCTAssertEqual(CursorKeyRow.from(.entering(error: CursorKeyFact.rejectedMessage)).status, .entry(error: "Cursor rejected that key. Check it and paste it again."))
        XCTAssertEqual(CursorKeyRow.from(.verifying).status, .working)
        XCTAssertEqual(CursorKeyRow.from(.removeFailed).status, .set)
        XCTAssertEqual(CursorKeyRow.title, "Cursor key")
    }

    func testOptionalNotSetStillCompletesTheChecklist() {
        for fact in [CursorKeyFact.checking, .notSet, .set, .entering(error: nil), .verifying, .removing, .removeFailed] {
            var facts = done
            facts.cursorKey = fact
            let state = ChecklistState.from(facts, policy: release)
            XCTAssertTrue(state.complete, "\(fact)")
            XCTAssertEqual(state.rows.map(\.step), [.github, .claude, .pair])
        }
    }

    func testCursorChecksTheKeyByStatus() {
        XCTAssertEqual(CursorKeyCheck.from(status: 200), .accepted)
        XCTAssertEqual(CursorKeyCheck.from(status: 401), .rejected)
        XCTAssertEqual(CursorKeyCheck.from(status: 403), .rejected)
        XCTAssertEqual(CursorKeyCheck.from(status: 500), .unreachable)
        XCTAssertEqual(CursorKeyCheck.from(status: nil), .unreachable)
    }

    func testNormalizesAPastedKey() {
        XCTAssertEqual(CursorKey.normalized("  \(fakeKey)\n"), fakeKey)
        XCTAssertNil(CursorKey.normalized("   "))
        XCTAssertNil(CursorKey.normalized("key_ab cd"))
    }

    func testTheKeychainEntryIsTheRunners() {
        // tools/runner/src/lib.mjs: KEYCHAIN_SERVICE and CURSOR_KEY_ACCOUNT.
        XCTAssertEqual(CursorKey.service, "warehaus-runner")
        XCTAssertEqual(CursorKey.account, "cursor-api-key")
    }

    func testTheChecklistNeverHoldsTheKey() {
        // The facts carry no key in any state, so nothing drawn from them can show it.
        for fact in [CursorKeyFact.notSet, .set, .entering(error: nil), .entering(error: CursorKeyFact.rejectedMessage), .verifying] {
            var facts = done
            facts.cursorKey = fact
            let drawn = String(describing: ChecklistState.from(facts, policy: release))
            XCTAssertFalse(drawn.contains(fakeKey))
            XCTAssertFalse(drawn.contains("key_5e1c"))
        }
    }

    func testAppLogsHideAnyLineWithAKey() {
        XCTAssertEqual(RunnerLogLine("Cursor said \(fakeKey)"), .publicText(RunnerLogLine.keyHidden))
        XCTAssertEqual(RunnerLogLine("authorization: Bearer \(fakeKey)"), .publicText(RunnerLogLine.keyHidden))
        XCTAssertEqual(RunnerLogLine("Cursor · Figma status picker · milestone/figma"), .privateText("Cursor · Figma status picker · milestone/figma"))
    }
}
