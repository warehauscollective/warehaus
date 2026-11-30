import XCTest
@testable import RunnerSupervisor

/// Runner output in the unified log: no pairing code in readable form.
final class RunnerLogRedactionTests: XCTestCase {
    func testHidesTheSupervisorPairingLine() {
        let line = #"@@warehaus {"type":"pairing","code":"K7QM-4XPA","runnerId":"peter-mbp-prod","expiresAt":600,"production":true,"at":1}"#
        XCTAssertEqual(RunnerLogLine(line), .publicText(RunnerLogLine.pairingCodeHidden))
    }

    func testHidesHumanLinesWithTheCode() {
        XCTAssertEqual(RunnerLogLine("Pairing code: K7QM-4XPA"), .publicText(RunnerLogLine.pairingCodeHidden))
        XCTAssertEqual(RunnerLogLine("Enter K7QM-4XPA in the Portal"), .publicText(RunnerLogLine.pairingCodeHidden))
    }

    func testKeepsStateLinesReadable() {
        let line = #"@@warehaus {"type":"attention","reason":"github","at":1}"#
        XCTAssertEqual(RunnerLogLine(line), .publicText(line))
        let paired = #"@@warehaus {"type":"paired","runnerId":"peter-mbp-prod","at":1}"#
        XCTAssertEqual(RunnerLogLine(paired), .publicText(paired))
    }

    func testOtherTextIsPrivate() {
        XCTAssertEqual(RunnerLogLine("Claimed milestone Figma status picker"), .privateText("Claimed milestone Figma status picker"))
    }
}
