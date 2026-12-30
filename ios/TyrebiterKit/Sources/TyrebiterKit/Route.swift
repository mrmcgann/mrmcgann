import Foundation

/// Where you are in the app. Each tab keeps its own stack of these, so going back works the reference site's way.
public enum Route: Hashable, Codable, Sendable {
    case discover, categories, search, notifications, watchlists, account
    /// The member's saved searches on their own (the website's /watchlist#searches: migration 153), on Watchlists.
    case savedSearches
    /// Results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending").
    case results(query: String, title: String)
    /// (`step`: opened by an alert's button, at its next bid or an offer's answer: migration 174.)
    case listing(id: Int64, step: AlertStep? = nil)
    /// Signing in, joining (at a step: 1 the account, 2 details, 3 the mobile, 4 the top-up) and a forgotten password.
    case signIn, join(step: Int), forgot
    /// My Tyrebiter's own screens (`security`: Log-in and security, while our own sign-in is on; `recentlyViewed`: the
    /// listings they've looked at, migration 122; `savedCards`: the cards they pay Tyrebiter's fees with, migration 132).
    case details, alerts, balance, deleteAccount, security, recentlyViewed, savedCards
    /// The vehicle history reports they've bought (migration 160), opened by Stripe's page once one's paid for (`session`),
    /// and one of them.
    case reports(session: String? = nil), report(id: String)
    /// The couriers they've booked (migration 162), one of them, and booking one: for a sale of theirs, or for anything else.
    case couriers(session: String? = nil), courier(id: Int64), newCourier(sale: String? = nil)
    /// Buying: the member's purchases, one of them (paying the seller, pick-up, feedback), and a member's public page.
    case purchases, purchase(id: String), member(name: String)
    /// Live chat (migration 137): the member's chats with businesses, one of them, and a listing's (their open one about
    /// it, else a new one written into from the listing: never from a link).
    case chats, chat(id: Int), lotChat(lot: Int64)
    /// A dispute report (migration 96): one the buyer files about a purchase, and one of theirs to read and add to, as its
    /// buyer or its seller (`picturesKept`: false when it's just been filed and a picture couldn't be kept).
    case fileDispute(invoice: String), dispute(id: Int64, picturesKept: Bool = true)
    /// Selling: List an item (a new listing, or a draft of theirs to finish), My listings (at a tab), one of them, and
    /// the seller's shipping templates (migration 92).
    case listItem(id: Int64?, start: String = "")
    case myListings(tab: String?)
    case myListing(id: Int64, step: AlertStep? = nil)
    case shippingTemplates
    /// A business's 360° spins (build 17): its listings with each one's spin, and one of them, to take, change or add to.
    case dealerSpins, dealerSpin(id: Int64)
    /// Every store, and a store's own page (from a banner's link: its listings in a category, or searched for words).
    case stores
    case store(slug: String, cat: String?, q: String?)
    /// Up to four listings side by side (the ones picked, or a link's `?ids=`).
    case compare(ids: [Int64])
    /// A legal document (terms, seller-terms, website-terms or privacy), at a section when the link names one, and Help.
    case legal(doc: String, anchor: String?)
    case help(anchor: String?)
    /// Finance (a repayment calculator, then the lenders we compare) and insurance (the insurers we compare), from a
    /// listing (`?lot=`), a price (`?price=`) or what's being insured (`?make=&model=&year=`).
    case finance(lot: Int64?, price: String?)
    case insurance(lot: Int64?, make: String?, model: String?, year: String?)
    /// Before you buy (migration 160): the companies that do inspections (for a listing: `?lot=`), and Find a mechanic near
    /// a place (`?near=`, `?within=`).
    case inspections(lot: Int64? = nil), mechanics(near: String? = nil, within: String? = nil)
    /// Reviews & advice (migration 168): its front page, a section of it (or, without one, a search of all of it) narrowed by
    /// the make and model it's about, and one piece.
    case reading, readingList(section: String?, q: String? = nil, make: String? = nil, model: String? = nil), article(section: String, slug: String)
    /// The New Car Showroom (migration 168): its makes, one make's models, and one model.
    case showroom, showroomMake(slug: String), showroomModel(make: String, slug: String)
    /// Value my car (migration 161), asked for what a link says ("make=Toyota&model=HiLux&year=2018"), or nothing yet.
    case value(query: String = "")

