import Foundation
import XCTest
@testable import RunnerSupervisor

final class RunnerProcessEnvironmentTests: XCTestCase {
    func testPassesTheAppVersionToTheRunner() {
        let env = NodeRunnerProcess.environment(path: ["/usr/bin"], appVersion: "1.4")
        XCTAssertEqual(env["WAREHAUS_APP_VERSION"], "1.4")
        XCTAssertEqual(env["PATH"], "/usr/bin")
    }

    func testLeavesItOutWithNoVersion() {
        XCTAssertNil(NodeRunnerProcess.environment(path: ["/usr/bin"], appVersion: nil)["WAREHAUS_APP_VERSION"])
        XCTAssertNil(NodeRunnerProcess.environment(path: ["/usr/bin"], appVersion: " ")["WAREHAUS_APP_VERSION"])
    }
}
