import Foundation
#if canImport(Security)
import Security
#endif

/// A login's second step, as the API asks for it ({ check: { ticket, methods, to, channel, channels } }): our own
/// sign-in, once a member has added one (a passkey, an authenticator app, codes to their mobile by WhatsApp or text
/// message), or an emailed code for a phone it hasn't seen before.
public struct SecondStepCheck: Decodable, Sendable, Equatable {
    public var ticket: String
    /// "passkey", "totp", "sms" or "email", then "recovery": the order to offer them in (the one they chose first).
    public var methods: [String]
    /// Where a code went ("r•••@gmail.com", "•••• ••• 678"), when one was sent at login.
    public var to: String?
    /// Which way a code to their mobile went ("whatsapp" or "sms"), when one was sent at login.
    public var channel: String?
    /// The ways a code to their mobile can go, theirs first (both while WhatsApp is on, else "sms").
    public var channels: [String]
    /// No code went as they logged in, and why (whoever sends them isn't answering us).
    public var trouble: String?

    public init(ticket: String, methods: [String], to: String? = nil, channel: String? = nil, channels: [String] = [], trouble: String? = nil) {
        self.ticket = ticket
        self.methods = methods
        self.to = to
        self.channel = channel
        self.channels = channels
        self.trouble = trouble
    }

    enum CodingKeys: String, CodingKey { case ticket, methods, to, channel, channels, trouble }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ticket = c.or(.ticket, "")
        methods = c.or(.methods, [])
        to = c.maybe(.to)
        channel = c.maybe(.channel)
        channels = c.or(.channels, [])
        trouble = c.maybe(.trouble)
    }

    /// The ways this phone can do, in the API's order: a passkey only where the phone has them.
    public func usable(passkeys: Bool) -> [String] { methods.filter { $0 != "passkey" || passkeys } }

    /// The way the member chose for their codes.
    public var mine: String { channels.first ?? "sms" }

    /// The other way a code to their mobile can go from `now` (theirs when nil), while both are on offer.
    public func other(than now: String?) -> String? { SecurityLines.other(channels, now) }
}

/// A code sent again (where it went, and which way a code to their mobile went), or a passkey's challenge for this
/// login (the options for the phone's prompt).
public struct CheckSent: Decodable, Sendable, Equatable {
    public var to: String?
    public var channel: String?
    public var options: JSON?
}

/// The first code of codes being added to their mobile: where it went and which way.
public struct CodeSent: Decodable, Sendable, Equatable {
    public var to: String
    public var channel: String

    public init(to: String, channel: String) {
        self.to = to
        self.channel = channel
    }

    enum CodingKeys: String, CodingKey { case to, channel }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        to = c.or(.to, "")
        channel = c.or(.channel, "sms")
    }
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
    /// A code's mobile, as a hint ("•••• ••• 678").
    public var phone: String?
    /// Which way a code to their mobile goes: "whatsapp" or "sms".
    public var channel: String?
    /// Whether that's still the checked mobile on their account (nil: not a code to their mobile).
    public var current: Bool?

    enum CodingKeys: String, CodingKey { case id, kind, name, verified, created, used, phone, channel, current }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        kind = c.or(.kind, "")
        name = c.or(.name, "")
        verified = c.or(.verified, false)
        created = c.or(.created, "")
        used = c.maybe(.used)
        phone = c.maybe(.phone)
        channel = c.maybe(.channel)
        current = c.maybe(.current)
    }
}

/// Somewhere they're logged in.
public struct SecurityWhere: Decodable, Sendable, Equatable, Identifiable {
    public var id: String
    public var device: String
    /// The state it's in ("QLD"), or "overseas", when that's known.
    public var place: String?
    public var began: String
    public var seen: String
    /// This one.
    public var here: Bool

    enum CodingKeys: String, CodingKey { case id, device, place, began, seen, here }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        device = c.or(.device, "")
        place = c.maybe(.place)
        began = c.or(.began, "")
        seen = c.or(.seen, "")
        here = c.or(.here, false)
    }
}

