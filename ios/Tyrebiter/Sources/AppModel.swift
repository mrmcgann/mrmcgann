import Foundation
import Network
import Observation
import SwiftUI
import TyrebiterKit
import UIKit

/// What every screen needs: the API, the shared lists and words, the website's address, and the clock.
@MainActor
@Observable
final class AppModel {
    let api: TyrebiterAPI
    let shared: Shared
    let site: URL
    /// The clock the screens read: ours, not the device's (ServerClock), so a countdown ends when the auction does (fixed in
    /// previews and screenshots, so they never change with the time of day).
    let now: @Sendable () -> Date
    /// Prices as they change (build 25), for what's on the screen; none in previews and screenshots.
    let prices: LivePrices?
    /// The same for the cards in lists that are closing within the hour.
    let cards: CardPrices
    /// What the API says at start-up: the oldest version that may still be used, where to update, a notice for everyone.
    var config: AppConfig?
    /// Whether Tyrebiter can be reached, as the app finds out from its own calls (docs/legal-basis.md section 59).
    let reach: Reach?
    /// What keeps on when an answer doesn't come (src/lib/steady.ts): asking again, a press sent once however often, and the last
    /// good copy of what's for sale, kept on this device.
    let steady: Steady?
    /// Asks the member to show it's them again, when the API wants that first (FreshCheck.swift).
    let fresh: FreshAsk
    /// Across the top of every screen: Tyrebiter can't be reached, the device is offline, or what's on the screen isn't new.
    var top: ReachTop?
    /// Goes up each time Tyrebiter can be reached again, so what couldn't be loaded loads itself.
    private(set) var backs = 0
    private var found: Reach.State = .fine
    private var oldest: Date?
    private var watching = false
    /// The last search made with a photo (register section 82): its results say so while they're that search.
    var photoNote: PhotoNote?
    /// The status page kept apart from the site: where the API last said it is (kept on this phone), else
    /// status.<the site's domain>.
    private(set) var statusPage: URL?

    init(api: TyrebiterAPI, shared: Shared, site: URL, reach: Reach? = nil, steady: Steady? = nil, statusPage: URL? = nil, fresh: FreshAsk? = nil,
         now: (@Sendable () -> Date)? = nil) {
        self.api = api
        self.shared = shared
        self.site = site
        self.fresh = fresh ?? FreshAsk()
        self.reach = reach
        self.steady = steady
        self.statusPage = statusPage
        let clock = api.clock
        let ours: @Sendable () -> Date = { clock.now }
        self.now = now ?? ours
        let live = now == nil ? shared.words.live.map { LivePrices(api: api, rules: $0) } : nil
        prices = live
        cards = CardPrices(live)
    }

    /// Where this phone keeps the status page's address.
    private static let statusKey = "tb-status-page"

    /// The app as it runs: the website's address from Info.plist, the shared lists from the app's own resources, and
    /// the member's session in the Keychain.
    static func live() -> AppModel {
        let address = Bundle.main.object(forInfoDictionaryKey: "TyrebiterSiteURL") as? String ?? "https://tyrebiter.com.au"
        let site = URL(string: address) ?? URL(string: "https://tyrebiter.com.au")!
        guard let file = Bundle.main.url(forResource: "shared", withExtension: "json"),
              let data = try? Data(contentsOf: file), let shared = try? Shared.load(data) else {
            fatalError("shared.json is missing from the app: run node --experimental-strip-types api/tools/export-shared.mjs")
        }
        // the status page: where the API last said it is, else status.<the site's domain>; each call to the API tells
        // Reach how it went, so the app notices when Tyrebiter can't be reached
        let page = UserDefaults.standard.string(forKey: statusKey).flatMap { URL(string: $0) } ?? ReachLines.statusPage(for: site.absoluteString)
        let reach = shared.words.status.map { Reach(site: site, statusPage: page, words: $0) }
        // photos that have been looked at stay on the device, for a while after it's out of reach
        URLCache.shared = URLCache(memoryCapacity: 24_000_000, diskCapacity: 200_000_000)
        // and the last good copy of what's for sale, apart from them (never a member's own)
        let copies = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first.map {
            URLCache(memoryCapacity: 4_000_000, diskCapacity: 60_000_000, directory: $0.appendingPathComponent("tyrebiter-copies", isDirectory: true))
        }
        // what time it is by our clock, as every answer says
        let clock = ServerClock()
        var transport: any Transport = URLSessionTransport(copies: copies, clock: clock)
        if let reach { transport = WatchedTransport(transport, reach: reach) }
        let steady = shared.words.steady.map { Steady(words: $0) }
        if let steady { transport = SteadyTransport(transport, steady: steady, away: { if let reach { await reach.state != .fine } else { false } }) }
        // this device's name for itself (X-Device), and the key it signs with, which never leaves it: a session copied off it is no use
        let fresh = FreshAsk()
        let api = TyrebiterAPI(site: site, transport: transport, auth: Auth(store: KeychainTokenStore()), device: DeviceKey.keychain(), clock: clock,
                               signer: EnclaveSigner(), fresh: { await fresh.ask() })
        return AppModel(api: api, shared: shared, site: site, reach: reach, steady: steady, statusPage: page, fresh: fresh)
    }

