import Foundation
#if canImport(Security)
import Security
#endif

/// A login's second step, as the API asks for it ({ check: { ticket, methods, to } }): our own sign-in, once a member has
/// added one (a passkey, an authenticator app, text codes), or an emailed code for a phone it hasn't seen before.
public struct SecondStepCheck: Decodable, Sendable, Equatable {
    public var ticket: String
    /// "passkey", "totp", "sms" or "email", then "recovery": the order to offer them in.
    public var methods: [String]
    /// Where a code went ("r•••@gmail.com", "•••• ••• 678"), when one was sent at login.
    public var to: String?

    public init(ticket: String, methods: [String], to: String? = nil) {
        self.ticket = ticket
        self.methods = methods
        self.to = to
    }

    enum CodingKeys: String, CodingKey { case ticket, methods, to }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ticket = c.or(.ticket, "")
        methods = c.or(.methods, [])
        to = c.maybe(.to)
    }

    /// The ways this phone can do, in the API's order: a passkey only where the phone has them.
    public func usable(passkeys: Bool) -> [String] { methods.filter { $0 != "passkey" || passkeys } }
}

/// A code sent again (where it went), or a passkey's challenge for this login (the options for the phone's prompt).
public struct CheckSent: Decodable, Sendable, Equatable {
    public var to: String?
    public var options: JSON?
}

/// A passkey's ceremony begun: its ticket, and the options for the phone's passkey prompt.
public struct PasskeyStart: Decodable, Sendable, Equatable {
    public var ticket: String
    public var options: JSON
}

/// A second step the member has added (GET /api/auth/security).
public struct SecurityFactor: Decodable, Sendable, Equatable, Identifiable {
    public var id: String
    /// "passkey", "totp" or "sms".
    public var kind: String
    public var name: String
    public var verified: Bool
    public var created: String
    public var used: String?
    /// A text code's mobile, as a hint ("•••• ••• 678").
    public var phone: String?

    enum CodingKeys: String, CodingKey { case id, kind, name, verified, created, used, phone }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        kind = c.or(.kind, "")
        name = c.or(.name, "")
        verified = c.or(.verified, false)
        created = c.or(.created, "")
        used = c.maybe(.used)
        phone = c.maybe(.phone)
    }
}

/// Log-in and security: the member's second steps, the recovery codes left, and whether changes are open (the emailed
/// code entered in the last 15 minutes).
public struct SecurityPage: Decodable, Sendable, Equatable {
    public var factors: [SecurityFactor]
    public var recoveryLeft: Int
    public var admin: Bool
    public var manage: Bool
    public var email: String

    enum CodingKeys: String, CodingKey { case factors, recoveryLeft, admin, manage, email }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        factors = c.or(.factors, [])
        recoveryLeft = c.or(.recoveryLeft, 0)
        admin = c.or(.admin, false)
        manage = c.or(.manage, false)
        email = c.or(.email, "")
    }

    /// The steps that work (one being added isn't one yet).
    public var steps: [SecurityFactor] { factors.filter(\.verified) }

    public func has(_ kind: String) -> Bool { steps.contains { $0.kind == kind } }
}

/// A new email: Supabase's sign-in emails links ({ message }); ours emails the new address a code ({ code: true }).
public struct EmailChange: Decodable, Sendable, Equatable {
    public var message: String?
    /// A code went to the new address: it's entered next (confirmEmail).
    public var code: Bool

    enum CodingKeys: String, CodingKey { case message, code }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        message = c.maybe(.message)
        code = c.or(.code, false)
    }
}

/// Our own sign-in's calls (src/lib's words; the API's Endpoints/AuthEndpoints.Own.cs). Each answers 404 while
/// Supabase signs members in.
extension TyrebiterAPI {
    // MARK: logging in

    /// The emailed code again, a text code (where it went comes back), or a passkey's challenge for this login.
    public func checkSend(ticket: String, method: String) async throws -> CheckSent {
        try decode(CheckSent.self, try await call("POST", "/api/auth/check/send", body: ["ticket": .string(ticket), "method": .string(method)]))
    }

