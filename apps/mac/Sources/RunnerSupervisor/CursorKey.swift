import Foundation

// This Mac's Cursor API key, for Cursor builds (milestone "Cursor builds under
// the runner Mac app"). Optional: Not set is a normal state and never stops
// the checklist being complete.
//
// The app writes the key once, with the Security framework, as its own entry
// under the runner's Keychain service. The runner reads it at the start of each
// Cursor build (tools/runner/src/setup.mjs, `readCursorKey`), so Replace and
// Remove need no restart. The app never reads the key back, never shows it,
// never logs it and never puts it in the runner's environment or arguments.
// The only place it goes is Cursor's API, once, to check it before saving.

public enum CursorKey {
    /// The runner's Keychain service (tools/runner/src/lib.mjs, `KEYCHAIN_SERVICE`).
    public static let service = "warehaus-runner"
    /// One key per Mac (tools/runner/src/lib.mjs, `CURSOR_KEY_ACCOUNT`).
    public static let account = "cursor-api-key"
    public static let label = "Warehaus runner Cursor key"
    /// Cursor's API key info. A 2xx means Cursor accepts the key.
    public static let checkURL = URL(string: "https://api.cursor.com/v0/me")!

    /// The pasted key without surrounding space, or nil when it is empty or has space inside.
    public static func normalized(_ text: String) -> String? {
        let key = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty, key.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else { return nil }
        return key
    }
}

/// What Cursor said about a key the person pasted.
public enum CursorKeyCheck: Equatable, Sendable {
    case accepted
    case rejected
    case unreachable

    /// From the HTTP status of `CursorKey.checkURL`, or nil when no answer came.
    public static func from(status: Int?) -> CursorKeyCheck {
        guard let status else { return .unreachable }
        if (200..<300).contains(status) { return .accepted }
        if status == 401 || status == 403 { return .rejected }
        return .unreachable
    }
}

/// Where this Mac's Cursor key stands. Never holds the key.
public enum CursorKeyFact: Equatable, Sendable {
    case checking
    case notSet
    case set
    /// The entry field is open. `error` is the last attempt's problem.
    case entering(error: String?)
    /// Cursor is checking the pasted key.
    case verifying
    case removing
    /// The key is set, but Remove failed.
    case removeFailed

    public static let rejectedMessage = "Cursor rejected that key. Check it and paste it again."
    public static let unreachableMessage = "Couldn't reach Cursor to check the key. Try again."
    public static let notSavedMessage = "Cursor accepted the key, but the Keychain didn't save it. Try again."
    public static let emptyMessage = "Paste the whole key, with no spaces."
    public static let removeFailedMessage = "The key couldn't be removed from the Keychain. Try again."
}

/// The Cursor key row under the three steps.
public struct CursorKeyRow: Equatable, Sendable {
    public static let title = "Cursor key"
    public static let optional = "Optional"

    public enum Status: Equatable, Sendable {
        case working
        /// Not set: an Add key button.
        case notSet
        /// Set: Replace and Remove.
        case set
        /// The secure entry field with Check and save and Cancel, and the error under it.
        case entry(error: String?)
    }

    public var detail: String
    public var status: Status

    public init(detail: String, status: Status) {
        self.detail = detail
        self.status = status
    }

    public static func from(_ fact: CursorKeyFact) -> CursorKeyRow {
        switch fact {
        case .checking:
            return CursorKeyRow(detail: "Checking…", status: .working)
        case .notSet:
            return CursorKeyRow(detail: "Not set. Only Cursor builds need it. Kept in this Mac’s Keychain.", status: .notSet)
        case .set:
            return CursorKeyRow(detail: "Set. Kept in this Mac’s Keychain for Cursor builds.", status: .set)
        case let .entering(error):
            return CursorKeyRow(detail: "Paste your own Cursor API key. Cursor checks it before it is saved.", status: .entry(error: error))
        case .verifying:
            return CursorKeyRow(detail: "Checking the key with Cursor…", status: .working)
        case .removing:
            return CursorKeyRow(detail: "Removing…", status: .working)
        case .removeFailed:
            return CursorKeyRow(detail: CursorKeyFact.removeFailedMessage, status: .set)
        }
    }
}
