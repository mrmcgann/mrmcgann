import Foundation

/// Where you are in the app. Each tab keeps its own stack of these, so going back works the Trade Me way.
public enum Route: Hashable, Codable, Sendable {
    case discover, categories, search, notifications, watchlists, account
    /// Results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending").
    case results(query: String, title: String)
    case listing(id: Int64)
    /// Signing in, joining (at a step: 1 the account, 2 details, 3 the mobile, 4 the top-up) and a forgotten password.
    case signIn, join(step: Int), forgot
    /// My Tyrebiter's own screens.
    case details, alerts, balance, deleteAccount
    /// Buying: the member's purchases, one of them (paying the seller, pick-up, feedback), and a member's public page.
    case purchases, purchase(id: String), member(name: String)
    /// Selling: List an item (a new listing, or a draft of theirs to finish), My listings (at a tab), and one of them.
    case listItem(id: Int64?)
    case myListings(tab: String?)
    case myListing(id: Int64)
    /// Every store, and a store's own page (from a banner's link: its listings in a category, or searched for words).
    case stores
    case store(slug: String, cat: String?, q: String?)
    /// Up to four listings side by side (the ones picked, or a link's `?ids=`).
    case compare(ids: [Int64])
    /// A legal document (terms, seller-terms, website-terms or privacy), at a section when the link names one, and Help.
    case legal(doc: String, anchor: String?)
    case help(anchor: String?)

    /// The tab a screen belongs on when a link or an alert opens it (nil: on top of the tab you're on).
    public var home: AppTab? {
        switch self {
        case .notifications: .notifications
        case .watchlists: .watchlists
        case .account, .details, .alerts, .balance, .deleteAccount, .purchases, .purchase, .myListings, .myListing: .account
        default: nil
        }
    }

    /// The legal documents' pages on the website, by the document each shows (LEGAL_PAGES' paths).
    static let legalDocs = ["terms": "terms", "seller-agreement": "seller-terms", "website-terms": "website-terms", "privacy": "privacy"]

    /// Help or a legal document: read in the app, whatever's on screen (the links in their copy, and to them).
    public var isReading: Bool {
        switch self {
        case .legal, .help: true
        default: false
        }
    }

    /// A link to the website that the app can open itself (universal links, and the links in alerts): a listing, a
    /// search, or one of the member's own pages. Anything else opens on the website.
    public static func fromLink(_ link: String?) -> Route? {
        guard let link, link.hasPrefix("/") || link.hasPrefix("http") else { return nil }
        let url = URL(string: link.hasPrefix("/") ? "https://tyrebiter.com.au" + link : link)
        guard let path = url?.path else { return nil }
        let parts = path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        switch parts {
        case let p where p.count == 2 && p[0] == "lot":
            guard let id = Int64(p[1]), id > 0 else { return nil }
            return .listing(id: id)
        case ["auctions"]:
            let query = url?.query ?? ""
            return .results(query: query, title: query.isEmpty ? "All listings" : "Search results")
        case ["watchlist"]: return .watchlists
        case ["account"]: return .account
        case ["account", "notifications"]: return .notifications
        case ["account", "balance"]: return .balance
        case let p where p.count == 3 && p[0] == "account" && p[1] == "invoices":
            return p[2].isEmpty ? nil : .purchase(id: p[2])
        case let p where p.count == 2 && p[0] == "members":
            return p[1].isEmpty ? nil : .member(name: p[1])
        case ["sell", "new"]:
            let id = URLComponents(string: url?.absoluteString ?? "")?.queryItems?.first { $0.name == "id" }?.value.flatMap { Int64($0) }
            return .listItem(id: id.flatMap { $0 > 0 ? $0 : nil })
        case ["sell", "dashboard"]:
            let tab = URLComponents(string: url?.absoluteString ?? "")?.queryItems?.first { $0.name == "tab" }?.value
            return .myListings(tab: tab.flatMap { $0.isEmpty ? nil : $0 })
        case ["signin"]: return .signIn
        case ["join"]: return .join(step: 1)
        case ["forgot"]: return .forgot
        case ["stores"]: return .stores
        case let p where p.count == 2 && p[0] == "stores":
            let items = URLComponents(string: url?.absoluteString ?? "")?.queryItems ?? []
            let cat = items.first { $0.name == "cat" }?.value, q = items.first { $0.name == "q" }?.value
            return p[1].isEmpty ? nil : .store(slug: p[1].lowercased(), cat: cat.flatMap { $0.isEmpty ? nil : $0 }, q: q.flatMap { $0.isEmpty ? nil : $0 })
        case ["compare"]:
            return .compare(ids: Compare.ids(URLComponents(string: url?.absoluteString ?? "")?.queryItems?.first { $0.name == "ids" }?.value))
        case let p where p.count == 1 && Route.legalDocs[p[0]] != nil:
            return .legal(doc: Route.legalDocs[p[0]]!, anchor: url?.fragment.flatMap { $0.isEmpty ? nil : $0 })
        case ["help"]: return .help(anchor: url?.fragment.flatMap { $0.isEmpty ? nil : $0 })
        default: return nil
        }
    }
}

/// The four tabs, as Trade Me's app has them.
public enum AppTab: String, CaseIterable, Sendable {
    case discover, notifications, watchlists, account

    public var title: String {
        switch self {
        case .discover: "Discover"
        case .notifications: "Notifications"
        case .watchlists: "Watchlists"
        case .account: "My Tyrebiter"
        }
    }
}
