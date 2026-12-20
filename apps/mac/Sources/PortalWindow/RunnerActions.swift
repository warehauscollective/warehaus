import Foundation
import NativeBridge

/// Who carries out Update now and Restart runner for the Portal window: the
/// menu bar app's model, which owns the updater and the runner supervisor.
/// The window itself knows nothing about the runner.
@MainActor
public protocol RunnerActionHandling: AnyObject {
    /// The runner's id, sent in the hello. Nil before the runner is set up.
    var runnerId: String? { get }
    /// Does `action` and says how it ended. Update now returns once the check
    /// is done; the install itself waits for the next safe moment.
    func perform(_ action: RunnerAction) async -> RunnerActionOutcome
}

/// Whether the window takes a runner action from the page. The bridge
/// message itself is checked first: only the Portal's own main frame.
///
/// A staff page is one that sent `attention` since it loaded: the shell sync
/// module sends the attention feed only for a signed-in staff member (team
/// mode), so a client page never does. A new page load starts unmarked.
public struct RunnerActionGate: Equatable, Sendable {
    public static let notStaff = "Only staff can control the runner from the Portal."
    public static let noRunner = "This app has no runner to control."
    public static func busy(_ action: RunnerAction) -> String {
        action == .updateNow ? "An update check is already running." : "The runner is already restarting."
    }

    public private(set) var staffPage = false
    private var running: Set<RunnerAction> = []

    public init() {}

    /// The page sent `attention`: it is a staff page.
    public mutating func attentionReceived() { staffPage = true }

    /// A new page started loading: it has to show it is a staff page again.
    public mutating func pageChanged() { staffPage = false }

    /// Why `action` is refused, or nil when it may start. Starting marks it running.
    public mutating func start(_ action: RunnerAction, hasRunner: Bool) -> String? {
        guard staffPage else { return Self.notStaff }
        guard hasRunner else { return Self.noRunner }
        guard !running.contains(action) else { return Self.busy(action) }
        running.insert(action)
        return nil
    }

    public mutating func finished(_ action: RunnerAction) { running.remove(action) }
}
