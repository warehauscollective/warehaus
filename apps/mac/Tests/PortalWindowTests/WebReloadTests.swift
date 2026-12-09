import XCTest
@testable import PortalWindow

/// When the window reloads to a newer web Portal: focus/idle × typing/modal.
final class WebReloadTests: XCTestCase {
    private let free = PageActivity(typing: false, modalOpen: false)
    private let typing = PageActivity(typing: true, modalOpen: false)
    private let modal = PageActivity(typing: false, modalOpen: true)
    private let both = PageActivity(typing: true, modalOpen: true)
    private let commit = "1debf1f0c2a9e6b3d4f5a6b7c8d9e0f1a2b3c4d5"
    private let next = "e4c042a0c2a9e6b3d4f5a6b7c8d9e0f1a2b3c4d5"

    func testFocusReloadsOnlyAPageThatIsNotBusy() {
        XCTAssertTrue(WebReload.shouldReload(.focus, activity: free))
        XCTAssertFalse(WebReload.shouldReload(.focus, activity: typing))
        XCTAssertFalse(WebReload.shouldReload(.focus, activity: modal))
        XCTAssertFalse(WebReload.shouldReload(.focus, activity: both))
    }

    func testIdleReloadsAfterTwoMinutesOnlyAPageThatIsNotBusy() {
        XCTAssertEqual(WebReload.idleDelay, 120)
        XCTAssertFalse(WebReload.shouldReload(.idle(seconds: 119), activity: free))
        XCTAssertTrue(WebReload.shouldReload(.idle(seconds: 120), activity: free))
        XCTAssertTrue(WebReload.shouldReload(.idle(seconds: 3600), activity: free))
        XCTAssertFalse(WebReload.shouldReload(.idle(seconds: 3600), activity: typing))
        XCTAssertFalse(WebReload.shouldReload(.idle(seconds: 3600), activity: modal))
        XCTAssertFalse(WebReload.shouldReload(.idle(seconds: 3600), activity: both))
    }

    func testNothingReloadsWithNoUpdateWaiting() {
        let state = WebUpdateState()
        XCTAssertFalse(state.isPending)
        XCTAssertFalse(state.shouldReload(.focus))
        XCTAssertFalse(state.shouldReload(.idle(seconds: 3600)))
    }

    func testTheLatestReportDecides() {
        var state = WebUpdateState()
        state.received(commit: commit, activity: typing)
        XCTAssertTrue(state.isPending)
        XCTAssertFalse(state.shouldReload(.focus))
        state.received(commit: commit, activity: free)
        XCTAssertTrue(state.shouldReload(.focus))
    }

    func testACommitReloadsAtMostOnce() {
        var state = WebUpdateState()
        state.received(commit: commit, activity: free)
        state.reloaded()
        XCTAssertEqual(state.reloadedFor, commit)
        XCTAssertFalse(state.isPending)
        // The reloaded page still reports the same commit: no second reload.
        state.received(commit: commit, activity: free)
        XCTAssertFalse(state.shouldReload(.focus))
        // A newer deploy reloads again.
        state.received(commit: next, activity: free)
        XCTAssertTrue(state.shouldReload(.focus))
    }

    func testANewPageDropsTheOldReport() {
        var state = WebUpdateState()
        state.received(commit: commit, activity: free)
        state.pageChanged()
        XCTAssertFalse(state.isPending)
        XCTAssertNil(state.reloadedFor)
    }

    func testThePageMessageBecomesAnAction() {
        XCTAssertEqual(
            PageAction.from(["type": "webUpdateReady", "commit": commit, "typing": true, "modalOpen": false]),
            .webUpdateReady(commit: commit, activity: typing)
        )
        XCTAssertEqual(
            PageAction.from(["type": "webUpdateReady", "commit": "1debf1f", "typing": false, "modalOpen": false]),
            .refuse("commit must be a 40 character commit sha")
        )
        XCTAssertEqual(
            PageAction.from(["type": "webUpdateReady", "commit": commit, "typing": 0, "modalOpen": false]),
            .refuse("typing and modalOpen must be true or false")
        )
    }
}
