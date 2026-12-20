import Foundation

/// The Swift copy of `packages/native-bridge/index.mjs`. Same eight messages,
/// same rules, checked against the same `fixtures/messages.json`.
public enum NativeBridge {
    /// Bump only with a matching TypeScript change.
    public static let bridgeVersion = 1
    public static let portalLinkScheme = "warehaus"
    public static let maxAlerts = 20
    /// The WKWebView script message handler name the page posts to.
    public static let handlerName = "warehaus"
    /// The window CustomEvent name the shell dispatches into the page; `detail` is the message.
    public static let eventName = "warehaus:shell"
    /// Longest `reason` and `version` in a runner action result.
    public static let runnerReasonMax = 200
    public static let runnerVersionMax = 32

    /// A runner id as the runner and the Portal accept it (RUNNER_ID in index.mjs).
    public static func isRunnerId(_ value: String) -> Bool {
        value.range(of: #"^[a-z0-9][a-z0-9-]{1,39}$"#, options: .regularExpression) != nil
    }
}

public enum ShellCapability: String, Codable, CaseIterable, Sendable {
    case badge
    case notify
    case openExternal
    /// Takes `updateNow` and `restartRunner` from a staff page.
    case runnerControl
}

public enum AlertKind: String, Codable, Sendable {
    case ask
    case readyToShip
}

/// Why a blocked Ask's task stopped: its Blocked cause.
public enum AlertCause: String, Codable, Sendable {
    case needsInput = "needs_input"
    case failed
    case stalled
}

public struct AttentionAlert: Codable, Equatable, Sendable {
    public let id: String
    public let kind: AlertKind
    public let title: String
    /// A warehaus:// link. Hand it back to the page with `navigate`; never parse it here.
    public let url: String
    public let createdAt: Double
    /// Only on an `ask` alert for a Blocked task that carries a cause.
    public let cause: AlertCause?
}

/// What a staff page can ask the Mac app to do to its runner.
public enum RunnerAction: String, Codable, CaseIterable, Sendable {
    /// Check for a new Mac app and install it at the next safe moment.
    case updateNow
    /// The supervisor stops the runner and starts it again.
    case restartRunner
}

/// The shell's answer to a runner action.
public enum RunnerActionOutcome: Equatable, Sendable {
    /// updateNow: nothing newer.
    case upToDate
    /// updateNow: an update is on its way in and installs at the next safe moment.
    case updating(version: String?)
    /// restartRunner: stopped and started again.
    case restarted
    case failed(reason: String)
    /// Not taken, for example off a staff page.
    case refused(reason: String)

    var name: String {
        switch self {
        case .upToDate: return "upToDate"
        case .updating: return "updating"
        case .restarted: return "restarted"
        case .failed: return "failed"
        case .refused: return "refused"
        }
    }

    /// Whether `action` can end this way.
    public func fits(_ action: RunnerAction) -> Bool {
        switch (self, action) {
        case (.upToDate, .updateNow), (.updating, .updateNow), (.restarted, .restartRunner),
             (.failed, _), (.refused, _): return true
        default: return false
        }
    }
}

/// Messages the shell sends to the page.
public enum ShellMessage: Equatable, Sendable {
    /// `runnerId` is the runner this app supervises, when it has one.
    case hello(appVersion: String, capabilities: [ShellCapability], runnerId: String? = nil)
    case navigate(url: String)
    /// The answer to `updateNow` or `restartRunner`.
    case runnerActionResult(action: RunnerAction, outcome: RunnerActionOutcome)

