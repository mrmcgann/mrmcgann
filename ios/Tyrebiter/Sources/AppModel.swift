import Foundation
import Observation
import TyrebiterKit

/// What every screen needs: the API, the shared lists and words, the website's address, and the clock.
@MainActor
@Observable
final class AppModel {
    let api: TyrebiterAPI
    let shared: Shared
    let site: URL
    /// The clock the screens read (fixed in previews and screenshots, so they never change with the time of day).
    let now: @Sendable () -> Date

    init(api: TyrebiterAPI, shared: Shared, site: URL, now: @escaping @Sendable () -> Date = { Date() }) {
        self.api = api
        self.shared = shared
        self.site = site
        self.now = now
    }

    /// The app as it runs: the website's address from Info.plist, the shared lists from the app's own resources.
    static func live() -> AppModel {
        let address = Bundle.main.object(forInfoDictionaryKey: "TyrebiterSiteURL") as? String ?? "https://tyrebiter.com.au"
        let site = URL(string: address) ?? URL(string: "https://tyrebiter.com.au")!
        guard let file = Bundle.main.url(forResource: "shared", withExtension: "json"),
              let data = try? Data(contentsOf: file), let shared = try? Shared.load(data) else {
            fatalError("shared.json is missing from the app: run node --experimental-strip-types api/tools/export-shared.mjs")
        }
        return AppModel(api: TyrebiterAPI(site: site), shared: shared, site: site)
    }

    /// A page on the website ("/signin?next=/watchlist").
    func web(_ path: String) -> URL {
        let base = site.absoluteString.hasSuffix("/") ? String(site.absoluteString.dropLast()) : site.absoluteString
        return URL(string: base + path) ?? site
    }
}

/// Where you are: the tab, and each tab's own stack of screens (so going back works the Trade Me way).
@MainActor
@Observable
final class Navigator {
    var tab: AppTab = .discover
    var discover: [Route] = []
    var notifications: [Route] = []
    var watchlists: [Route] = []
    var account: [Route] = []

    /// Opens a screen on top of the tab you're on.
    func go(_ route: Route) {
        switch tab {
        case .discover: discover.append(route)
        case .notifications: notifications.append(route)
        case .watchlists: watchlists.append(route)
        case .account: account.append(route)
        }
    }

    /// A link to a listing opens it on Discover.
    func open(link url: URL) {
        guard let route = Route.fromLink(url.path) else { return }
        tab = .discover
        discover.append(route)
    }
}