    /// What's across the top, from now for as long as the app runs: whether Tyrebiter can be reached, how old what's on the screen
    /// is, and the device's own word that its network has come or gone.
    func watchReach() {
        guard let reach, !watching else { return }
        watching = true
        Task { for await state in reach.changes { await heard(state) } }
        if let steady { Task { for await at in steady.oldest { await old(at) } } }
        Task { for await path in NWPathMonitor() { await reach.network(there: path.status == .satisfied) } }
        // "from 9:41 pm" turns up when it's due
        Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                if found != .fine || oldest != nil { await say() }
            }
        }
    }

    private func heard(_ state: Reach.State) async {
        let was = found
        found = state
        if state == .fine {
            if was != .fine { backs += 1 }
        } else if was == .fine {
            // a moment without it isn't worth saying (a lift, or from one network to another): it's back, which is heard next
            try? await Task.sleep(for: .seconds(2))
            if await reach?.state == .fine { return }
        }
        await say()
    }

    private func old(_ at: Date?) async {
        oldest = at
        await say()
    }

    private func say() async {
        guard let reach, let words = shared.words.status else { return }
        // while it can't be reached, nothing on the screen is newer than the last we heard
        let heard = found == .fine ? nil : await reach.heardAt
        let next = ReachLines.top(found, from: [oldest, heard].compactMap { $0 }.min(), now: Date(), minutes: shared.words.steady?.old ?? 3, words: words,
                                  zone: .current)
        if next != top { top = next }
    }

    // ---- ads (migration 121; register section 69) ----

    /// What the ad spots pick from (GET /api/ads): loaded when a screen with a spot shows, at most once a minute (the edge
    /// keeps it a minute too, so a campaign's pace is a minute old).
    var ads: AdsData?
    private var adsAt: Date?

    func loadAds() async {
        if let adsAt, Date().timeIntervalSince(adsAt) < 60 { return }
        adsAt = Date()
        if let fresh = try? await api.ads() { ads = fresh }
    }

    /// The Dealer Ads this member's in the audience of (GET /api/ads/mine; migration 149): asked once someone's signed in and a running
    /// ad has an audience, kept only in memory, and asked again (`again`) after they change "Show me ads based on what I
    /// look at". Nobody signed in: none.
    var adsMine: AdAudience?
    private var mineAsked = false

    func loadAdsMine(signedIn: Bool, again: Bool = false) async {
        guard signedIn else { adsMine = nil; mineAsked = false; return }
        guard ads?.banners.contains(where: { $0.aim?.who == true }) == true else { return }
        if mineAsked && !again { return }
        mineAsked = true
        if let mine = try? await api.adsMine() { adsMine = mine }
    }

    /// A tap on an ad, counted on its way (POST /api/ads/click): where it goes, or nothing for an ad that isn't running any
    /// more. Only an https address is followed.
    func adTarget(_ banner: AdBanner, spot: String, size: String?, ctx: AdContext) async -> URL? {
        let body = AdLines.seenBody(id: banner.id, spot: spot, size: size, ctx: ctx, app: "ios")
        guard let go = await api.adClick(body), let url = URL(string: go), url.scheme == "https", url.host != nil else { return nil }
        return url
    }

    /// Whether an address is one of our own pages (it opens in the app, or on the website when the app hasn't got it).
    func isOurs(_ url: URL) -> Bool { url.host?.lowercased() == site.host?.lowercased() }

    /// A view counted (half the ad on screen for a second): what the page is about, never who's looking.
    func sawAd(_ banner: AdBanner, spot: String, size: String?, ctx: AdContext) {
        let body = AdLines.seenBody(id: banner.id, spot: spot, size: size, ctx: ctx, app: "ios")
        Task { await api.adSeen(body) }
    }

    /// A page on the website ("/signin?next=/watchlist").
    func web(_ path: String) -> URL {
        let base = site.absoluteString.hasSuffix("/") ? String(site.absoluteString.dropLast()) : site.absoluteString
        return URL(string: base + path) ?? site
    }

    var words: SharedWords { shared.words }

    /// This build's version ("1.4.0").
    var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0" }

    /// Too old to use: the API asks for a newer version than this one.
    var mustUpdate: Bool { config.map { AppConfig.older(version, $0.minIOS) } ?? false }

    /// Reads the API's settings for the app (kept as they were when it can't be reached), and keeps where the status page
    /// is on this phone, for when it can't reach Tyrebiter.
    func loadConfig() async {
        guard let fresh = try? await api.appConfig() else { return }
        config = fresh
        if let page = fresh.status, page != statusPage {
            statusPage = page
            UserDefaults.standard.set(page.absoluteString, forKey: Self.statusKey)
            await reach?.setStatusPage(page)
        }
    }
}

