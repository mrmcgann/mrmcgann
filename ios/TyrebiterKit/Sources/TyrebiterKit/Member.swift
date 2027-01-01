import Foundation

/// Who's signed in, as the API says it.
public struct MeUser: Decodable, Sendable, Equatable {
    public var id: String
    public var email: String?
}

/// The answer to signing in, joining, a code, or a refresh: signed in (an app's session), a code to enter first, or a
/// password to choose after a reset code.
public struct SessionAnswer: Decodable, Sendable, Equatable {
    public var user: MeUser?
    public var session: Tokens?
    /// The account has two-step sign-in and this session hasn't passed it (staff): the code comes next.
    public var twoStep: Bool
    /// Joining: we've emailed a code to confirm the email.
    public var confirm: Bool
    /// A forgotten password's code: signed in to choose a new one.
    public var reset: Bool
    public var message: String?
    /// Our own sign-in: the second step comes next (a passkey, an app's code, a text or emailed code), not a session yet.
    public var check: SecondStepCheck?

    enum CodingKeys: String, CodingKey { case user, session, twoStep, confirm, reset, message, check }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        user = c.maybe(.user)
        session = c.maybe(.session)
        twoStep = c.or(.twoStep, false)
        confirm = c.or(.confirm, false)
        reset = c.or(.reset, false)
        message = c.maybe(.message)
        check = c.maybe(.check)
    }
}

/// A forgotten password's code, on its way: what to say, and how many digits to look for.
public struct ResetSent: Decodable, Sendable, Equatable {
    public var message: String
    public var digits: Int

    enum CodingKeys: String, CodingKey { case message, digits }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        message = c.or(.message, "")
        digits = c.or(.digits, 6)
    }
}

/// A member's place in a business: their role on its team, and the business's name.
public struct DealerSeat: Decodable, Sendable, Equatable {
    public var role: String
    public var store: String
    public var slug: String
}

/// The member's profile (me() in the database), the parts the app shows.
public struct Profile: Decodable, Sendable, Equatable {
    public var id: String
    public var firstName: String?
    public var lastName: String?
    public var mobile: String?
    public var mobileVerified: Bool
    public var street: String?
    public var suburb: String?
    public var state: String?
    public var postcode: String?
    public var intent: String?
    public var detailsDone: Bool
    public var email: String?
    public var suspended: Bool
    public var suspendedReason: String?
    public var unread: Int
    public var watchCount: Int
    public var isSeller: Bool
    public var termsCurrent: Bool
    public var marketplace: Bool
    public var authenticated: Bool
    public var balance: Double
    /// Each alert kind's channels the member has chosen ({ outbid: { push: true, email: true } }).
    public var notify: [String: [String: Bool]]
    /// The reminder a new watch takes (1, 12 or 24 hours), or none.
    public var remindDefault: Int?
    public var companyName: String?
    public var abn: String?
    /// personal or business (migration 87): a business membership is for good, and its listings are a business's
    public var membership: String
    public var businessSince: String?
    public var gstRegistered: Bool
    /// Monthly invoicing (migration 82), once a business has asked for it: where it's up to, and why it's on hold.
    public var invoicing: InvoicingState?
    /// They've bought a vehicle history report (migration 160): it's kept in their menu, whether or not one can be bought now.
    public var reports: Bool
    /// They've booked a courier (migration 162): their bookings are kept in their menu, whether or not one can be booked now.
    public var couriers: Bool
    /// Their place in a business (its owner, or on its team: migration 80), with the business's name; nil without one.
    public var dealer: DealerSeat?