    /// The JSON object to post into the page.
    public func jsonObject() -> [String: Any] {
        switch self {
        case let .hello(appVersion, capabilities, runnerId):
            var object: [String: Any] = [
                "type": "shell.hello",
                "bridgeVersion": NativeBridge.bridgeVersion,
                "platform": "macos",
                "appVersion": appVersion,
                "capabilities": capabilities.map(\.rawValue),
            ]
            if let runnerId { object["runnerId"] = runnerId }
            return object
        case let .navigate(url):
            return ["type": "navigate", "url": url]
        case let .runnerActionResult(action, outcome):
            var object: [String: Any] = ["type": "runnerActionResult", "action": action.rawValue, "outcome": outcome.name]
            switch outcome {
            case let .updating(version?): object["version"] = version
            case let .failed(reason), let .refused(reason): object["reason"] = reason
            default: break
            }
            return object
        }
    }
}

/// Messages the page sends to the shell.
public enum PageMessage: Equatable, Sendable {
    case attention(count: Int, alerts: [AttentionAlert])
    case openExternal(url: URL)
    /// A newer web Portal is live at `commit`. Reload on the next focus or
    /// when idle, never while the page says it is `typing` or has a modal open.
    case webUpdateReady(commit: String, typing: Bool, modalOpen: Bool)
    /// Check for a new Mac app now and install it at the next safe moment. Staff pages only.
    case updateNow
    /// Stop the runner and start it again. Staff pages only.
    case restartRunner
}

public struct BridgeRefusal: Error, Equatable, Sendable {
    public let reason: String
}

public enum BridgeDecoder {
    /// Reads a message the page posted. Anything off is refused with one plain reason.
    public static func decodePageMessage(_ value: Any) -> Result<PageMessage, BridgeRefusal> {
        guard let m = value as? [String: Any] else { return refuse("message must be an object") }
        switch m["type"] as? String {
        case "attention": return decodeAttention(m)
        case "openExternal": return decodeOpenExternal(m)
        case "webUpdateReady": return decodeWebUpdateReady(m)
        case "updateNow": return .success(.updateNow)
        case "restartRunner": return .success(.restartRunner)
        case "shell.hello", "navigate", "runnerActionResult":
            return refuse("\(m["type"]!) is not a page to shell message")
        default: return refuse("unknown message type")
        }
    }

    /// Reads a shell message back. The app only sends these; tests use it to
    /// prove the Swift copy refuses what the TypeScript copy refuses.
    public static func decodeShellMessage(_ value: Any) -> Result<ShellMessage, BridgeRefusal> {
        guard let m = value as? [String: Any] else { return refuse("message must be an object") }
        switch m["type"] as? String {
        case "shell.hello": return decodeHello(m)
        case "navigate":
            guard let url = m["url"] as? String, isPortalLink(url) else { return refuse("url must be a warehaus:// link") }
            return .success(.navigate(url: url))
        case "runnerActionResult": return decodeRunnerActionResult(m)
        case "attention", "openExternal", "webUpdateReady", "updateNow", "restartRunner":
            return refuse("\(m["type"]!) is not a shell to page message")
        default: return refuse("unknown message type")
        }
    }

