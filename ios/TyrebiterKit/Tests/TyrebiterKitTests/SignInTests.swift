import Foundation
import Testing
@testable import TyrebiterKit

/// Our own sign-in from the phone: the second step after the password, passkeys, this phone's device key, and
/// Log-in and security, each the API's (Endpoints/AuthEndpoints.Own.cs) and in the website's words.
struct SignInTests {
    static let site = URL(string: "https://tyrebiter.com.au")!
    static let session = #"{"ok":true,"user":{"id":"u1","email":"tia@example.com"},"session":{"access_token":"a1","refresh_token":"r1","expires_at":1766040000}}"#

    static func api(_ fake: FakeAPI, store: MemoryTokenStore = MemoryTokenStore(), device: String? = "phone-key-0000000000000000000000000000000") -> TyrebiterAPI {
        TyrebiterAPI(site: site, transport: fake, auth: Auth(store: store), device: device)
    }

    @Test func aSecondStepComesBeforeTheSession() async throws {
        let store = MemoryTokenStore()
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/signin": (200, #"{"ok":true,"check":{"ticket":"t1","methods":["passkey","totp","sms","recovery"]}}"#)
            case "/api/auth/check": (200, Self.session)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake, store: store)
        let first = try await api.signIn(email: "tia@example.com", password: "correct-horse-battery")
        let check = try #require(first.check)
        #expect(check.ticket == "t1" && check.to == nil && first.session == nil)
        #expect(store.load() == nil)
        // a phone without passkeys is asked for the app's code first
        #expect(check.usable(passkeys: false) == ["totp", "sms", "recovery"])
        #expect(check.usable(passkeys: true).first == "passkey")