    /// The second step with a code (an authenticator app's, a text, an email, or a recovery code): logged in, or a
    /// forgotten password's reset carries on (`reset`).
    public func check(ticket: String, method: String, code: String) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/check", body: ["ticket": .string(ticket), "method": .string(method), "code": .string(code)]))
    }

    /// The second step with a passkey: what the phone's passkey signed.
    public func check(ticket: String, passkey credential: JSON) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/check", body: ["ticket": .string(ticket), "method": "passkey", "credential": credential]))
    }

    /// Logging in with a passkey alone: the challenge first.
    public func passkeyOptions() async throws -> PasskeyStart {
        try decode(PasskeyStart.self, try await call("POST", "/api/auth/passkey/options", body: [:]))
    }

    public func passkeyLogIn(ticket: String, credential: JSON) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/passkey", body: ["ticket": .string(ticket), "credential": credential]))
    }

    // MARK: Log-in and security

    public func security() async throws -> SecurityPage { try decode(SecurityPage.self, try await call("GET", "/api/auth/security")) }

    private func security(_ op: String, _ extra: [String: JSON] = [:]) async throws -> Data {
        var body = extra
        body["op"] = .string(op)
        return try await call("POST", "/api/auth/security", body: .object(body))
    }

    private struct Codes: Decodable { var recoveryCodes: [String]? }

    /// The code that opens changes for 15 minutes, emailed: what the API said.
    public func securityCode() async throws -> String { said(try await security("code")) ?? "" }

    public func securityConfirm(code: String) async throws { _ = try await security("confirm", ["code": .string(code)]) }

    /// Text codes to the checked mobile: the first code sent (where it went comes back).
    public func smsStart() async throws -> String {
        struct To: Decodable { var to: String? }
        return try decode(To.self, try await security("sms-start")).to ?? ""
    }

    /// The text code: text codes added. The first second step comes with ten recovery codes, shown once.
    public func smsVerify(code: String) async throws -> [String] {
        try decode(Codes.self, try await security("sms-verify", ["code": .string(code)])).recoveryCodes ?? []
    }

    /// A new passkey: the options for the phone to make it.
    public func passkeyAddStart() async throws -> PasskeyStart { try decode(PasskeyStart.self, try await security("passkey-start")) }

    /// The passkey the phone made, kept: recovery codes when it's the first second step.
    public func passkeyAddFinish(ticket: String, credential: JSON, name: String) async throws -> [String] {
        try decode(Codes.self, try await security("passkey-finish", ["ticket": .string(ticket), "credential": credential, "name": .string(name)])).recoveryCodes ?? []
    }

    public func removeFactor(_ id: String) async throws { _ = try await security("remove", ["factorId": .string(id)]) }

    /// Ten new recovery codes (the old ones stop working).
    public func newRecoveryCodes() async throws -> [String] { try decode(Codes.self, try await security("recovery-new")).recoveryCodes ?? [] }

    /// The code sent to a new email address: the email changed.
    public func confirmEmail(code: String) async throws -> String {
        said(try await call("POST", "/api/auth/email/verify", body: ["code": .string(code)])) ?? ""
    }
}

/// Log-in and security's lines, as the website's (src/lib/authWords.ts: stepName(), stepLine(), securityDate()).
public enum SecurityLines {
    private static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    /// "19 December 2026": Brisbane's day, fixed month names (never the phone's).
    public static func date(_ iso: String?) -> String {
        guard let at = Words.instant(iso), let tz = TimeZone(identifier: "Australia/Brisbane") else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let c = cal.dateComponents([.day, .month, .year], from: at)
        return "\(c.day ?? 1) \(months[((c.month ?? 1) - 1) % 12]) \(c.year ?? 0)"
    }

    /// "A passkey: Chrome on Mac", "An authenticator app", "Text message codes: •••• ••• 678".
    public static func name(_ kind: String, name: String?, phone: String?, labels: [String: String]) -> String {
        let passkey = labels["methodPasskey"] ?? "", sms = labels["methodSms"] ?? ""
        switch kind {
        case "passkey": return name.map { !$0.isEmpty && $0 != passkey ? "\(passkey): \($0)" : passkey } ?? passkey
        case "totp": return labels["methodTotp"] ?? ""
        default: return phone.map { "\(sms): \($0)" } ?? sms
        }
    }

    /// "Added 19 December 2026 · Last used 20 December 2026".
    public static func line(created: String, used: String?, words: [String: String]) -> String {
        let added = Words.fill(words["added"] ?? "", ["date": date(created)])
        guard let used, !used.isEmpty else { return added }
        return "\(added) · \(Words.fill(words["used"] ?? "", ["date": date(used)]))"
    }
}