    enum CodingKeys: String, CodingKey {
        case id, mobile, street, suburb, state, postcode, intent, email, suspended, unread, marketplace, authenticated, balance, notify, abn, membership, invoicing, reports, couriers, dealer
        case firstName = "first_name", lastName = "last_name", mobileVerified = "mobile_verified", detailsDone = "details_done"
        case suspendedReason = "suspended_reason", watchCount = "watch_count", isSeller = "is_seller", termsCurrent = "terms_current"
        case remindDefault = "remind_default", companyName = "company_name", businessSince = "business_since", gstRegistered = "gst_registered"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        firstName = c.maybe(.firstName)
        lastName = c.maybe(.lastName)
        mobile = c.maybe(.mobile)
        mobileVerified = c.or(.mobileVerified, false)
        street = c.maybe(.street)
        suburb = c.maybe(.suburb)
        state = c.maybe(.state)
        postcode = c.maybe(.postcode)
        intent = c.maybe(.intent)
        detailsDone = c.or(.detailsDone, false)
        email = c.maybe(.email)
        suspended = c.or(.suspended, false)
        suspendedReason = c.maybe(.suspendedReason)
        unread = c.or(.unread, 0)
        watchCount = c.or(.watchCount, 0)
        isSeller = c.or(.isSeller, false)
        termsCurrent = c.or(.termsCurrent, true)
        marketplace = c.or(.marketplace, true)
        authenticated = c.or(.authenticated, false)
        balance = c.amount(.balance) ?? 0
        notify = c.or(.notify, [:])
        remindDefault = c.maybe(.remindDefault)
        companyName = c.maybe(.companyName)
        abn = c.maybe(.abn)
        membership = c.or(.membership, "personal")
        businessSince = c.maybe(.businessSince)
        gstRegistered = c.or(.gstRegistered, false)
        invoicing = c.maybe(.invoicing)
        reports = c.or(.reports, false)
        couriers = c.or(.couriers, false)
        dealer = c.maybe(.dealer)
    }

    /// Monthly invoicing is theirs to ask for or has been asked for: a business that's given its name and ABN.
    public var canInvoice: Bool { invoicing != nil || (!(companyName ?? "").isEmpty && !(abn ?? "").isEmpty) }

    public var fullName: String { [firstName, lastName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ") }

    /// A business membership (migration 87).
    public var isBusiness: Bool { membership == "business" }
}

/// Where a business's monthly invoicing is up to (new, asked, open, declined or closed), and its hold ("overdue", "staff").
public struct InvoicingState: Decodable, Sendable, Hashable {
    public var status: String
    public var hold: String?

    enum CodingKeys: String, CodingKey { case status, hold }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = c.or(.status, "")
        hold = c.maybe(.hold)
    }
}

/// Our bank account, for a top-up by bank transfer or PayID.
public struct Bank: Decodable, Sendable, Equatable {
    public var name: String
    public var bsb: String
    public var account: String
    public var payId: String?

    public init(name: String, bsb: String, account: String, payId: String? = nil) {
        self.name = name; self.bsb = bsb; self.account = account; self.payId = payId
    }

    enum CodingKeys: String, CodingKey { case name, bsb, account, payId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        bsb = c.or(.bsb, "")
        account = c.or(.account, "")
        payId = c.maybe(.payId)
    }

    /// Set up: a BSB and an account number.
    public var ready: Bool { !bsb.isEmpty && !account.isEmpty }
}

/// What joining and topping up need to know (/api/me's config).
public struct MeConfig: Decodable, Sendable, Equatable {
    public var stripe: Bool
    /// Stripe's publishable key, for the card sheet (public by design; none while cards aren't set up).
    public var stripeKey: String?
    public var testMode: Bool
    public var sms: Bool
    public var payMode: String
    public var bank: Bank?
    /// Who signs members in: "own" (ours: passkeys, Log-in and security) or "supabase", until the data move.
    public var signin: String
    /// Apple Pay's merchant id in Stripe's card sheet (migration 132), while it's set up; nil: no Apple Pay.
    public var applePay: String?
    /// The companies we ask things of that aren't answering us, for longer than a moment, each with what to say (migration 176).
    public var trouble: [Trouble]

    public struct Trouble: Decodable, Sendable, Hashable {
        public var key: String
        public var line: String
    }

    /// Why cards can't be taken just now, while they can't.
    public var cardsDown: String? { trouble.first { $0.key == "stripe" }?.line }

    enum CodingKeys: String, CodingKey { case stripe, stripeKey, testMode, sms, payMode, bank, signin, applePay, trouble }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        stripe = c.or(.stripe, false)
        stripeKey = c.maybe(.stripeKey)
        testMode = c.or(.testMode, false)
        sms = c.or(.sms, false)
        payMode = c.or(.payMode, "direct")
        bank = c.maybe(.bank)
        signin = c.or(.signin, "supabase")
        applePay = (c.maybe(.applePay) as String?).flatMap { $0.hasPrefix("merchant.") ? $0 : nil }
        trouble = c.or(.trouble, [])
    }

    /// Our own sign-in is on: passkeys and Log-in and security are offered.
    public var ownSignIn: Bool { signin == "own" }
}

