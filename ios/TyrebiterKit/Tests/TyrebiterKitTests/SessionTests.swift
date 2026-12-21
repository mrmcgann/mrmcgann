import Foundation
import Testing
@testable import TyrebiterKit

/// Signing in the app's way: the session comes back in the answer, is kept, is sent with the member's calls, and is
/// refreshed once when it's run out, however many calls notice at once.
struct SessionTests {
    static let site = URL(string: "https://tyrebiter.com.au")!

    static func session(_ access: String, _ refresh: String) -> String {
        #"{"ok":true,"user":{"id":"u1","email":"tia@example.com"},"twoStep":false,"session":{"access_token":"\#(access)","refresh_token":"\#(refresh)","expires_at":1766040000,"expires_in":3600,"token_type":"bearer"}}"#
    }

    @Test func signingInKeepsTheSessionAndSendsIt() async throws {
        let store = MemoryTokenStore()
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/signin": (200, Self.session("a1", "r1"))
            case "/api/me?watched=1": r.token == "a1" ? (200, #"{"user":{"id":"u1"},"missing":[],"watched":[5]}"#) : (401, #"{"error":"Sign in first."}"#)
            default: (404, "{}")
            }
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store))
        let answer = try await api.signIn(email: "tia@example.com", password: "correct-horse-battery")
        #expect(answer.user?.email == "tia@example.com")
        #expect(store.load() == Tokens(access: "a1", refresh: "r1", expiresAt: 1_766_040_000))
        #expect(try await api.me().watched == [5])
        // the sign-in itself went without a token, as JSON
        let signIn = try #require(fake.requests.first)
        #expect(signIn.method == "POST" && signIn.token == nil)
        #expect(signIn.json?["email"] == "tia@example.com" && signIn.json?["password"] == "correct-horse-battery")
        // a new launch reads the session back
        #expect(await Auth(store: store).access == "a1")
    }

    @Test func aTokenThatsRunOutIsRefreshedOnceAndTheCallsMadeAgain() async throws {
        let fake = FakeAPI { r in
            if r.path == "/api/auth/refresh" { return r.json?["refresh_token"] == "r1" ? (200, Self.session("a2", "r2")) : (401, #"{"error":"Sign in again.","code":"signed_out"}"#) }
            return r.token == "a2" ? (200, "[]") : (401, #"{"error":"Sign in first."}"#)
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        async let one = api.notifications()
        async let two = api.notifications()
        async let three = api.notifications()
        let all = try await [one, two, three]
        let empty = all.allSatisfy { $0.isEmpty }
        #expect(empty)
        #expect(fake.requests.filter { $0.path == "/api/auth/refresh" }.count == 1)
        #expect(await api.auth.current == Tokens(access: "a2", refresh: "r2", expiresAt: 1_766_040_000))
    }

    @Test func aSessionThatsOverSignsOut() async throws {
        let fake = FakeAPI { r in
            r.path == "/api/auth/refresh" ? (401, #"{"error":"Sign in again.","code":"signed_out"}"#) : (401, #"{"error":"Sign in first."}"#)
        }
        let store = MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store))
        await #expect(throws: APIFailure.signedOut) { try await api.watchlist() }
        #expect(store.load() == nil)
        #expect(APIFailure.signedOut.isSignedOut)
        // signed out, a member's call goes without a token and the API says so
        let failure = await #expect(throws: APIFailure.self) { try await api.watchlist() }
        #expect(failure?.message == "Sign in first." && failure?.isSignedOut == true)
    }

    @Test func offlineKeepsTheSession() async throws {
        let fake = FakeAPI { r in r.path == "/api/auth/refresh" ? (-1, "") : (401, "{}") }
        let store = MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store))
        await #expect(throws: APIFailure.offline) { try await api.balance() }
        #expect(store.load()?.refresh == "r1")
        let down = TyrebiterAPI(site: Self.site, transport: FakeAPI { _ in (-1, "") })
        let failure = await #expect(throws: APIFailure.self) { try await down.me() }
        #expect(failure?.isOffline == true && failure?.message == "We couldn't reach Tyrebiter. Check your connection and try again.")
    }

    @Test func refusalsComeBackInTheAPIsWords() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/join": (400, #"{"errors":{"email":"That email already has an account. Sign in instead.","terms":"Tick the box."}}"#)
            case "/api/auth/signin": (403, #"{"error":"Confirm your email first, using the code or the link we sent you.","code":"confirm_email"}"#)
            case "/api/account/delete": (409, #"{"ok":false,"blockers":["You have $20 on your balance."]}"#)
            default: (500, "not json")
            }
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a", refresh: "r"))))
        let join = await #expect(throws: APIFailure.self) { try await api.join(email: "x@example.com", password: "p", creator: "", terms: false) }
        #expect(join?.fields["email"] == "That email already has an account. Sign in instead.")
        #expect(join?.fields.count == 2)
        let signIn = await #expect(throws: APIFailure.self) { try await api.signIn(email: "x@example.com", password: "p") }
        #expect(signIn?.code == "confirm_email" && signIn?.status == 403)
        let delete = await #expect(throws: APIFailure.self) { try await api.deleteAccount() }
        #expect(delete?.blockers == ["You have $20 on your balance."])
        let odd = await #expect(throws: APIFailure.self) { try await api.markNotificationsRead() }
        #expect(odd?.message == "Something went wrong. Please try again.")
    }

    @Test func joiningTheMembersWay() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/auth/join": (200, #"{"ok":true,"confirm":true}"#)
            case "/api/auth/join/verify": r.json?["code"] == "111111" ? (200, Self.session("a1", "r1")) : (400, #"{"error":"That code doesn't match or has expired."}"#)
            case "/api/auth/join/resend": (200, #"{"ok":true,"message":"New code sent."}"#)
            case "/api/profile", "/api/verify/send", "/api/verify/check", "/api/member-name", "/api/notify-settings", "/api/watch", "/api/favourites": (200, #"{"ok":true}"#)
            case "/api/balance": (200, #"{"topup":{"id":7,"amount":20,"fee":1,"total":21,"method":"payid","reference":"TU0000007"}}"#)
            case "/api/auth/signout": (200, #"{"ok":true}"#)
            default: (404, "{}")
            }
        }
        let store = MemoryTokenStore()
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store))
        #expect(try await api.join(email: "tia@example.com", password: "correct-horse-battery", creator: "BRISVEGAS", terms: true).confirm)
        #expect(store.load() == nil)
        await #expect(throws: APIFailure.self) { try await api.joinCode(email: "tia@example.com", code: "000000") }
        #expect(try await api.joinResend(email: "tia@example.com") == "New code sent.")
        _ = try await api.joinCode(email: "tia@example.com", code: "111111")
        #expect(store.load()?.access == "a1")
        var d = Details()
        d.firstName = "Tia"; d.mobile = "0412 345 678"; d.intent = "both"
        try await api.saveDetails(d)
        try await api.sendMobileCode()
        try await api.checkMobileCode("123456")
        let started = try await api.topUp(amount: 20, method: "payid")
        #expect(started.topup.reference == "TU0000007" && !started.paid)
        try await api.saveNotifySettings(["outbid": ["push": true, "email": false]], remindDefault: nil)
        try await api.remind(10432, hours: nil, always: true)
        try await api.note(10432, "Ask about the tow bar")
        try await api.favourite("rory_qld", on: false)
        let sent = fake.requests
        func body(_ path: String) -> JSON? { sent.last { $0.path == path }?.json }
        #expect(sent.first?.json == ["email": "tia@example.com", "password": "correct-horse-battery", "creator": "BRISVEGAS", "terms": true])
        #expect(body("/api/profile")?["first_name"] == "Tia" && body("/api/profile")?["mobile"] == "0412 345 678" && body("/api/profile")?["intent"] == "both")
        #expect(body("/api/balance") == ["op": "topup", "amount": 20, "method": "payid"])
        #expect(body("/api/notify-settings") == ["notify": ["outbid": ["push": true, "email": false]], "remindDefault": nil])
        // a reminder of none is sent as null (no change would be leaving it out)
        let reminders = sent.filter { $0.path == "/api/watch" }.compactMap(\.json)
        #expect(reminders.first == ["lotId": 10432, "remindHours": nil, "always": true])
        #expect(reminders.last == ["lotId": 10432, "note": "Ask about the tow bar"])
        #expect(String(decoding: try #require(sent.first { $0.path == "/api/balance" }?.body), as: UTF8.self).contains(#""amount":20"#))
        await api.signOut()
        #expect(sent.count < fake.requests.count)
        #expect(fake.requests.last?.json == ["refresh_token": "r1"] && fake.requests.last?.token == "a1")
        #expect(store.load() == nil)
    }
}
