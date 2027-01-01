import Foundation
import Observation
import SwiftUI
import TyrebiterKit

/// The watch app's own model, made once whoever asks first: its screens, a face being brought up to date, or Siri.
@MainActor
enum Worn {
    static let app = WristModel.live()
}

/// What every screen of the watch app needs (register section 128): the API, as the member, with a pass its iPhone lends it;
/// the words; and what's going on with their bids and listings (GET /api/glance), read again while it's looked at.
@MainActor
@Observable
final class WristModel {
    /// Whether there's something to show, or why there isn't: nobody's logged in on the iPhone, it's out of reach while the
    /// watch needs a new pass from it, or Tyrebiter can't be reached.
    enum State: Equatable { case loading, ready, loggedOut, away, offline }

    private(set) var state: State = .loading
    private(set) var glance: Glance?
    /// When that was read.
    private(set) var at: Date?
    /// The screens on top of the first one.
    var path: [WristPlace] = []

    let api: TyrebiterAPI
    let shared: Shared
    let site: URL
    /// The clock the screens read: ours, not the watch's (ServerClock), so a countdown ends when the auction does (fixed in the
    /// pictures).
    let now: @Sendable () -> Date
    /// Prices as they change, for what's on the screen; none in the pictures.
    let prices: LivePrices?
    /// Asks the iPhone for a pass; nil when it's out of reach.
    private let ask: @Sendable (String?) async -> WristReply?
    private var reading = false
    private var presses = 0

    init(api: TyrebiterAPI, shared: Shared, site: URL, now: (@Sendable () -> Date)? = nil, ask: @escaping @Sendable (String?) async -> WristReply?) {
        self.api = api
        self.shared = shared
        self.site = site
        let clock = api.clock
        let ours: @Sendable () -> Date = { clock.now }
        self.now = now ?? ours
        prices = now == nil ? shared.words.live.map { LivePrices(api: api, rules: $0) } : nil
        self.ask = ask
    }

    static func live() -> WristModel {
        let address = Bundle.main.object(forInfoDictionaryKey: "TyrebiterSiteURL") as? String ?? "https://tyrebiter.com.au"
        let site = URL(string: address) ?? URL(string: "https://tyrebiter.com.au")!
        guard let file = Bundle.main.url(forResource: "shared", withExtension: "json"),
              let data = try? Data(contentsOf: file), let shared = try? Shared.load(data) else {
            fatalError("shared.json is missing from the watch app: run node --experimental-strip-types api/tools/export-shared.mjs")
        }
        let ask: @Sendable (String?) async -> WristReply? = { refused in await PhoneLink.ask(refused: refused) }
        // asked again when an answer doesn't come, and a bid only ever placed once however often it's sent (src/lib/steady.ts)
        // and what time it is by our clock, as every answer says
        let clock = ServerClock(), network = URLSessionTransport(clock: clock)
        let transport: any Transport = shared.words.steady.map { SteadyTransport(network, steady: Steady(words: $0)) } ?? network
        // its own place in the watch's Keychain, holding a quarter of an hour's pass and nothing to get another with
        let api = TyrebiterAPI(site: site, transport: transport, auth: Auth(store: KeychainTokenStore(service: "au.com.tyrebiter.app.watch")), clock: clock, renew: { failed in
            switch await ask(failed) {
            case let .pass(p)?: return .fresh(p.tokens)
            case .loggedOut?: return .signedOut
            case .offline?, nil: return .offline
            }
        })
        return WristModel(api: api, shared: shared, site: site, ask: ask)
    }

    // ---- the words ----

    var words: SharedWords { shared.words }
    /// The watch's own.
    var w: WordSet { shared.words.wrist ?? WordSet() }
    var bidding: Bidding { Bidding(shared.words.buy?.bidding ?? WordSet()) }

    /// What stops them bidding or buying, and where it's put right.
    var stopped: String? { glance?.stop.map { w.map("stop")[$0] ?? w["offline"] } }

    /// How long ago it was read, or till something closes, as Siri says it.
    func spoken() -> Spoken? { words.siri.map { Spoken($0, buy: words.buy, now: now()) } }

    func web(_ path: String) -> URL? { URL(string: path, relativeTo: site)?.absoluteURL }

    // ---- what's going on ----

    /// Read again: with a new pass from the iPhone first, when the one it has has run out.
    func load() async {
        if reading { return }
        reading = true
        defer { reading = false }
        switch await pass() {
        case .pass?: break
        case .loggedOut?: return await forget()
        case .offline?: return missed(.offline)
        case nil: return missed(.away)
        }
        do {
            let fresh = try await api.glance()
            glance = fresh
            at = now()
            state = .ready
            FaceStore.save(WristFace(fresh, buy: words.buy, now: now()))
        } catch {
            if (error as? APIFailure)?.isSignedOut == true { await forget() } else { missed(.offline) }
        }
    }

    /// News of what's on the first screen; all of it's read again once something's closed.
    func heard(_ docs: [LiveState]) {
        guard var fresh = glance else { return }
        let closed = fresh.apply(docs)
        glance = fresh
        if closed { Task { await load() } }
    }

    /// The same for Siri, whether or not the app's open; why not, as Siri says it (the kit's `Spoken.why`).
    func forSiri() async throws -> Glance {
        switch await pass() {
        case .pass?: break
        case .loggedOut?: throw APIFailure(status: 401, message: w["logInLine"])
        case .offline?: throw APIFailure(status: 0, message: w["offline"])
        // it's the iPhone that's out of reach, so that's what's said
        case nil: throw APIFailure(status: 503, message: w["awayLine"])
        }
        return try await api.glance()
    }

    /// The pass it has while it's good, else another.
    private func pass() async -> WristReply? {
        if let held = await good() { return .pass(held) }
        let lent = await ask(nil)
        if case let .pass(p)? = lent { await api.auth.set(p.tokens) }
        return lent
    }

    private func good() async -> WristPass? {
        guard let held = await api.auth.current else { return nil }
        let pass = WristPass(access: held.access, until: held.expiresAt ?? 0)
        return pass.good(at: now()) ? pass : nil
    }

    /// It couldn't be read: what's on screen stays there, with when it was read.
    private func missed(_ why: State) {
        if glance == nil { state = why }
    }

    /// Nobody's logged in on the iPhone, so nobody is here.
    private func forget() async {
        await api.auth.set(nil)
        glance = nil
        at = nil
        path = []
        state = .loggedOut
        FaceStore.save(WristFace(loggedIn: false, at: now()))
    }

    /// The iPhone says who's logged in there now: their account number, or empty.
    func heard(_ who: String) async {
        if who.isEmpty { return await forget() }
        if let glance {
            if glance.member.id == who { return }
            // someone else: their pass in place of the last one's
            await forget()
        }
        state = .loading
        await load()
    }

    /// Why something didn't work, in the API's words; or that the iPhone, or Tyrebiter, can't be reached.
    func why(_ error: Error) async -> String {
        guard let f = error as? APIFailure else { return w["offline"] }
        if f.isSignedOut {
            await forget()
            return w["logInLine"]
        }
        if !f.isOffline || f.unanswered { return f.message }
        return await good() == nil ? w["awayLine"] : w["offline"]
    }

    // ---- where to ----

    /// Where an alert, a face or a link leads: straight on top of the first screen.
    func open(_ place: WristPlace) {
        presses += 1
        path = [place.pressed(presses)]
    }
}