/// GET /api/me?watched=1: who's signed in, their profile, the joining steps still to do, what they watch, and the
/// config joining needs.
public struct Me: Decodable, Sendable, Equatable {
    public var user: MeUser?
    public var profile: Profile?
    public var memberName: String?
    /// Joining's steps not done yet: 2 details, 3 mobile, 4 the top-up that authenticates them.
    public var missing: [Int]
    public var watched: [Int64]
    public var config: MeConfig?

    enum CodingKeys: String, CodingKey { case user, profile, memberName, missing, watched, config }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        user = c.maybe(.user)
        profile = c.maybe(.profile)
        memberName = c.maybe(.memberName)
        missing = c.or(.missing, [])
        watched = c.or(.watched, [])
        config = c.maybe(.config)
    }
}

/// Something we sent the member (GET /api/notifications: the latest 60).
public struct Notice: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var kind: String
    public var title: String
    public var body: String?
    public var link: String?
    public var readAt: String?
    public var createdAt: String?
    /// What can be done from it (migration 174); none for most.
    public var act: AlertAct?

    enum CodingKeys: String, CodingKey { case id, kind, title, body, link, act, readAt = "read_at", createdAt = "created_at" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, UUID().uuidString)
        kind = c.or(.kind, "account")
        title = c.or(.title, "")
        body = c.maybe(.body)
        link = c.maybe(.link)
        readAt = c.maybe(.readAt)
        createdAt = c.maybe(.createdAt)
        act = c.maybe(.act)
    }
}

/// A listing on the watchlist, with the member's side of it: a card, and whether they watch it, its reminder, their
/// note, their bid or auto-bid, and their purchase once they've won.
public struct WatchItem: Decodable, Sendable, Identifiable, Hashable {
    public var lot: CardLot
    public var watched: Bool
    public var remind: Bool
    public var remindHours: Int?
    public var note: String?
    public var addedAt: String?
    /// The most they've bid, or will: an auto-bid (`myAuto`, migration 154).
    public var myMax: Double?
    public var myAuto: Bool
    public var isSeller: Bool
    public var invoiceId: String?
    /// Who's in front, and who it went to, by the made-up names their bids go by on it, and the one the member's own do.
    public var leader: String?
    public var winner: String?
    public var mask: String?
    public var decisionBy: String?
    /// A private owner or a business: the consumer-rights line when bidding from the watchlist.
    public var sellerType: String?
    /// A seller's Fixed Price Offer sent to them on a listing that closed without selling (migration 131).
    public var fixedOffer: FixedOfferView?
    /// Their offer on it that's still going, or the seller's counter-offer (migration 150).
    public var priceOffer: PriceOffer?
    public var id: Int64 { lot.id }

    enum CodingKeys: String, CodingKey {
        case watched, remind, note, leader, winner, mask
        case remindHours = "remind_hours", addedAt = "added_at", myMax = "my_max", myAuto = "my_auto", isSeller = "is_seller", invoiceId = "invoice_id"
        case decisionBy = "decision_by", sellerType = "seller_type"
        case fixedOffer = "fixed_offer", priceOffer = "price_offer"
    }

    public init(from decoder: Decoder) throws {
        lot = try CardLot(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        watched = c.or(.watched, false)
        remind = c.or(.remind, false)
        remindHours = c.maybe(.remindHours)
        note = c.maybe(.note)
        addedAt = c.maybe(.addedAt)
        myMax = c.amount(.myMax)
        myAuto = c.or(.myAuto, false)
        isSeller = c.or(.isSeller, false)
        invoiceId = c.maybe(.invoiceId)
        leader = c.maybe(.leader)
        winner = c.maybe(.winner)
        mask = c.maybe(.mask)
        decisionBy = c.maybe(.decisionBy)
        sellerType = c.maybe(.sellerType)
        fixedOffer = c.maybe(.fixedOffer)
        priceOffer = c.maybe(.priceOffer)
    }

    /// The auction as it is on the list, with their side of it, for bidding from here.
    public var side: BidSide {
        let bid = lot.currentBid ?? 0
        return BidSide(bid: bid, bids: lot.bidCount, start: lot.startPrice ?? 0, reserve: lot.hasReserve && !lot.reserveMet,
                       buyNow: lot.buyNowPrice.flatMap { $0 > bid ? $0 : nil }, leading: LiveRules.leading(leader: leader, mask: mask), max: myMax, auto: myAuto)
    }

    /// The listing as it is now, from news of it: never an older copy than the one shown. True when it's closed on something
    /// they've bid on: what they've bought, or can do next, is read with the rest of the list.
    @discardableResult
    public mutating func apply(_ live: LiveState) -> Bool {
        guard live.id == id, live.rev >= lot.rev else { return false }
        let closed = lot.status == "live" && live.status != "live" && myMax != nil
        lot = lot.now(live)
        leader = live.leader
        winner = live.winner
        decisionBy = live.decisionBy
        return closed
    }

    /// The reminder as the picker shows it: the hours, or none.
    public var reminder: Int? { remind ? (remindHours ?? 1) : nil }
}

/// A seller the member saved, with their feedback and what they have live.
public struct FavouriteSeller: Decodable, Sendable, Identifiable, Hashable {
    public var name: String
    public var added: String?
    public var since: String?
    public var live: Int
    public var summary: FeedbackSummary
    public var id: String { name }

