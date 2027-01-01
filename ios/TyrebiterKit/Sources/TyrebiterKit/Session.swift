import Foundation
#if canImport(Security)
import Security
#endif

/// A member's session, as the API gives an app (the website's are cookies the page never sees): the short-lived access
/// token sent with each call, and the refresh token that gets a new one.
public struct Tokens: Codable, Sendable, Equatable {
    public var access: String
    public var refresh: String
    /// When the access token runs out (seconds since 1970), when the API says.
    public var expiresAt: Int64?
    /// It's tied to this device's own key (DeviceSigner): the API ends it if it's ever carried on without that key's proof.
    public var tied: Bool?

    public init(access: String, refresh: String, expiresAt: Int64? = nil, tied: Bool? = nil) {
        self.access = access
        self.refresh = refresh
        self.expiresAt = expiresAt
        self.tied = tied
    }

    enum CodingKeys: String, CodingKey { case access = "access_token", refresh = "refresh_token", expiresAt = "expires_at", tied }

    /// Whose they are: the member's id, as the access token says it (its `sub`), or nil when it can't be read. The API checks the
    /// token itself; here it only keeps what one member left on this device apart from another's.
    public var member: String? {
        let parts = access.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return nil }
        var claims = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        claims += String(repeating: "=", count: (4 - claims.count % 4) % 4)
        return Data(base64Encoded: claims).flatMap { try? JSONDecoder().decode(JSON.self, from: $0) }?["sub"]?.string
    }
}

/// Where the session is kept between launches: the Keychain on an iPhone, memory in the tests.
public protocol TokenStore: Sendable {
    func load() -> Tokens?
    func save(_ tokens: Tokens?)
}

/// Kept in memory only (the tests, and previews).
public final class MemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: Tokens?

    public init(_ tokens: Tokens? = nil) { self.tokens = tokens }

    public func load() -> Tokens? { lock.withLock { tokens } }

    public func save(_ tokens: Tokens?) { lock.withLock { self.tokens = tokens } }
}

#if canImport(Security)
/// The iPhone's Keychain: readable once the phone has been unlocked after it starts, never copied to another phone or
/// into a backup, and gone when the app is deleted.
public struct KeychainTokenStore: TokenStore {
    private let service: String

    public init(service: String = "au.com.tyrebiter.app.session") { self.service = service }

    private var base: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "member"]
    }

    public func load() -> Tokens? {
        var query = base
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Tokens.self, from: data)
    }

    public func save(_ tokens: Tokens?) {
        SecItemDelete(base as CFDictionary)
        guard let tokens, let data = try? JSONEncoder().encode(tokens) else { return }
        var add = base
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }
}
#endif

/// What asking for a new access token came to.
public enum RefreshAnswer: Sendable, Equatable {
    case fresh(Tokens)
    /// The refresh token's no good any more (signed out elsewhere, or too long ago): signed out here too.
    case signedOut
    /// The API couldn't be reached, or was too busy: still signed in, try again later.
    case offline
}

/// The member's session in the app: kept in the store, sent with each member's call, and refreshed once when the API
/// says the access token has run out, however many calls found that out at the same moment.
public actor Auth {
    private let store: any TokenStore
    private var tokens: Tokens?
    private var refreshing: Task<RefreshAnswer, Never>?

    public init(store: any TokenStore) {
        self.store = store
        tokens = store.load()
    }

    public var current: Tokens? { tokens }
    public var signedIn: Bool { tokens != nil }
    public var access: String? { tokens?.access }

    public func set(_ tokens: Tokens?) {
        self.tokens = tokens
        store.save(tokens)
    }

    /// A new access token after `failed` was refused. If another call has already got one, that's it; if one is being
    /// fetched, wait for it; otherwise fetch it once. Signed out when the API says the refresh token's no good.
    public func refresh(failed: String?, using fetch: @escaping @Sendable (String) async -> RefreshAnswer) async -> RefreshAnswer {
        if let t = tokens, t.access != failed { return .fresh(t) }
        if let task = refreshing { return await task.value }
        guard let refresh = tokens?.refresh else { return .signedOut }
        let task = Task { await fetch(refresh) }
        refreshing = task
        let answer = await task.value
        refreshing = nil
        switch answer {
        case let .fresh(t): set(t)
        case .signedOut: set(nil)
        case .offline: break
        }
        return answer
    }
}