        let done = try await api.check(ticket: "t1", method: "totp", code: "123456")
        #expect(done.session?.access == "a1" && store.load()?.refresh == "r1")
        #expect(fake.requests[1].json == ["ticket": "t1", "method": "totp", "code": "123456"])
    }

    @Test func thePhonesDeviceKeyGoesOnlyToTheSignIn() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/signin": (200, Self.session)
            case "/api/me?watched=1": (200, #"{"user":{"id":"u1"},"missing":[],"watched":[]}"#)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake, device: "the-phones-own-key-made-once-and-kept-here")
        _ = try await api.signIn(email: "tia@example.com", password: "correct-horse-battery")
        _ = try await api.me()
        #expect(fake.requests.map(\.device) == ["the-phones-own-key-made-once-and-kept-here", nil])

        let key = DeviceKey.make()
        #expect(key.count == 43 && key.range(of: #"^[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil && key != DeviceKey.make())
    }

    @Test func aTextCodeAndAPasskeyFinishTheStep() async throws {
        let fake = FakeAPI { r in
            switch (r.path, r.json?["method"]?.string) {
            case ("/api/auth/check/send", "sms"): (200, #"{"ok":true,"to":"•••• ••• 678"}"#)
            case ("/api/auth/check/send", "passkey"): (200, #"{"ok":true,"options":{"challenge":"Y2hhbGxlbmdl","rpId":"tyrebiter.com.au","allowCredentials":[{"type":"public-key","id":"AQID"}]}}"#)
            case ("/api/auth/check", _): (200, Self.session)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake)
        #expect(try await api.checkSend(ticket: "t2", method: "sms").to == "•••• ••• 678")
        let sent = try await api.checkSend(ticket: "t2", method: "passkey")
        let ask = try #require(sent.options.flatMap { PasskeyJSON.request($0, site: "fallback.example") })
        #expect(ask.site == "tyrebiter.com.au" && ask.challenge == Data("challenge".utf8) && ask.allowed == [Data([1, 2, 3])])

        let signed = PasskeyJSON.assertion(id: Data([1, 2, 3]), clientData: Data([4]), authenticatorData: Data([5]), signature: Data([6]), userHandle: Data([7]))
        _ = try await api.check(ticket: "t2", passkey: signed)
        #expect(fake.requests.last?.json == ["ticket": "t2", "method": "passkey", "credential": [
            "id": "AQID", "rawId": "AQID", "type": "public-key", "clientExtensionResults": [:], "authenticatorAttachment": "platform",
            "response": ["clientDataJSON": "BA", "authenticatorData": "BQ", "signature": "Bg", "userHandle": "Bw"],
        ]])
    }

    /// Codes to their mobile by WhatsApp or text message (migration 138), the reference site's way: the way they went, and the other.
    @Test func codesByWhatsAppOrTextMessage() async throws {
        let check = try JSONDecoder().decode(SecondStepCheck.self, from: Data(#"{"ticket":"t9","methods":["sms","recovery"],"to":"•••• ••• 678","channel":"whatsapp","channels":["whatsapp","sms"]}"#.utf8))
        #expect(check.channel == "whatsapp" && check.mine == "whatsapp" && check.other(than: "whatsapp") == "sms" && check.other(than: nil) == "sms" && check.other(than: "sms") == "whatsapp")
        let old = try JSONDecoder().decode(SecondStepCheck.self, from: Data(#"{"ticket":"t1","methods":["totp","recovery"]}"#.utf8))
        #expect(old.channels.isEmpty && old.mine == "sms" && old.other(than: nil) == nil)
        #expect(SecurityLines.other(["sms"], "sms") == nil && SecurityLines.other([], nil) == nil)

        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/check/send": (200, #"{"ok":true,"to":"•••• ••• 678","channel":"sms"}"#)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake)
        let sent = try await api.checkSend(ticket: "t9", method: "sms", channel: "sms")
        #expect(sent.to == "•••• ••• 678" && sent.channel == "sms")
        _ = try await api.checkSend(ticket: "t9", method: "sms")
        #expect(fake.requests.map(\.json) == [["ticket": "t9", "method": "sms", "channel": "sms"], ["ticket": "t9", "method": "sms"]])

        let page = try JSONDecoder().decode(SecurityPage.self, from: Data(#"{"factors":[{"id":"f1","kind":"totp","name":"","verified":true,"created":"2026-12-19T01:00:00Z","channel":null},{"id":"f2","kind":"sms","name":"WhatsApp","verified":true,"created":"2026-12-19T01:05:00Z","phone":"•••• ••• 678","channel":"whatsapp","current":false}],"recoveryLeft":9,"admin":false,"email":"tia@example.com","first":"sms","whatsApp":true}"#.utf8))
        #expect(page.first == "sms" && page.whatsApp && page.kinds == 2)
        let phone = try #require(page.steps.last)
        #expect(phone.channel == "whatsapp" && phone.current == false && page.steps.first?.current == nil)
        let older = try JSONDecoder().decode(SecurityPage.self, from: Data(#"{"factors":[],"recoveryLeft":0,"admin":false,"email":"tia@example.com"}"#.utf8))
        #expect(older.first == nil && !older.whatsApp && older.kinds == 0)
    }

    @Test func aPasskeyAloneLogsIn() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/passkey/options": (200, #"{"ok":true,"ticket":"pk1","options":{"challenge":"AAEC"}}"#)
            case "/api/auth/passkey": (200, Self.session)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake)
        let start = try await api.passkeyOptions()
        #expect(start.ticket == "pk1")
        // no rpId in the options: the site's own
        #expect(PasskeyJSON.request(start.options, site: "tyrebiter.com.au") == .init(site: "tyrebiter.com.au", challenge: Data([0, 1, 2]), allowed: []))
        let answer = try await api.passkeyLogIn(ticket: "pk1", credential: ["id": "AQID"])
        #expect(answer.session?.access == "a1")
        #expect(fake.requests.last?.json == ["ticket": "pk1", "credential": ["id": "AQID"]])
    }

    @Test func loginAndSecurity() async throws {
        let page = #"{"factors":[{"id":"f1","kind":"passkey","name":"the Tyrebiter app on iPhone","verified":true,"created":"2026-12-19T01:00:00Z","used":null,"phone":null},{"id":"f2","kind":"totp","name":"","verified":false,"created":"2026-12-19T02:00:00Z"}],"recoveryLeft":10,"admin":false,"sessions":[{"id":"s1","device":"Chrome on Mac","place":"QLD","began":"2026-12-19T01:00:00Z","seen":"2027-01-02T01:00:00Z","here":true,"tied":true},{"id":"s2","device":"the Tyrebiter app on iPhone","place":"overseas","began":"2026-12-20T01:00:00Z","seen":"2027-01-01T01:00:00Z","here":false,"tied":false}],"changes":[{"kind":"step_added","what":"A passkey","device":"Chrome on Mac","place":null,"at":"2027-01-02T01:00:00Z"}],"email":"tia@example.com"}"#
        let codes = #"{"ok":true,"recoveryCodes":["aaaaa-bbbbb","ccccc-ddddd"]}"#
        let fake = FakeAPI { r in
            switch (r.method, r.path, r.json?["op"]?.string) {
            case ("GET", "/api/auth/security", _): (200, page)
            case ("POST", "/api/auth/security", "end"): (200, #"{"ok":true,"message":"Logged out there."}"#)
            case ("POST", "/api/auth/security", "end-rest"): (200, #"{"ok":true,"message":"Logged out everywhere else."}"#)
            case ("POST", "/api/auth/security", "sms-start"): (200, #"{"ok":true,"to":"•••• ••• 678","channel":"whatsapp"}"#)
            case ("POST", "/api/auth/security", "sms-verify"), ("POST", "/api/auth/security", "recovery-new"): (200, codes)
            case ("POST", "/api/auth/security", "passkey-start"): (200, #"{"ok":true,"ticket":"pk2","options":{"challenge":"AAEC","rp":{"name":"Tyrebiter","id":"tyrebiter.com.au"},"user":{"id":"dTE","name":"tia@example.com","displayName":"tia@example.com"},"excludeCredentials":[{"type":"public-key","id":"AQID"}]}}"#)
            case ("POST", "/api/auth/security", "passkey-finish"): (200, #"{"ok":true}"#)
            case ("POST", "/api/auth/security", _): (200, #"{"ok":true}"#)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake)
        let p = try await api.security()
        #expect(p.recoveryLeft == 10 && p.steps.map(\.id) == ["f1"] && p.has("passkey") && !p.has("totp"))
        #expect(p.sessions.map(\.here) == [true, false] && p.sessions.last?.device == "the Tyrebiter app on iPhone" && p.sessions.last?.place == "overseas")
        #expect(p.changes.map(\.kind) == ["step_added"] && p.changes.first?.what == "A passkey" && p.changes.first?.place == nil)
        #expect(try await api.logOutThere("s2") == "Logged out there.")
        #expect(try await api.logOutThere(nil) == "Logged out everywhere else.")
        #expect(try await api.smsStart(channel: "whatsapp") == CodeSent(to: "•••• ••• 678", channel: "whatsapp"))
        #expect(try await api.smsVerify(code: "333444", channel: "whatsapp") == ["aaaaa-bbbbb", "ccccc-ddddd"])
        try await api.setFirst(kind: "sms")

        let start = try await api.passkeyAddStart()
        let make = try #require(PasskeyJSON.creation(start.options, site: "fallback.example"))
        let should = PasskeyJSON.Creation(site: "tyrebiter.com.au", challenge: Data([0, 1, 2]), userId: Data("u1".utf8), userName: "tia@example.com", excluded: [Data([1, 2, 3])])
        #expect(make == should)
        let made = PasskeyJSON.registration(id: Data([9]), clientData: Data([1]), attestationObject: Data([2]))
        #expect(try await api.passkeyAddFinish(ticket: "pk2", credential: made, name: "the Tyrebiter app on iPhone") == [])
        try await api.removeFactor("f1")
        #expect(try await api.newRecoveryCodes().count == 2)

        let bodies = fake.requests.compactMap(\.json)
        #expect(bodies.contains(["op": "end", "id": "s2"]) && bodies.contains(["op": "end-rest"]))
        #expect(bodies.contains(["op": "sms-start", "channel": "whatsapp"]) && bodies.contains(["op": "sms-verify", "code": "333444", "channel": "whatsapp"]))
        #expect(bodies.contains(["op": "first", "kind": "sms"]))
        #expect(bodies.contains(["op": "remove", "factorId": "f1"]))
        #expect(bodies.contains(["op": "passkey-finish", "ticket": "pk2", "name": "the Tyrebiter app on iPhone", "credential": [
            "id": "CQ", "rawId": "CQ", "type": "public-key", "clientExtensionResults": [:], "authenticatorAttachment": "platform",
            "response": ["clientDataJSON": "AQ", "attestationObject": "Ag", "transports": ["internal", "hybrid"]],
        ]]))
    }

    /// A key that signs by writing what it was given the other way round: what's signed, and when, is what's being tried.
    struct FakeSigner: DeviceSigner {
        var publicKey: String? = "the-devices-public-key"
        var can = true
        func sign(_ text: String) -> String? { can ? String(text.reversed()) : nil }
    }

    @Test func aSessionIsCarriedOnByThisDevicesOwnKey() async throws {
        let store = MemoryTokenStore(Tokens(access: "old", refresh: "r0"))
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/refresh": (200, Self.session)
            case "/api/balance": r.token == "old" ? (401, #"{"error":"Log in first."}"#) : (200, #"{"ok":true}"#)
            case "/api/auth/signin": (200, Self.session)
            default: (404, "{}")
            }
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store), signer: FakeSigner())
        _ = try await api.call("GET", "/api/balance")
        // the key goes only with logging in, and the proof only with carrying one on: of that refresh token, and no other
        #expect(fake.requests.map(\.path) == ["/api/balance", "/api/auth/refresh", "/api/balance"])
        #expect(fake.requests.map(\.key) == [nil, "the-devices-public-key", nil])
        #expect(fake.requests.map(\.proof) == [nil, String("tyrebiter refresh r0".reversed()), nil])
        _ = try await api.signIn(email: "tia@example.com", password: "correct-horse-battery")
        #expect(fake.requests.last?.key == "the-devices-public-key" && fake.requests.last?.proof == nil)

        // it can't sign just now (the phone hasn't been unlocked since it was started): still logged in, and asked again later
        let waiting = MemoryTokenStore(Tokens(access: "old", refresh: "r0", tied: true))
        let sent = fake.requests.count
        let locked = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: waiting), signer: FakeSigner(can: false))
        await #expect(throws: APIFailure.offline) { _ = try await locked.call("GET", "/api/balance") }
        #expect(waiting.load()?.refresh == "r0" && fake.requests.count == sent + 1)

        // a device that can't keep a key, so its session isn't tied to one: as it was before there were any
        let plain = MemoryTokenStore(Tokens(access: "old", refresh: "r0", tied: false))
        _ = try await TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: plain), signer: FakeSigner(publicKey: nil, can: false)).call("GET", "/api/balance")
        #expect(fake.requests.suffix(2).first?.proof == nil && plain.load()?.refresh == "r1")
    }

    @Test func aSmallSumFirstThenTheSameLogIn() async throws {
        let fake = FakeAPI { r in
            r.json?["puzzle"]?["n"]?.number == nil ? (403, #"{"error":"We couldn't check that in time. Try again.","code":"puzzle","puzzle":{"id":"aaaaaaaaaaaaaaaaaaaaaa","bits":8,"until":2000000000,"sig":"sss"}}"#)
                : (200, Self.session)
        }
        let answer = try await Self.api(fake).signIn(email: "tia@example.com", password: "correct-horse-battery")
        #expect(answer.session?.access == "a1")
        #expect(fake.requests.last?.json == ["email": "tia@example.com", "password": "correct-horse-battery",
                                             "puzzle": ["id": "aaaaaaaaaaaaaaaaaaaaaa", "bits": 8, "until": 2_000_000_000, "sig": "sss", "n": 924]])
        // once: one that isn't taken is said, in the API's words
        let never = FakeAPI { _ in (403, #"{"error":"We couldn't check that in time. Try again.","code":"puzzle","puzzle":{"id":"aaaaaaaaaaaaaaaaaaaaaa","bits":8,"until":2000000000,"sig":"sss"}}"#) }
        await #expect(throws: APIFailure.self) { _ = try await Self.api(never).signIn(email: "tia@example.com", password: "x") }
        #expect(never.requests.count == 2)
    }

    @Test func theSumIsTheWebsites() throws {
        #expect(MemberWordsTests.list("puzzles").count >= 3)
        for c in MemberWordsTests.list("puzzles") {
            let p = Puzzle(id: c["id"]?.string ?? "", bits: Int(c["bits"]?.number ?? 0)), n = Int(c["n"]?.number ?? -1)
            #expect(p.right(n) && !(0..<n).contains { p.right($0) }, "\(c)")
            if let wrong = c["wrong"]?.number { #expect(!p.right(Int(wrong))) }
        }
        #expect(Puzzle(["id": "aaaaaaaaaaaaaaaaaaaaaa", "bits": 40, "sig": "s"]) == nil && Puzzle(nil) == nil && Puzzle(["bits": 8]) == nil)
    }

    @Test func whatMattersIsAskedForAgainOnceTheyveShownItsThem() async throws {
        final class Asked: @unchecked Sendable { var times = 0; var says = true }
        let asked = Asked()
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/account/close": asked.times == 0 || !asked.says ? (403, #"{"error":"Check it's you first.","code":"fresh"}"#) : (200, #"{"ok":true}"#)
            case "/api/auth/fresh": (200, #"{"ok":true,"check":{"ticket":"t9","methods":["email"],"to":"t•••@example.com"}}"#)
            case "/api/auth/check": (200, #"{"ok":true,"fresh":true}"#)
            default: (404, "{}")
            }
        }
        let store = MemoryTokenStore(Tokens(access: "a0", refresh: "r0"))
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store), fresh: { asked.times += 1; return asked.says })
        _ = try await api.call("POST", "/api/account/close", body: ["why": "moving"])
        #expect(asked.times == 1 && fake.requests.map(\.path) == ["/api/account/close", "/api/account/close"] && fake.requests.last?.json == ["why": "moving"])
        // they said no: it isn't done, and the refusal is the API's own
        asked.says = false
        await #expect(throws: APIFailure(status: 403, message: "Check it's you first.", code: "fresh")) { _ = try await api.call("POST", "/api/account/close", body: [:]) }
        #expect(asked.times == 2 && fake.requests.count == 3)
        // the check itself: what they have, then finished without a new session
        let check = try #require(try await api.freshCheck())
        #expect(check.ticket == "t9" && check.methods == ["email"])
        #expect(try await api.check(ticket: "t9", method: "email", code: "123456").session == nil && store.load()?.access == "a0")
    }

    @Test func aNewEmailIsConfirmedByItsCode() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/email": (200, #"{"ok":true,"code":true,"message":"We've emailed a code to new@example.com. Enter it to change your email."}"#)
            case "/api/auth/email/verify": (200, #"{"ok":true,"email":"new@example.com","message":"Email changed."}"#)
            default: (404, "{}")
            }
        }
        let api = Self.api(fake)
        let change = try await api.changeEmail("new@example.com")
        #expect(change.code && change.message == "We've emailed a code to new@example.com. Enter it to change your email.")
        #expect(try await api.confirmEmail(code: "555666") == "Email changed.")
        #expect(fake.requests.last?.json == ["code": "555666"])
    }

    @Test func whoSignsMembersIn() throws {
        let supabase = try JSONDecoder().decode(MeConfig.self, from: Data(#"{"stripe":false}"#.utf8))
        let own = try JSONDecoder().decode(MeConfig.self, from: Data(#"{"stripe":false,"signin":"own"}"#.utf8))
        #expect(!supabase.ownSignIn && supabase.signin == "supabase" && own.ownSignIn)
    }

    @Test func passkeyBytesAsTheAPIWritesThem() {
        #expect(PasskeyJSON.bytes("AQID") == Data([1, 2, 3]))
        #expect(PasskeyJSON.bytes("_-8") == Data([0xFF, 0xEF]))
        #expect(PasskeyJSON.bytes("") == nil && PasskeyJSON.bytes(nil) == nil)
        #expect(PasskeyJSON.text(Data([0xFF, 0xEF])) == "_-8" && PasskeyJSON.text(Data("challenge".utf8)) == "Y2hhbGxlbmdl")
        // unreadable options aren't asked for
        #expect(PasskeyJSON.request(["rpId": "tyrebiter.com.au"], site: "x") == nil)
        #expect(PasskeyJSON.creation(["challenge": "AAEC"], site: "x") == nil)
    }

    @Test func securityLinesWordForWordWithTheWebsite() throws {
        let shared = try Fixture.shared()
        #expect(MemberWordsTests.list("stepName").count >= 5)
        #expect(MemberWordsTests.list("stepName").contains { $0["channel"]?.string == "whatsapp" })
        for c in MemberWordsTests.list("stepName") {
            #expect(SecurityLines.name(c["kind"]?.string ?? "", name: c["name"]?.string, phone: c["phone"]?.string, channel: c["channel"]?.string, labels: shared.words.authLabels) == c["out"]?.string, "\(c)")
        }
        #expect(MemberWordsTests.list("stepLine").count >= 3)
        for c in MemberWordsTests.list("stepLine") {
            #expect(SecurityLines.line(created: c["created"]?.string ?? "", used: c["used"]?.string, words: shared.words.loginSecurity) == c["out"]?.string, "\(c)")
            #expect(SecurityLines.date(c["created"]?.string) == c["date"]?.string)
        }
        let places = shared.words.statePlaces
        func clock(_ c: JSON) -> (TimeZone, Date) { (TimeZone(identifier: c["zone"]?.string ?? "") ?? .gmt, Words.instant(c["now"]?.string) ?? Date()) }
        for c in MemberWordsTests.list("changeTitle") { #expect(SecurityLines.changeTitle(c["kind"]?.string ?? "", c["what"]?.string ?? "", changes: shared.words.accountChanges) == c["out"]?.string, "\(c)") }
        #expect(MemberWordsTests.list("changeLine").count >= 5)
        for c in MemberWordsTests.list("changeLine") {
            let (zone, now) = clock(c)
            #expect(SecurityLines.changeLine(at: c["at"]?.string ?? "", device: c["device"]?.string, place: c["place"]?.string, places: places, zone: zone, now: now) == c["out"]?.string, "\(c)")
        }
        for c in MemberWordsTests.list("sessionName") { #expect(SecurityLines.sessionName(c["device"]?.string, words: shared.words.loginSecurity) == c["out"]?.string, "\(c)") }
        #expect(MemberWordsTests.list("sessionLine").count >= 3)
        for c in MemberWordsTests.list("sessionLine") {
            let (zone, now) = clock(c)
            #expect(SecurityLines.sessionLine(began: c["began"]?.string ?? "", seen: c["seen"]?.string ?? "", place: c["place"]?.string, places: places, words: shared.words.loginSecurity, zone: zone, now: now) == c["out"]?.string, "\(c)")
        }
        #expect(shared.words.label("passkeyLogin") == "Log in with a passkey" && shared.words.security("recoveryLeft", ["n": "9"]).hasPrefix("9 of 10 left."))
    }
}
