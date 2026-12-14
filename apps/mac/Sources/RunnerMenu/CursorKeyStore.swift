import Foundation
import RunnerSupervisor
import Security

/// This Mac's Cursor key in the login Keychain, written with the Security
/// framework so the key is never a command argument. The entry sits under the
/// runner's service (`warehaus-runner`, account `cursor-api-key`). Its access
/// list trusts this app and `/usr/bin/security`, which is how the runner reads
/// it at the start of each Cursor build without a Keychain prompt.
///
/// The app never reads the key back: `exists()` asks for attributes only.
enum CursorKeyStore {
    private static var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: CursorKey.service,
            kSecAttrAccount as String: CursorKey.account,
        ]
    }

    static func exists() -> Bool {
        var query = baseQuery
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnAttributes as String] = true
        return SecItemCopyMatching(query as CFDictionary, nil) == errSecSuccess
    }

    /// Replaces any old key with this one. True when saved.
    static func save(_ key: String) -> Bool {
        guard remove() else { return false }
        var item = baseQuery
        item[kSecAttrLabel as String] = CursorKey.label
        item[kSecValueData as String] = Data(key.utf8)
        if let access = runnerAccess() { item[kSecAttrAccess as String] = access }
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    /// True when the key is gone, including when there was none.
    static func remove() -> Bool {
        let status = SecItemDelete(baseQuery as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }

    /// This app and `/usr/bin/security`, so the runner reads the key with no prompt.
    private static func runnerAccess() -> SecAccess? {
        var trusted: [SecTrustedApplication] = []
        var app: SecTrustedApplication?
        if SecTrustedApplicationCreateFromPath(nil, &app) == errSecSuccess, let app { trusted.append(app) }
        var security: SecTrustedApplication?
        if SecTrustedApplicationCreateFromPath("/usr/bin/security", &security) == errSecSuccess, let security { trusted.append(security) }
        var access: SecAccess?
        guard SecAccessCreate(CursorKey.label as CFString, trusted as CFArray, &access) == errSecSuccess else { return nil }
        return access
    }
}