    enum CodingKeys: String, CodingKey { case name, added, since, live, summary }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        added = c.maybe(.added)
        since = c.maybe(.since)
        live = c.or(.live, 0)
        summary = c.or(.summary, FeedbackSummary())
    }
}

/// GET /api/watchlist: what the member watches or has bid on, their saved searches and their favourite sellers.
public struct Watchlist: Decodable, Sendable {
    public var items: [WatchItem]
    public var searches: [SavedSearch]
    public var sellers: [FavouriteSeller]

    enum CodingKeys: String, CodingKey { case items, searches, sellers }

    public init(items: [WatchItem] = [], searches: [SavedSearch] = [], sellers: [FavouriteSeller] = []) {
        self.items = items; self.searches = searches; self.sellers = sellers
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = c.or(.items, [])
        searches = c.or(.searches, [])
        sellers = c.or(.sellers, [])
    }
}

/// GET /api/notify-settings: whose alerts they are, what each kind sends, and the reminder a new watch takes.
public struct NotifySettings: Decodable, Sendable, Equatable {
    public var email: String?
    public var notify: [String: [String: Bool]]
    public var remindDefault: Int?

    enum CodingKeys: String, CodingKey { case email, notify, remindDefault = "remind_default" }

    public init(email: String? = nil, notify: [String: [String: Bool]] = [:], remindDefault: Int? = nil) {
        self.email = email; self.notify = notify; self.remindDefault = remindDefault
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        email = c.maybe(.email)
        notify = c.or(.notify, [:])
        remindDefault = c.maybe(.remindDefault)
    }
}

/// One line on the balance: a top-up, a fee, a withdrawal, a refund.
public struct BalanceEntry: Decodable, Sendable, Identifiable, Hashable {
    public var id: Int64
    public var kind: String
    public var amount: Double
    public var note: String?
    public var lotId: Int64?
    public var at: String?

    enum CodingKeys: String, CodingKey { case id, kind, amount, note, at, lotId = "lot_id" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        kind = c.or(.kind, "")
        amount = c.amount(.amount) ?? 0
        note = c.maybe(.note)
        lotId = c.maybe(.lotId)
        at = c.maybe(.at)
    }
}

/// A top-up by PayID or bank transfer, waiting for the money (and a card one, just started).
public struct Topup: Decodable, Sendable, Identifiable, Hashable {
    public var id: Int64
    public var amount: Double
    public var fee: Double
    public var total: Double
    public var method: String
    public var reference: String
    public var at: String?

    enum CodingKeys: String, CodingKey { case id, amount, fee, total, method, reference, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        amount = c.amount(.amount) ?? 0
        fee = c.amount(.fee) ?? 0
        total = c.amount(.total) ?? 0
        method = c.or(.method, "bank")
        reference = c.or(.reference, "")
        at = c.maybe(.at)
    }
}

/// Money on its way back to the member's bank, or paid, or cancelled.
public struct Withdrawal: Decodable, Sendable, Identifiable, Hashable {
    public var id: Int64
    public var amount: Double
    public var fee: Double
    public var payout: Double
    public var status: String
    public var account: String
    public var at: String?
    public var paidAt: String?
    /// It waits three days after how they log in was changed (until when, and which change it was), or our team's looking at it first
    /// (`Cashout.lines`).
    public var waitUntil: String?
    public var waitWhy: String?
    public var held: Bool

