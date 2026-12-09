import Foundation
import XCTest
@testable import PortalWindow

/// The window before an update swap, back after the relaunch.
final class WindowRestoreTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suite = "WindowRestoreTests"
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    override func setUp() {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    func testTheRelaunchedAppGetsTheWindowBackOnce() {
        let state = WindowRestore(
            open: true,
            frame: CGRect(x: 120, y: 80, width: 1440, height: 900),
            url: URL(string: "https://warehaus-portal.vercel.app/projects/abc?tab=milestones"),
            savedAt: now
        )
        WindowRestore.save(state, defaults: defaults)
        XCTAssertEqual(WindowRestore.take(defaults: defaults, now: now.addingTimeInterval(40)), state)
        XCTAssertNil(WindowRestore.take(defaults: defaults, now: now.addingTimeInterval(41)), "it applies to one launch only")
    }

    func testAClosedWindowStaysClosed() {
        WindowRestore.save(WindowRestore(open: false, frame: nil, url: nil, savedAt: now), defaults: defaults)
        XCTAssertEqual(WindowRestore.take(defaults: defaults, now: now)?.open, false)
    }

    func testAStaleStateIsIgnored() {
        WindowRestore.save(WindowRestore(open: false, frame: nil, url: nil, savedAt: now), defaults: defaults)
        XCTAssertNil(WindowRestore.take(defaults: defaults, now: now.addingTimeInterval(WindowRestore.maxAge + 1)))
        XCTAssertNil(WindowRestore.take(defaults: defaults, now: now), "and removed")
    }

    func testNothingSavedIsAnOrdinaryLaunch() {
        XCTAssertNil(WindowRestore.take(defaults: defaults, now: now))
    }
}
