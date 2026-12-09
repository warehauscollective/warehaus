import Foundation

/// What the page said about itself in its last `webUpdateReady`: whether a
/// reload now would lose what someone is typing or close an open modal.
public struct PageActivity: Equatable, Sendable {
    public var typing: Bool
    public var modalOpen: Bool

    public init(typing: Bool, modalOpen: Bool) {
        self.typing = typing
        self.modalOpen = modalOpen
    }
}

/// What prompts a reload check: the window came to the front, or nobody has
/// touched the app for `seconds`.
public enum ReloadTrigger: Equatable, Sendable {
    case focus
    case idle(seconds: TimeInterval)
}

/// When the window reloads to a newer web Portal (brief, Matching the web).
/// Pure, so every focus/idle × typing/modal case is tested without a window.
public enum WebReload {
    /// Reload after this long with no input, even if the window never gets focus.
    public static let idleDelay: TimeInterval = 120
    /// The page reports again on window focus; a report this soon after focus
    /// still counts as the focus reload.
    public static let focusGrace: TimeInterval = 5
    /// How often the idle check runs while an update waits.
    public static let idleCheckInterval: TimeInterval = 30

    /// Never while typing or with a modal open; on focus at once, otherwise only after `idleDelay`.
    public static func shouldReload(_ trigger: ReloadTrigger, activity: PageActivity) -> Bool {
        guard !activity.typing, !activity.modalOpen else { return false }
        switch trigger {
        case .focus: return true
        case let .idle(seconds): return seconds >= idleDelay
        }
    }
}

/// The waiting web update, if any. A deployed commit reloads the window at
/// most once, so a page that still reports the same commit after its reload
/// (a build Vercel has not switched yet) does not reload over and over.
public struct WebUpdateState: Equatable, Sendable {
    public private(set) var commit: String?
    public private(set) var activity: PageActivity?
    public private(set) var reloadedFor: String?

    public init() {}

    /// True while an update waits for its reload.
    public var isPending: Bool { commit != nil && activity != nil }

    /// The page reported a newer web Portal. Ignored for a commit already reloaded for.
    public mutating func received(commit: String, activity: PageActivity) {
        guard commit != reloadedFor else { return }
        self.commit = commit
        self.activity = activity
    }

    public func shouldReload(_ trigger: ReloadTrigger) -> Bool {
        guard isPending, let activity else { return false }
        return WebReload.shouldReload(trigger, activity: activity)
    }

    /// The window reloaded for the waiting commit.
    public mutating func reloaded() {
        reloadedFor = commit ?? reloadedFor
        commit = nil
        activity = nil
    }

    /// A new page loaded: its own report, if any, replaces the old one.
    public mutating func pageChanged() {
        commit = nil
        activity = nil
    }
}