    enum CodingKeys: String, CodingKey { case id, amount, fee, payout, status, account, at, held, paidAt = "paid_at", waitUntil = "wait_until", waitWhy = "wait_why" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        amount = c.amount(.amount) ?? 0
        fee = c.amount(.fee) ?? 0
        payout = c.amount(.payout) ?? 0
        status = c.or(.status, "requested")
        account = c.or(.account, "")
        at = c.maybe(.at)
        paidAt = c.maybe(.paidAt)
        waitUntil = c.maybe(.waitUntil)
        waitWhy = c.maybe(.waitWhy)
        held = c.or(.held, false)
    }
}

/// GET /api/balance (my_balance()): the balance, when they were authenticated, its rules, and what's on it.
public struct Balance: Decodable, Sendable {
    public var balance: Double
    public var authenticatedAt: String?
    public var settings: [String: JSON]
    public var entries: [BalanceEntry]
    public var pending: [Topup]
    public var withdrawals: [Withdrawal]
    /// AutoPay (migration 133): whether it's on, its card, and the week's charge.
    public var autopay: AutoPayState?

    enum CodingKeys: String, CodingKey { case balance, settings, entries, pending, withdrawals, autopay, authenticatedAt = "authenticated_at" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        balance = c.amount(.balance) ?? 0
        authenticatedAt = c.maybe(.authenticatedAt)
        settings = c.or(.settings, [:])
        entries = c.or(.entries, [])
        pending = c.or(.pending, [])
        withdrawals = c.or(.withdrawals, [])
        autopay = c.maybe(.autopay)
    }

    public var rules: BalanceRules { BalanceRules(settings) }
    /// A withdrawal on its way (one at a time).
    public var open: Withdrawal? { withdrawals.first { $0.status == "requested" } }
}

/// A top-up started: paid already (test mode), or our details and the reference to pay with.
public struct TopupStarted: Decodable, Sendable {
    public var topup: Topup
    public var paid: Bool

    enum CodingKeys: String, CodingKey { case topup, paid }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        topup = try c.decode(Topup.self, forKey: .topup)
        paid = c.or(.paid, false)
    }
}

/// A member's details as the form sends them (/api/profile).
public struct Details: Sendable, Equatable {
    public var firstName = ""
    public var lastName = ""
    /// yyyy-mm-dd, only when it's asked for (`Birthday`): we don't keep it.
    public var dob = ""
    public var mobile = ""
    public var street = ""
    public var suburb = ""
    public var state = "QLD"
    public var postcode = ""
    public var intent = "buy"
    /// Joining as a business, or a business member's own details (migration 87): its name, ABN and GST go with them.
    public var business = false
    public var company = ""
    public var abn = ""
    public var gst = false

    public init() {}

    public init(_ p: Profile?) {
        guard let p else { return }
        firstName = p.firstName ?? ""
        lastName = p.lastName ?? ""
        mobile = p.mobile ?? ""
        street = p.street ?? ""
        suburb = p.suburb ?? ""
        state = p.state ?? "QLD"
        postcode = p.postcode ?? ""
        intent = p.intent ?? "buy"
        business = p.isBusiness
        company = p.companyName ?? ""
        abn = p.abn ?? ""
        gst = p.gstRegistered
    }

    var json: JSON {
        var j: [String: JSON] = ["first_name": .string(firstName), "last_name": .string(lastName), "mobile": .string(mobile), "street": .string(street),
                                 "suburb": .string(suburb), "state": .string(state), "postcode": .string(postcode), "intent": .string(intent)]
        if !dob.isEmpty { j["dob"] = .string(dob) }
        if business {
            j["membership"] = .string("business")
            j["company"] = .string(company)
            j["abn"] = .string(abn)
            j["gst"] = .bool(gst)
        }
        return .object(j)
    }
}

/// A date of birth: asked for as they join, to see they're 18, and never kept (migration 183). Asked for again only when the name on the
/// account changes, or when the API says so (BIRTHDAY in src/lib/memberWords.ts; held by app.json's sameName and newName cases).
public enum Birthday {
    /// Whether two are the same name: its letters, however they're spaced, hyphenated or capitalised (sameName()).
    public static func sameName(_ a: String?, _ b: String?) -> Bool { letters(a) == letters(b) }

