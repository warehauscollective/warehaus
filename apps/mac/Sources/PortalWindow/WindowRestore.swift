import Foundation

/// The Portal window as it was just before a self-update swapped the app:
/// whether it was open, its frame, and the page it showed. The old app saves
/// it; the relaunched app takes it once and opens the window there.
///
/// It lives in UserDefaults, which the new app shares because the swap keeps
/// the bundle id (AppUpdateRule.bundleIdentifier).
public struct WindowRestore: Equatable, Codable, Sendable {
    public var open: Bool
    public var frame: CGRect?
    public var url: URL?
    public var savedAt: Date

    public init(open: Bool, frame: CGRect?, url: URL?, savedAt: Date) {
        self.open = open
        self.frame = frame
        self.url = url
        self.savedAt = savedAt
    }

    static let key = "PortalWindowRestore"
    /// A saved state older than this is from an update that never relaunched;
    /// an ordinary launch ignores it and opens the window as usual.
    public static let maxAge: TimeInterval = 10 * 60

    public static func save(_ state: WindowRestore, defaults: UserDefaults = .standard) {
        guard let data = try? JSONEncoder().encode(state) else { return }
        defaults.set(data, forKey: key)
    }

    /// The saved state, removed so it applies to one launch only. Nil when
    /// none was saved or it is stale.
    public static func take(defaults: UserDefaults = .standard, now: Date = Date()) -> WindowRestore? {
        guard let data = defaults.data(forKey: key) else { return nil }
        defaults.removeObject(forKey: key)
        guard let state = try? JSONDecoder().decode(WindowRestore.self, from: data) else { return nil }
        let age = now.timeIntervalSince(state.savedAt)
        guard age >= 0, age <= maxAge else { return nil }
        return state
    }
}