/// Something that's been changed about how they log in, or where their money goes.
public struct SecurityChange: Decodable, Sendable, Equatable {
    public var kind: String
    public var what: String
    public var device: String
    public var place: String?
    public var at: String

    enum CodingKeys: String, CodingKey { case kind, what, device, place, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.or(.kind, "")
        what = c.or(.what, "")
        device = c.or(.device, "")
        place = c.maybe(.place)
        at = c.or(.at, "")
    }
}

/// Log-in and security: the member's second steps, the step asked for first, the recovery codes left, whether codes can go by
/// WhatsApp, everywhere they're logged in and what's been changed lately (migration 181).
public struct SecurityPage: Decodable, Sendable, Equatable {
    public var factors: [SecurityFactor]
    public var recoveryLeft: Int
    public var admin: Bool
    public var email: String
    /// The step asked for first when they log in (their choice, else the strongest they have).
    public var first: String?
    /// Codes can go by WhatsApp here (else only by text message).
    public var whatsApp: Bool
    public var sessions: [SecurityWhere]
    public var changes: [SecurityChange]

    enum CodingKeys: String, CodingKey { case factors, recoveryLeft, admin, email, first, whatsApp, sessions, changes }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        factors = c.or(.factors, [])
        recoveryLeft = c.or(.recoveryLeft, 0)
        admin = c.or(.admin, false)
        email = c.or(.email, "")
        first = c.maybe(.first)
        whatsApp = c.or(.whatsApp, false)
        sessions = c.or(.sessions, [])
        changes = c.or(.changes, [])
    }

    /// The steps that work (one being added isn't one yet).
    public var steps: [SecurityFactor] { factors.filter(\.verified) }

    public func has(_ kind: String) -> Bool { steps.contains { $0.kind == kind } }

    /// How many kinds of second step they have: with more than one, they choose which is asked for first.
    public var kinds: Int { Set(steps.map(\.kind)).count }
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

    /// The emailed code again, a code to their mobile (the way given, else the last way, else theirs: where and which way
    /// it went come back), or a passkey's challenge for this login.
    public func checkSend(ticket: String, method: String, channel: String? = nil) async throws -> CheckSent {
        var body: [String: JSON] = ["ticket": .string(ticket), "method": .string(method)]
        if let channel { body["channel"] = .string(channel) }
        return try decode(CheckSent.self, try await call("POST", "/api/auth/check/send", body: .object(body)))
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

    /// Showing it's them again, before something that matters is changed (the API said "fresh"): nil when they have in the last
    /// quarter of an hour, else the check to make, with a code on its way when that's the first of their ways. check() finishes it.
    public func freshCheck() async throws -> SecondStepCheck? {
        struct Answer: Decodable { var check: SecondStepCheck? }
        return try decode(Answer.self, try await call("POST", "/api/auth/fresh", body: [:])).check
    }

    public func security() async throws -> SecurityPage { try decode(SecurityPage.self, try await call("GET", "/api/auth/security")) }

    private func security(_ op: String, _ extra: [String: JSON] = [:]) async throws -> Data {
        var body = extra
        body["op"] = .string(op)
        return try await call("POST", "/api/auth/security", body: .object(body))
    }

    private struct Codes: Decodable { var recoveryCodes: [String]? }

    /// Logged out on one of their devices (that one can do nothing more from this moment), or on every one but this: what the API said.
    public func logOutThere(_ id: String?) async throws -> String {
        let answer: Data
        if let id { answer = try await security("end", ["id": .string(id)]) } else { answer = try await security("end-rest") }
        return said(answer) ?? ""
    }

    /// Codes to the checked mobile, by WhatsApp or text message (again: the other way, or their new mobile): the first
    /// code sent (where and which way it went come back).
    public func smsStart(channel: String) async throws -> CodeSent {
        try decode(CodeSent.self, try await security("sms-start", ["channel": .string(channel)]))
    }

    /// The code that came, the way it was asked for: codes added, or the ones they had now going this way or to this
    /// mobile. The first second step comes with ten recovery codes, shown once.
    public func smsVerify(code: String, channel: String) async throws -> [String] {
        try decode(Codes.self, try await security("sms-verify", ["code": .string(code), "channel": .string(channel)])).recoveryCodes ?? []
    }

    /// The step asked for first when they log in (the reference site's "Set as default authentication method").
    public func setFirst(kind: String) async throws { _ = try await security("first", ["kind": .string(kind)]) }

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

    /// "A passkey: Chrome on Mac", "An authenticator app", "A code by WhatsApp: •••• ••• 678".
    public static func name(_ kind: String, name: String?, phone: String?, channel: String? = nil, labels: [String: String]) -> String {
        let passkey = labels["methodPasskey"] ?? "", sms = labels[channel == "whatsapp" ? "methodWhatsApp" : "methodSms"] ?? ""
        switch kind {
        case "passkey": return name.map { !$0.isEmpty && $0 != passkey ? "\(passkey): \($0)" : passkey } ?? passkey
        case "totp": return labels["methodTotp"] ?? ""
        default: return phone.map { "\(sms): \($0)" } ?? sms
        }
    }

    /// The other way a code to their mobile can go from `now` (the first when nil), when both are on offer (otherChannel()).
    public static func other(_ channels: [String], _ now: String?) -> String? {
        let here = now ?? channels.first
        return channels.first { $0 != here }
    }

    /// "Added 19 December 2026 · Last used 20 December 2026".
    public static func line(created: String, used: String?, words: [String: String]) -> String {
        let added = Words.fill(words["added"] ?? "", ["date": date(created)])
        guard let used, !used.isEmpty else { return added }
        return "\(added) · \(Words.fill(words["used"] ?? "", ["date": date(used)]))"
    }
}