    private static func letters(_ s: String?) -> String {
        var out = String.UnicodeScalarView()
        for u in (s ?? "").unicodeScalars {
            switch u.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: out.append(u)
            default: continue
            }
        }
        return String(out).lowercased()
    }

    /// Whether what's been typed is another name for an account that has one (newName()).
    public static func newName(done: Bool, first: String?, last: String?, typedFirst: String, typedLast: String) -> Bool {
        done && (!sameName(typedFirst, first) || !sameName(typedLast, last))
    }

    public static func renames(_ p: Profile?, _ d: Details) -> Bool {
        newName(done: p?.detailsDone == true, first: p?.firstName, last: p?.lastName, typedFirst: d.firstName, typedLast: d.lastName)
    }

    /// Whether the form asks for it: `refused` when the API has.
    public static func asked(_ p: Profile?, _ d: Details, refused: Bool) -> Bool { refused || p?.detailsDone != true || renames(p, d) }
}

/// The member's own calls: signing in and joining, their account, alerts, watchlist and balance. Each runs as the member
/// (the API checks everything again), and the API's refusals come back in its own words.
extension TyrebiterAPI {
    func session(_ data: Data) async throws -> SessionAnswer {
        let a = try decode(SessionAnswer.self, data)
        if let t = a.session { await auth.set(t) }
        return a
    }

    func said(_ data: Data) -> String? {
        struct Said: Decodable { var message: String? }
        return (try? JSONDecoder().decode(Said.self, from: data))?.message
    }

    // MARK: signing in and joining