/// Passkeys between the API's JSON (WebAuthn's own, bytes as base64url) and the phone's passkey calls, which take and
/// give bytes: what to ask the phone for, and what it signed, as the API reads it.
public enum PasskeyJSON {
    /// What the phone's prompt needs to sign a challenge: the site, the challenge, and the passkeys it may use (none:
    /// any of this site's, for logging in with a passkey alone).
    public struct Request: Sendable, Equatable {
        public var site: String
        public var challenge: Data
        public var allowed: [Data]
    }

    /// What the phone needs to make a passkey: the site, the challenge, the member it's for, and the passkeys they
    /// already have here (not made twice).
    public struct Creation: Sendable, Equatable {
        public var site: String
        public var challenge: Data
        public var userId: Data
        public var userName: String
        public var excluded: [Data]
    }

    public static func bytes(_ text: String?) -> Data? {
        guard var s = text, !s.isEmpty else { return nil }
        s = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        s += String(repeating: "=", count: (4 - s.count % 4) % 4)
        return Data(base64Encoded: s)
    }

    public static func text(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func ids(_ list: JSON?) -> [Data] {
        guard case let .array(items)? = list else { return [] }
        return items.compactMap { bytes($0["id"]?.string) }
    }

    /// The API's options to sign a challenge; nil when they're not readable. The site is the API's (`rpId`), else ours.
    public static func request(_ options: JSON, site fallback: String) -> Request? {
        guard let challenge = bytes(options["challenge"]?.string) else { return nil }
        return Request(site: options["rpId"]?.string ?? fallback, challenge: challenge, allowed: ids(options["allowCredentials"]))
    }

    /// The API's options to make a passkey; nil when they're not readable.
    public static func creation(_ options: JSON, site fallback: String) -> Creation? {
        guard let challenge = bytes(options["challenge"]?.string), let user = bytes(options["user"]?["id"]?.string) else { return nil }
        return Creation(site: options["rp"]?["id"]?.string ?? fallback, challenge: challenge, userId: user,
                        userName: options["user"]?["name"]?.string ?? "", excluded: ids(options["excludeCredentials"]))
    }

    /// What the phone's passkey signed, as the API reads it (the browser's PublicKeyCredential.toJSON()).
    public static func assertion(id: Data, clientData: Data, authenticatorData: Data, signature: Data, userHandle: Data?) -> JSON {
        var response: [String: JSON] = ["clientDataJSON": .string(text(clientData)), "authenticatorData": .string(text(authenticatorData)), "signature": .string(text(signature))]
        if let userHandle { response["userHandle"] = .string(text(userHandle)) }
        return ["id": .string(text(id)), "rawId": .string(text(id)), "type": "public-key", "clientExtensionResults": [:], "authenticatorAttachment": "platform", "response": .object(response)]
    }

    /// A passkey the phone made, as the API reads it.
    public static func registration(id: Data, clientData: Data, attestationObject: Data) -> JSON {
        ["id": .string(text(id)), "rawId": .string(text(id)), "type": "public-key", "clientExtensionResults": [:], "authenticatorAttachment": "platform",
         "response": ["clientDataJSON": .string(text(clientData)), "attestationObject": .string(text(attestationObject)), "transports": ["internal", "hybrid"]]]
    }
}

/// This phone's key for our own sign-in (sent as X-Device on /api/auth calls): made once, so a login from a phone the
/// member has used before isn't asked for an emailed code. The API keeps only its hash.
public enum DeviceKey {
    /// 32 random bytes, as base64url (43 characters).
    public static func make() -> String {
        var g = SystemRandomNumberGenerator()
        return PasskeyJSON.text(Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &g) }))
    }

    #if canImport(Security)
    /// The Keychain's, made the first time: never copied to another phone or into a backup.
    public static func keychain(service: String = "au.com.tyrebiter.app.device") -> String {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "device"]
        var query = base
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data, let key = String(data: data, encoding: .utf8), key.count >= 32 {
            return key
        }
        let key = make()
        var add = base
        add[kSecValueData as String] = Data(key.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemDelete(base as CFDictionary)
        SecItemAdd(add as CFDictionary, nil)
        return key
    }
    #endif
}
