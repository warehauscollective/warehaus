import NativeBridge
import XCTest
@testable import PortalWindow

final class RunnerActionGateTests: XCTestCase {
    func testOnlyAPageThatSentAttentionIsStaff() {
        var gate = RunnerActionGate()
        XCTAssertEqual(gate.start(.restartRunner, hasRunner: true), RunnerActionGate.notStaff, "a client page never sends attention")
        gate.attentionReceived()
        XCTAssertNil(gate.start(.restartRunner, hasRunner: true))
    }

    func testANewPageLoadHasToShowItIsStaffAgain() {
        var gate = RunnerActionGate()
        gate.attentionReceived()
        gate.pageChanged()
        XCTAssertFalse(gate.staffPage)
        XCTAssertEqual(gate.start(.updateNow, hasRunner: true), RunnerActionGate.notStaff)
    }

    func testRefusedWithNoRunner() {
        var gate = RunnerActionGate()
        gate.attentionReceived()
        XCTAssertEqual(gate.start(.updateNow, hasRunner: false), RunnerActionGate.noRunner)
    }

    func testOneOfEachActionAtATime() {
        var gate = RunnerActionGate()
        gate.attentionReceived()
        XCTAssertNil(gate.start(.updateNow, hasRunner: true))
        XCTAssertEqual(gate.start(.updateNow, hasRunner: true), RunnerActionGate.busy(.updateNow))
        XCTAssertNil(gate.start(.restartRunner, hasRunner: true), "the other action is separate")
        gate.finished(.updateNow)
        XCTAssertNil(gate.start(.updateNow, hasRunner: true))
    }
}