/// The app's own model, made once whoever asks first: its screens, or what runs without them (an answer typed in an alert while
/// the app's closed, and Siri: AlertButtons.swift, Siri.swift).
@MainActor
enum Running {
    static let app = AppModel.live()
}

/// Signing in, joining and a forgotten password: shown over whatever's on screen, the way the reference site's app does.
enum AuthSheet: Identifiable, Hashable {
    case signIn, join(step: Int), forgot

    var id: String {
        switch self {
        case .signIn: "signin"
        case let .join(step): "join\(step)"
        case .forgot: "forgot"
        }
    }
}

/// Where you are: the tab, and each tab's own stack of screens (so going back works the reference site's way).
@MainActor
@Observable
final class Navigator {
    var tab: AppTab = .discover { didSet { turn() } }
    var discover: [Route] = [] { didSet { turn() } }
    var notifications: [Route] = [] { didSet { turn() } }
    var watchlists: [Route] = [] { didSet { turn() } }
    var account: [Route] = [] { didSet { turn() } }
    /// Told which screen is showing, as it changes and before anything on it is asked for (how old what's on it is: `Steady`).
    @ObservationIgnored var turned: ((String) -> Void)? { didSet { turn() } }

    private func turn() {
        let on = stack(tab)
        turned?("\(tab) \(on.count) \(on.last.map { "\($0)" } ?? "")")
    }

    /// The screen that's showing (under signing in, when that's over the top).
    var front: Route { stack(tab).last ?? tab.root }

    /// Signing in or joining, over the top.
    var sheet: AuthSheet?
    /// Where signing in leads once it's done (a listing they were watching, say).
    var afterSignIn: Route?
    /// The website's address, for a page the app doesn't have yet.
    var site = URL(string: "https://tyrebiter.com.au")!

    /// Opens a screen on top of the tab you're on (or its own tab, for a member's screens; or over the top, to sign in).
    func go(_ route: Route) {
        switch route {
        case .signIn: sheet = .signIn
        case let .join(step): sheet = .join(step: step)
        case .forgot: sheet = .forgot
        default:
            if let home = route.home {
                tab = home
                set(home, route == home.root ? [] : [route])
            } else {
                append(route)
            }
        }
    }

    /// Opens a screen on top of the tab you're on, whatever its own tab (a purchase straight after Buy Now, say).
    func push(_ route: Route) { append(route) }