extension SecurityLines {
    /// " on Chrome on Mac, in Queensland": where something was done, and nothing we can't say (doneWhere()).
    static func whereDone(_ device: String?, _ place: String?, places: [String: String]) -> String {
        let on = device.map { !$0.isEmpty && $0 != "a new device" ? " on \($0)" : "" } ?? ""
        let at = place == "overseas" ? "outside Australia" : place.flatMap { places[$0] }.map { "in \($0)" } ?? ""
        return at.isEmpty ? on : "\(on)\(on.isEmpty ? "" : ",") \(at)"
    }

    /// "Second step added: A passkey" (changeTitle()).
    public static func changeTitle(_ kind: String, _ what: String, changes: [String: String]) -> String {
        Words.fill(changes[kind] ?? changes["software"] ?? "", ["what": what])
    }

    /// "Yesterday, 4:05 pm on Chrome on Mac, in Queensland", on the reader's own clock (changeLine()).
    public static func changeLine(at: String, device: String?, place: String?, places: [String: String], zone: TimeZone = .current, now: Date = Date()) -> String {
        Words.whenOn(at, zone: zone, now: now) + whereDone(device, place, places: places)
    }

    /// "Chrome on Mac", "The Tyrebiter app on iPhone" (sessionName()).
    public static func sessionName(_ device: String?, words: [String: String]) -> String {
        guard let device, !device.isEmpty, device != "a new device" else { return words["unknownDevice"] ?? "" }
        return device.prefix(1).uppercased() + String(device.dropFirst())
    }

    /// "In Queensland · Last used 5:03 pm · Logged in 22 December 2026" (sessionLine()).
    public static func sessionLine(began: String, seen: String, place: String?, places: [String: String], words: [String: String], zone: TimeZone = .current, now: Date = Date()) -> String {
        let at = whereDone(nil, place, places: places).trimmingCharacters(in: .whitespaces), last = Words.whenOn(seen, zone: zone, now: now)
        let there: String = at.prefix(1).uppercased() + String(at.dropFirst())
        let used: String = last.prefix(1).lowercased() + String(last.dropFirst())
        let parts: [String] = [there, Words.fill(words["seen"] ?? "", ["date": used]), Words.fill(words["began"] ?? "", ["date": date(began)])]
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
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