    /// A link's value for `name`, read the way the website's URLSearchParams reads it ("+" is a space), or nil when it's
    /// missing or empty.
    static func formValue(_ url: URL?, _ name: String) -> String? {
        guard let url, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQueryItems,
              let raw = items.first(where: { $0.name == name })?.value else { return nil }
        let value = raw.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? raw
        return value.isEmpty ? nil : value
    }

    /// Back from Stripe's page: the payment's session, when the link has one.
    private static func checkout(_ url: URL?) -> String? {
        formValue(url, "session").flatMap { $0.range(of: "^cs_[A-Za-z0-9_]+$", options: .regularExpression) != nil ? $0 : nil }
    }

    /// The tab a screen belongs on when a link or an alert opens it (nil: on top of the tab you're on).
    public var home: AppTab? {
        switch self {
        case .notifications: .notifications
        case .watchlists, .savedSearches: .watchlists
        case .account, .details, .alerts, .balance, .deleteAccount, .security, .recentlyViewed, .savedCards, .reports, .report, .couriers, .courier, .newCourier, .purchases, .purchase, .fileDispute, .dispute, .myListings,
             .myListing, .shippingTemplates, .dealerSpins, .dealerSpin, .chats, .chat: .account
        default: nil
        }
    }

    /// The legal documents' pages on the website, by the document each shows (LEGAL_PAGES' paths).
    static let legalDocs = ["terms": "terms", "seller-agreement": "seller-terms", "website-terms": "website-terms", "privacy": "privacy"]

    /// The page itself, whichever step of it an alert's button opens (`step`): the same listing isn't put on top of itself.
    public var page: Route {
        switch self {
        case let .listing(id, _): .listing(id: id)
        case let .myListing(id, _): .myListing(id: id)
        default: self
        }
    }

    /// Opened at a step for the `n`th time (AlertStep.time): asked for again, it's asked again.
    public func pressed(_ n: Int) -> Route {
        func at(_ step: AlertStep) -> AlertStep { var s = step; s.time = n; return s }
        switch self {
        case let .listing(id, step?): return .listing(id: id, step: at(step))
        case let .myListing(id, step?): return .myListing(id: id, step: at(step))
        default: return self
        }
    }

    /// Help or a legal document: read in the app, whatever's on screen (the links in their copy, and to them).
    public var isReading: Bool {
        switch self {
        case .legal, .help: true
        default: false
        }
    }

    /// Shown beside My Tyrebiter's menu in a wide window: its own pages, and Help, the legal documents, Find a mechanic,
    /// Value my car, the New Car Showroom and Reviews & advice opened from it.
    public var beside: Bool {
        switch self {
        case .mechanics, .value, .showroom, .reading: true
        default: home == .account || isReading
        }
    }