    private static func decodeHello(_ m: [String: Any]) -> Result<ShellMessage, BridgeRefusal> {
        guard let version = wholeNumber(m["bridgeVersion"]), version == NativeBridge.bridgeVersion else {
            return refuse("bridgeVersion must be \(NativeBridge.bridgeVersion)")
        }
        guard m["platform"] as? String == "macos" else { return refuse("platform must be macos") }
        guard let appVersion = m["appVersion"] as? String,
              appVersion.range(of: #"^\d{1,3}\.\d{1,3}\.\d{1,4}$"#, options: .regularExpression) != nil
        else { return refuse("appVersion must look like 1.4.0") }
        guard let raw = m["capabilities"] as? [Any] else { return refuse("capabilities must be a list") }
        var capabilities: [ShellCapability] = []
        for item in raw {
            guard let name = item as? String, let capability = ShellCapability(rawValue: name) else {
                return refuse("capabilities must be from badge, notify, openExternal, runnerControl")
            }
            if !capabilities.contains(capability) { capabilities.append(capability) }
        }
        var runnerId: String?
        if let raw = m["runnerId"] {
            guard let id = raw as? String, NativeBridge.isRunnerId(id) else {
                return refuse("runnerId must be a runner id like peter-mac")
            }
            runnerId = id
        }
        return .success(.hello(appVersion: appVersion, capabilities: capabilities, runnerId: runnerId))
    }

    private static func decodeAttention(_ m: [String: Any]) -> Result<PageMessage, BridgeRefusal> {
        guard let count = wholeNumber(m["count"]), count >= 0 else { return refuse("count must be a whole number from 0") }
        guard let raw = m["alerts"] as? [Any], raw.count <= NativeBridge.maxAlerts else {
            return refuse("alerts must be a list of at most \(NativeBridge.maxAlerts)")
        }
        var alerts: [AttentionAlert] = []
        for item in raw {
            guard let a = item as? [String: Any],
                  let id = a["id"] as? String, !id.trimmingCharacters(in: .whitespaces).isEmpty,
                  let title = a["title"] as? String, !title.trimmingCharacters(in: .whitespaces).isEmpty,
                  let kindName = a["kind"] as? String, let kind = AlertKind(rawValue: kindName),
                  let url = a["url"] as? String, isPortalLink(url),
                  let createdAt = number(a["createdAt"])
            else { return refuse(alertRefusal) }
            var cause: AlertCause?
            if let rawCause = a["cause"], !(rawCause is NSNull) {
                guard kind == .ask, let name = rawCause as? String, let known = AlertCause(rawValue: name) else {
                    return refuse(alertRefusal)
                }
                cause = known
            }
            alerts.append(AttentionAlert(id: id, kind: kind, title: title, url: url, createdAt: createdAt, cause: cause))
        }
        return .success(.attention(count: count, alerts: alerts))
    }

    private static let alertRefusal =
        "each alert needs an id, a known kind, a title, a warehaus:// url and createdAt, and a known cause if it has one"

    private static func decodeOpenExternal(_ m: [String: Any]) -> Result<PageMessage, BridgeRefusal> {
        guard let text = m["url"] as? String, let url = URL(string: text), url.scheme == "https", url.host != nil else {
            return refuse("url must be an https link")
        }
        return .success(.openExternal(url: url))
    }

    private static func decodeWebUpdateReady(_ m: [String: Any]) -> Result<PageMessage, BridgeRefusal> {
        guard let commit = m["commit"] as? String,
              commit.range(of: "^[0-9a-f]{40}$", options: .regularExpression) != nil
        else { return refuse("commit must be a 40 character commit sha") }
        guard let typing = bool(m["typing"]), let modalOpen = bool(m["modalOpen"]) else {
            return refuse("typing and modalOpen must be true or false")
        }
        return .success(.webUpdateReady(commit: commit, typing: typing, modalOpen: modalOpen))
    }

    private static func decodeRunnerActionResult(_ m: [String: Any]) -> Result<ShellMessage, BridgeRefusal> {
        guard let name = m["action"] as? String, let action = RunnerAction(rawValue: name) else {
            return refuse("action must be from updateNow, restartRunner")
        }
        let outcome: RunnerActionOutcome
        switch m["outcome"] as? String {
        case "upToDate": outcome = .upToDate
        case "restarted": outcome = .restarted
        case "updating":
            if let raw = m["version"], !(raw is NSNull) {
                guard let version = shortText(raw, max: NativeBridge.runnerVersionMax) else {
                    return refuse("version must be text of at most \(NativeBridge.runnerVersionMax) characters")
                }
                outcome = .updating(version: version)
            } else {
                outcome = .updating(version: nil)
            }
        case let kind? where kind == "failed" || kind == "refused":
            guard let reason = shortText(m["reason"], max: NativeBridge.runnerReasonMax) else {
                return refuse("\(kind) needs a reason of at most \(NativeBridge.runnerReasonMax) characters")
            }
            outcome = kind == "failed" ? .failed(reason: reason) : .refused(reason: reason)
        default: return refuse("unknown outcome")
        }
        guard outcome.fits(action) else { return refuse("outcome \(outcome.name) does not fit \(action.rawValue)") }
        return .success(.runnerActionResult(action: action, outcome: outcome))
    }

    /// Non-blank text of at most `max` characters (UTF-16, as JavaScript counts).
    private static func shortText(_ value: Any?, max: Int) -> String? {
        guard let text = value as? String, !text.trimmingCharacters(in: .whitespaces).isEmpty, text.utf16.count <= max else { return nil }
        return text
    }

    /// JSON booleans arrive as NSNumber backed by CFBoolean; plain numbers are refused.
    private static func bool(_ value: Any?) -> Bool? {
        guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }

    private static func isPortalLink(_ text: String) -> Bool {
        URL(string: text)?.scheme == NativeBridge.portalLinkScheme
    }

    /// JSON numbers arrive as NSNumber; booleans are NSNumber too, so refuse them.
    private static func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    private static func wholeNumber(_ value: Any?) -> Int? {
        guard let d = number(value), d.rounded() == d, abs(d) < Double(Int.max) else { return nil }
        return Int(d)
    }

    private static func refuse<T>(_ reason: String) -> Result<T, BridgeRefusal> {
        .failure(BridgeRefusal(reason: reason))
    }
}
