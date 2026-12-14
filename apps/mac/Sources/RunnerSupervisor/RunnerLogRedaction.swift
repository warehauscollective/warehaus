import Foundation

/// How one runner output line goes to the unified log. Pairing codes never
/// reach it in readable form, and other free text is private by default, so
/// only the supervisor's own state lines stay readable in a sysdiagnose.
public enum RunnerLogLine: Equatable, Sendable {
    /// Safe to log with `privacy: .public`.
    case publicText(String)
    /// Logged with `privacy: .private`: shown only on the Mac that wrote it.
    case privateText(String)

    /// What a line carrying a pairing code is logged as, in place of the line.
    public static let pairingCodeHidden = "[runner line hidden: pairing code]"

    /// What a line that looks like it carries a key or bearer token is logged as.
    /// The runner never prints the Cursor key; this is the app's own guard.
    public static let keyHidden = "[runner line hidden: key]"

    public init(_ line: String) {
        if Self.carriesKey(line) {
            self = .publicText(Self.keyHidden)
        } else if Self.carriesPairingCode(line) {
            self = .publicText(Self.pairingCodeHidden)
        } else if line.hasPrefix(RunnerEvent.prefix) {
            self = .publicText(line)
        } else {
            self = .privateText(line)
        }
    }

    /// A Cursor API key (`key_` and a long run of letters and digits) or a bearer token.
    static func carriesKey(_ line: String) -> Bool {
        if line.range(of: #"key_[A-Za-z0-9]{20,}"#, options: .regularExpression) != nil { return true }
        return line.range(of: #"Bearer\s+\S{12,}"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// A `@@warehaus` pairing line or one with a `code` field, a human
    /// "Pairing code: …" line, or any text holding a code shaped like K7QM-4XPA.
    static func carriesPairingCode(_ line: String) -> Bool {
        if line.hasPrefix(RunnerEvent.prefix) {
            let json = line.dropFirst(RunnerEvent.prefix.count)
            if json.contains("\"code\"") { return true }
            if json.range(of: #""type"\s*:\s*"pairing""#, options: .regularExpression) != nil { return true }
        }
        if line.range(of: "pairing code", options: .caseInsensitive) != nil { return true }
        return line.range(of: #"\b[A-Z0-9]{4}-[A-Z0-9]{4}\b"#, options: .regularExpression) != nil
    }
}