    /// The page of My Tyrebiter's menu a screen is under: a purchase is under Purchases, shipping templates under My listings.
    public var menu: Route {
        switch self {
        case .purchase, .fileDispute: .purchases
        case .chat, .lotChat: .chats
        case .myListings, .myListing, .shippingTemplates: .myListings(tab: nil)
        case .dealerSpin: .dealerSpins
        case .help, .legal: .help(anchor: nil)
        case .reports, .report: .reports()
        case .couriers, .courier, .newCourier: .couriers()
        case .mechanics: .mechanics()
        case .value: .value()
        default: self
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
        // an alert about new matches opens the saved searches themselves
        case ["watchlist"]: return url?.fragment == "searches" ? .savedSearches : .watchlists
        case ["account"]: return .account
        case ["account", "notifications"]: return .notifications
        case ["account", "balance"]: return .balance
        case ["account", "security"]: return .security
        case ["account", "recently-viewed"]: return .recentlyViewed
        case ["account", "cards"]: return .savedCards
        case ["account", "reports"]:
            return .reports(session: checkout(url))
        case let p where p.count == 3 && p[0] == "account" && p[1] == "reports": return .report(id: p[2])
        case ["account", "couriers"]: return .couriers(session: checkout(url))
        case ["account", "couriers", "new"]: return .newCourier(sale: formValue(url, "sale"))
        case let p where p.count == 3 && p[0] == "account" && p[1] == "couriers":
            guard let id = Int64(p[2]), id > 0 else { return nil }
            return .courier(id: id)
        case ["account", "chats"]: return .chats
        case let p where p.count == 3 && p[0] == "account" && p[1] == "chats":
            guard let id = Int(p[2]), id > 0 else { return nil }
            return .chat(id: id)
        case let p where p.count == 3 && p[0] == "account" && p[1] == "invoices":
            return p[2].isEmpty ? nil : .purchase(id: p[2])
        case let p where p.count == 4 && p[0] == "account" && p[1] == "invoices" && p[3] == "dispute":
            return .fileDispute(invoice: p[2])
        case let p where p.count == 3 && p[0] == "account" && p[1] == "disputes":
            guard let id = Int64(p[2]), id > 0 else { return nil }
            return .dispute(id: id)
        case ["sell", "shipping-templates"]: return .shippingTemplates
        // the rest of a business's dashboard is the website's
        case ["dealer", "spins"]: return .dealerSpins
        case let p where p.count == 2 && p[0] == "members":
            return p[1].isEmpty ? nil : .member(name: p[1])
        case ["sell", "new"]:
            let id = (URLComponents(string: url?.absoluteString ?? "")?.queryItems?.first { $0.name == "id" }?.value.flatMap { Int64($0) }).flatMap { $0 > 0 ? $0 : nil }
            // a new one can start with its details filled in ("title=2018+Toyota+HiLux&make=…": Value my car's)
            return .listItem(id: id, start: id == nil ? ListingStart(query: url?.query)?.query ?? "" : "")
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
        case ["mechanics"]: return .mechanics(near: formValue(url, "near"), within: formValue(url, "within"))
        case ["value-my-car"]: return .value(query: url?.query ?? "")
        case ["reviews-advice"]: return .reading
        case ["reviews-advice", "search"]: return .readingList(section: nil, q: formValue(url, "q"))
        case let p where p.count == 2 && p[0] == "reviews-advice":
            let make = formValue(url, "make")
            return .readingList(section: p[1], q: nil, make: make, model: make == nil ? nil : formValue(url, "model"))
        case let p where p.count == 3 && p[0] == "reviews-advice": return .article(section: p[1], slug: p[2])
        case ["new-cars"]: return .showroom
        case let p where p.count == 2 && p[0] == "new-cars": return .showroomMake(slug: p[1].lowercased())
        case let p where p.count == 3 && p[0] == "new-cars": return .showroomModel(make: p[1].lowercased(), slug: p[2].lowercased())
        case ["finance"], ["insurance"], ["inspections"]:
            func item(_ name: String) -> String? { formValue(url, name) }
            // the listing's number as the website reads it (Number(), a whole number above nought), else none
            let lot = item("lot").flatMap { s -> Int64? in
                let n = JSON.string(s).jsNumber
                return n.isFinite && n > 0 && n.rounded() == n && n <= 9_007_199_254_740_991 ? Int64(n) : nil
            }
            if parts[0] == "inspections" { return .inspections(lot: lot) }
            return parts[0] == "finance" ? .finance(lot: lot, price: item("price"))
                : .insurance(lot: lot, make: item("make"), model: item("model"), year: item("year"))
        default: return nil
        }
    }
}

/// The four tabs, as the reference site's app has them.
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