    /// A tab from the side menu, or the keyboard: the one you're on goes back to its start, as it does along the bottom.
    func select(_ to: AppTab) { if to == tab { set(to, []) } else { tab = to } }

    /// One of My Tyrebiter's pages from the menu beside them: in place of the one that's open, never on top of it.
    func open(menu route: Route) {
        tab = .account
        set(.account, route == .account ? [] : [route])
    }

    /// Back a screen, on a keyboard: nothing where there's nowhere to go back to.
    func back() {
        switch tab {
        case .discover: _ = discover.popLast()
        case .notifications: _ = notifications.popLast()
        case .watchlists: _ = watchlists.popLast()
        case .account: _ = account.popLast()
        }
    }

    /// Another screen in this one's place: what's been made, once its form is done with.
    func replace(with route: Route) {
        back()
        append(route)
    }

    /// Search, from the keyboard: on top of the tab you're on, unless that's where you are.
    func search() { if stack(tab).last != .search { push(.search) } }

    /// Goes up each time what's on screen is to be loaded again from the keyboard (`refreshing`).
    private(set) var refreshes = 0
    func refresh() { refreshes += 1 }

    func signIn(then route: Route? = nil) {
        afterSignIn = route
        sheet = .signIn
    }

    /// Signed in: the sheet goes, and on to where they were going.
    func signedIn() {
        sheet = nil
        if let next = afterSignIn {
            afterSignIn = nil
            go(next)
        }
    }

    private func stack(_ tab: AppTab) -> [Route] {
        switch tab {
        case .discover: discover
        case .notifications: notifications
        case .watchlists: watchlists
        case .account: account
        }
    }

    private func append(_ route: Route) {
        switch tab {
        case .discover: discover.append(route)
        case .notifications: notifications.append(route)
        case .watchlists: watchlists.append(route)
        case .account: account.append(route)
        }
    }

    private func set(_ tab: AppTab, _ stack: [Route]) {
        switch tab {
        case .discover: discover = stack
        case .notifications: notifications = stack
        case .watchlists: watchlists = stack
        case .account: account = stack
        }
    }

    /// A link to the website (a universal link, or one in an alert): its screen in the app, else the page on the website.
    func open(link: String) {
        if let route = Route.fromLink(link) {
            if case .listing = route, sheet == nil {
                // a listing opens on Discover, as a link to one always has
                if tab != .discover && tab != .watchlists && tab != .notifications { tab = .discover }
            }
            go(route)
            return
        }
        let base = site.absoluteString.hasSuffix("/") ? String(site.absoluteString.dropLast()) : site.absoluteString
        guard link.hasPrefix("/"), !link.hasPrefix("//"), let url = URL(string: base + link) else { return }
        UIApplication.shared.open(url)
    }

    func open(link url: URL) { open(link: url.absoluteString) }

    private var presses = 0

    /// A listing at the step an alert's button asked for: in its own place when it's what's on screen already.
    func open(step route: Route) {
        presses += 1
        if case .listing = route, tab == .account, sheet == nil { tab = .discover }
        if stack(tab).last?.page == route.page { back() }
        go(route.pressed(presses))
    }

    /// A link to Help or a legal document on our own website (in their copy, or from a page that points at them): read
    /// in the app; any other link opens in Safari as usual.
    func reading(_ url: URL) -> OpenURLAction.Result {
        guard url.host == site.host, let route = Route.fromLink(url.absoluteString), route.isReading else { return .systemAction }
        go(route)
        return .handled
    }

    /// What tapping a link does on a page that reads Help and the legal documents in the app (`reading`): the handler
    /// is made here, on the main actor, and SwiftUI runs it there.
    var readsInApp: OpenURLAction {
        OpenURLAction { url in self.reading(url) }
    }

    /// A link on a screen to one of our own pages the app has (the listing a finance page is for, say): opened here;
    /// any other link opens in Safari as usual.
    func inApp(_ url: URL) -> OpenURLAction.Result {
        guard url.host == site.host, let route = Route.fromLink(url.absoluteString) else { return .systemAction }
        go(route)
        return .handled
    }

    var opensInApp: OpenURLAction {
        OpenURLAction { url in self.inApp(url) }
    }
}