    public func signIn(email: String, password: String) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/signin", body: ["email": .string(email), "password": .string(password)]))
    }

    /// Joining: { confirm } when we've emailed a code (the usual), or signed in straight away; each field's problem otherwise.
    public func join(email: String, password: String, creator: String, terms: Bool) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/join",
                                         body: ["email": .string(email), "password": .string(password), "creator": .string(creator), "terms": .bool(terms)]))
    }

    public func joinCode(email: String, code: String) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/join/verify", body: ["email": .string(email), "code": .string(code)]))
    }

    public func joinResend(email: String) async throws -> String {
        said(try await call("POST", "/api/auth/join/resend", body: ["email": .string(email)])) ?? ""
    }

    public func forgot(email: String) async throws -> ResetSent {
        try JSONDecoder().decode(ResetSent.self, from: try await call("POST", "/api/auth/forgot", body: ["email": .string(email)]))
    }

    /// The reset code: signed in, to choose a new password.
    public func forgotCode(email: String, code: String) async throws -> SessionAnswer {
        try await session(try await call("POST", "/api/auth/forgot/verify", body: ["email": .string(email), "code": .string(code)]))
    }

    public func setPassword(_ password: String) async throws -> String {
        said(try await call("POST", "/api/auth/password", body: ["password": .string(password)])) ?? ""
    }

    /// A new email: what the API said, and whether a code went to the new address (our own sign-in) to enter next.
    public func changeEmail(_ email: String) async throws -> EmailChange {
        try decode(EmailChange.self, try await call("POST", "/api/auth/email", body: ["email": .string(email)]))
    }

    /// Signed out here and at the sign-in service (this session's refresh token stops working), whatever happens.
    public func signOut() async {
        let t = await auth.current
        _ = try? await raw("POST", "/api/auth/signout", body: t.map { ["refresh_token": .string($0.refresh)] }, token: t?.access)
        await auth.set(nil)
    }

    // MARK: the account

    public func me() async throws -> Me { try decode(Me.self, try await call("GET", "/api/me?watched=1")) }

    /// The details form: each field's problem comes back in `fields`.
    public func saveDetails(_ d: Details) async throws { _ = try await call("POST", "/api/profile", body: d.json) }

    public func sendMobileCode() async throws { _ = try await call("POST", "/api/verify/send", body: [:]) }

    public func checkMobileCode(_ code: String) async throws { _ = try await call("POST", "/api/verify/check", body: ["code": .string(code)]) }

    public func setMemberName(_ name: String) async throws { _ = try await call("POST", "/api/member-name", body: ["name": .string(name)]) }

    /// A business membership's details, or a personal member switching to one, for good (`switching`: their word that
    /// they know it can't be changed back; migration 87).
    public func saveBusiness(company: String, abn: String, gst: Bool, switching: Bool) async throws {
        _ = try await call("POST", "/api/account/business",
                           body: ["company": .string(company), "abn": .string(abn), "gst": .bool(gst), "switch": .bool(switching)])
    }

    /// What would stop the account being deleted right now.
    public func deletionBlockers() async throws -> [String] {
        struct Blockers: Decodable { var blockers: [String]? }
        return try decode(Blockers.self, try await call("GET", "/api/account/delete")).blockers ?? []
    }

    /// Deletes the account (the API refuses with `blockers` while something's in progress), then signs out here.
    public func deleteAccount() async throws {
        _ = try await call("POST", "/api/account/delete", body: ["confirm": "DELETE"])
        await auth.set(nil)
    }

    // MARK: notifications and alerts

    public func notifications() async throws -> [Notice] { try decode([Notice].self, try await call("GET", "/api/notifications")) }

    public func markNotificationsRead() async throws { _ = try await call("POST", "/api/notifications/read", body: [:], once: true) }

    public func notifySettings() async throws -> NotifySettings { try decode(NotifySettings.self, try await call("GET", "/api/notify-settings")) }

    /// Each kind's push and email (the marketplace never texts), and the reminder a new watch takes.
    public func saveNotifySettings(_ notify: [String: [String: Bool]], remindDefault: Int?) async throws {
        let kinds: [String: JSON] = notify.mapValues { ch in .object(ch.mapValues(JSON.bool)) }
        _ = try await call("POST", "/api/notify-settings", body: ["notify": .object(kinds), "remindDefault": .of(remindDefault)])
    }

    /// The app on this phone gets alerts: its token for Apple's push service (or the sandbox's, from a development build).
    public func registerPush(token: String, platform: String, service: String, version: String) async throws {
        _ = try await call("POST", "/api/push", body: ["token": .string(token), "platform": .string(platform), "service": .string(service), "version": .string(version)])
    }

    public func removePush(token: String) async {
        _ = try? await call("DELETE", "/api/push", body: ["token": .string(token)])
    }

    // MARK: the watchlist

    public func watchlist() async throws -> Watchlist { try decode(Watchlist.self, try await call("GET", "/api/watchlist")) }

    public func watch(_ lotId: Int64, on: Bool) async throws { _ = try await call("POST", "/api/watch", body: ["lotId": .number(Double(lotId)), "on": .bool(on)]) }

    /// The reminder before it closes (1, 12 or 24 hours, or none), and whether it's the choice for every new watch too.
    public func remind(_ lotId: Int64, hours: Int?, always: Bool = false) async throws {
        var body: [String: JSON] = ["lotId": .number(Double(lotId)), "remindHours": .of(hours)]
        if always { body["always"] = true }
        _ = try await call("POST", "/api/watch", body: .object(body))
    }

    /// A private note on a watched listing (nothing at all clears it).
    public func note(_ lotId: Int64, _ text: String) async throws {
        _ = try await call("POST", "/api/watch", body: ["lotId": .number(Double(lotId)), "note": .string(text)])
    }

    public func deleteSearch(_ id: String) async throws { _ = try await call("DELETE", "/api/saved-searches", body: ["id": .string(id)]) }

    public func favourite(_ name: String, on: Bool) async throws { _ = try await call("POST", "/api/favourites", body: ["name": .string(name), "on": .bool(on)]) }

    // MARK: the balance

    public func balance() async throws -> Balance { try decode(Balance.self, try await call("GET", "/api/balance")) }

    /// A top-up: by PayID or bank transfer it waits for the money (our details and its reference); by card in test mode
    /// it's paid at once.
    public func topUp(amount: Double, method: String) async throws -> TopupStarted {
        try decode(TopupStarted.self, try await call("POST", "/api/balance", body: ["op": "topup", "amount": .number(amount), "method": .string(method)]))
    }

    public func cancelTopUp(_ id: Int64) async throws { _ = try await call("POST", "/api/balance", body: ["op": "cancel-topup", "id": .number(Double(id))]) }

    public func withdraw(amount: Double, name: String, bsb: String, account: String) async throws {
        _ = try await call("POST", "/api/balance",
                           body: ["op": "withdraw", "amount": .number(amount), "name": .string(name), "bsb": .string(bsb), "account": .string(account)])
    }

    public func cancelWithdrawal(_ id: Int64) async throws { _ = try await call("POST", "/api/balance", body: ["op": "cancel-withdrawal", "id": .number(Double(id))]) }
}
