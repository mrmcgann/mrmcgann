import Foundation

/// One of the categories on Discover, in the reference site's order (Resources/shared.json, exported from the shared rules).
public struct Category: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var label: String
    public var short: String
    public var backdrop: String
    public var silhouette: String
    /// Parts and gear (car, motorbike and boat parts, motorbike helmets and clothing, car stereos): listed free, sold with
    /// a success fee, described by condition and type, then `rows` (migration 155).
    public var parts: Bool
    public var kinds: [String: String]
    /// Parts and gear: what a part suits ("Suits": its make and model), or its own brand, model or size.
    public var rows: [PartRow]
    public var id: String { key }

    /// One of those rows: its label and which of the listing's own columns it's made of.
    public struct PartRow: Decodable, Sendable, Hashable {
        public var label: String
        public var of: [String]

        public init(label: String, of: [String]) { self.label = label; self.of = of }
    }

    enum CodingKeys: String, CodingKey { case key, label, short, backdrop, silhouette, parts, kinds, rows }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
        short = try c.decode(String.self, forKey: .short)
        backdrop = try c.decode(String.self, forKey: .backdrop)
        silhouette = try c.decode(String.self, forKey: .silhouette)
        parts = try c.decodeIfPresent(Bool.self, forKey: .parts) ?? false
        kinds = try c.decodeIfPresent([String: String].self, forKey: .kinds) ?? [:]
        rows = try c.decodeIfPresent([PartRow].self, forKey: .rows) ?? []
    }
}

/// A state's clock, and the name we give it ("Perth time").
public struct Zone: Decodable, Sendable, Hashable {
    public var tz: String
    public var name: String

    public init(tz: String, name: String) { self.tz = tz; self.name = name }
}

/// A value and its words ("buy", "Buy"; 12, "12 hours before").
public struct Choice<Value: Decodable & Sendable & Hashable>: Decodable, Sendable, Hashable {
    public var value: Value
    public var label: String

    enum CodingKeys: String, CodingKey { case value, key, kind, hours, label }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = try c.decode(String.self, forKey: .label)
        if let v = try? c.decode(Value.self, forKey: .value) { value = v }
        else if let v = try? c.decode(Value.self, forKey: .key) { value = v }
        else if let v = try? c.decode(Value.self, forKey: .kind) { value = v }
        else { value = try c.decode(Value.self, forKey: .hours) }
    }
}

/// Joining (src/lib/memberWords.ts JOIN_WORDS and the rest): each step's heading and line, the box ticked to join, what
/// a free account gives, and why someone's here.
public struct JoinWords: Decodable, Sendable, Hashable {
    public var text: [String: String]
    public var agree: [String: String]
    public var perks: [String]
    public var note: String
    public var side: [String: [String]]
    public var intents: [Choice<String>]

    enum CodingKeys: String, CodingKey { case agree, perks, note, side, intents }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        agree = c.or(.agree, [:])
        perks = c.or(.perks, [])
        note = c.or(.note, "")
        side = c.or(.side, [:])
        intents = c.or(.intents, [])
        // the steps' words are the rest of the object's text
        text = ((try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:]).compactMapValues(\.string)
    }

    public subscript(_ key: String) -> String { text[key] ?? "" }
}

/// My Tyrebiter's rows and the settings' words.
public struct AccountWords: Decodable, Sendable, Hashable {
    public var rows: [String: [String: String]]
    public var settings: [String: String]
    public var purchasesTitle: String
    public var purchasesEmpty: String
    public var sellingLine: String
    /// Personal and business memberships (migration 87).
    public var membership: MembershipWords?
    /// A date of birth (BIRTHDAY): what it's called, and why it's asked for.
    public var birthday: WordSet

    enum CodingKeys: String, CodingKey { case rows, settings, purchasesTitle, purchasesEmpty, sellingLine, membership, birthday }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        rows = c.or(.rows, [:])
        settings = c.or(.settings, [:])
        purchasesTitle = c.or(.purchasesTitle, "")
        purchasesEmpty = c.or(.purchasesEmpty, "")
        sellingLine = c.or(.sellingLine, "")
        membership = c.maybe(.membership)
        birthday = c.or(.birthday, WordSet())
    }
}

/// Personal and business memberships (migration 87; MEMBERSHIPS and MEMBERSHIP_WORDS in src/lib/memberWords.ts): the
/// join page's choice, a business's details, My Tyrebiter's Membership panel and List an item's line.
public struct MembershipWords: Decodable, Sendable, Hashable {
    /// A kind of membership: its value ("personal", "business"), its name and what it's for.
    public struct Kind: Decodable, Sendable, Hashable {
        public var value: String
        public var label: String
        public var line: String
    }

    public var kinds: [Kind]
    var text: [String: String]

    enum CodingKeys: String, CodingKey { case kinds }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kinds = c.or(.kinds, [])
        // the rest of the object's text
        text = ((try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:]).compactMapValues(\.string)
    }

    public subscript(_ key: String) -> String { text[key] ?? "" }
}

/// The alerts a member chooses, in the order the settings list them, and what always goes out.
public struct AlertWords: Decodable, Sendable, Hashable {
    public var kinds: [String]
    public var rows: [Choice<String>]
    public var note: String
    /// The kinds that only ever come by email (a business's automatic reply, migration 79): no push switch for them.
    public var emailOnly: [String]

    enum CodingKeys: String, CodingKey { case kinds, rows, note, emailOnly }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kinds = c.or(.kinds, [])
        rows = c.or(.rows, [])
        note = c.or(.note, "")
        emailOnly = c.or(.emailOnly, [])
    }
}

/// A reminder's choice: the hours, or none.
public struct RemindChoice: Decodable, Sendable, Hashable {
    public var hours: Int?
    public var label: String
}

/// Watchlist reminders and favourite sellers (src/lib/reminders.ts).
public struct RemindWords: Decodable, Sendable, Hashable {
    public var choices: [RemindChoice]
    public var short: [RemindChoice]
    /// what the choice is for: "Remind me before it closes"
    public var label: String
    public var always: String
    public var alwaysSaved: String
    public var failed: String
    public var hint: String
    public var favouriteHint: String
    public var noteMax: Int

    enum CodingKeys: String, CodingKey { case choices, short, label, always, alwaysSaved, failed, hint, favouriteHint, noteMax }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        choices = c.or(.choices, [])
        short = c.or(.short, [])
        label = c.or(.label, "")
        always = c.or(.always, "")
        alwaysSaved = c.or(.alwaysSaved, "")
        failed = c.or(.failed, "")
        hint = c.or(.hint, "")
        favouriteHint = c.or(.favouriteHint, "")
        noteMax = c.or(.noteMax, 500)
    }
}

/// The watchlist (src/lib/buyWords.ts): its tabs and sorts, and what each part says when it's empty.
public struct WatchWords: Decodable, Sendable, Hashable {
    public var tabs: [Choice<String>]
    public var sorts: [Choice<String>]
    public var empty: [String]
    public var searchesEmpty: String
    public var sellersEmpty: String
    public var noteHint: [String: String]
    public var noteAdd: String
    public var notePlaceholder: String
    public var back: String
    public var failed: String

    enum CodingKeys: String, CodingKey { case tabs, sorts, empty, searchesEmpty, sellersEmpty, noteHint, noteAdd, notePlaceholder, back, failed }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tabs = c.or(.tabs, [])
        sorts = c.or(.sorts, [])
        empty = c.or(.empty, [])
        searchesEmpty = c.or(.searchesEmpty, "")
        sellersEmpty = c.or(.sellersEmpty, "")
        noteHint = c.or(.noteHint, [:])
        noteAdd = c.or(.noteAdd, "")
        notePlaceholder = c.or(.notePlaceholder, "")
        back = c.or(.back, "")
        failed = c.or(.failed, "")
    }
}

/// A set of words as the website exports it: its sentences by name, its lists ("ack", "kinds") and its maps ("steps").
public struct WordSet: Decodable, Sendable, Hashable {
    public var text: [String: String]
    public var lists: [String: [String]]
    public var maps: [String: [String: String]]

    public init(text: [String: String] = [:], lists: [String: [String]] = [:], maps: [String: [String: String]] = [:]) {
        self.text = text; self.lists = lists; self.maps = maps
    }

    public init(from decoder: Decoder) throws {
        let all = (try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:]
        text = all.compactMapValues(\.string)
        lists = all.compactMapValues { v in
            if case let .array(a) = v { return a.compactMap(\.string) }
            return nil
        }
        maps = all.compactMapValues { v in
            if case let .object(o) = v { return o.compactMapValues(\.string) }
            return nil
        }
    }

    public subscript(_ key: String) -> String { text[key] ?? "" }
    public func list(_ key: String) -> [String] { lists[key] ?? [] }
    public func map(_ key: String) -> [String: String] { maps[key] ?? [:] }
}

/// Buying's words (src/lib/buyWords.ts, marketplace.ts, listing.ts): the bid box, confirming, Buy Now, the closed
/// states, offers, questions, reporting a concern, a purchase, paying the seller, and the consumer-rights words for
/// each kind of seller (never typed into an app).
public struct BuyWords: Decodable, Sendable, Hashable {
    public var gate: WordSet
    public var bid: WordSet
    public var confirm: WordSet
    /// A bid or an auto-bid (migration 154): the sentences `Bidding` fills.
    public var bidding: WordSet
    public var buyNow: WordSet
    public var closed: WordSet
    public var offer: WordSet
    public var question: WordSet
    public var report: WordSet
    public var purchase: WordSet
    /// The listing page's own lines: unregistered, no buyer fees, GST included.
    public var lot: WordSet
    /// An asking-price listing's (migration 64): its price, contacting the seller, buying safely.
    public var asking: WordSet
    /// How an asking price shows (migration 164): plus GST with the full price beside it, or on application (PRICE_WAYS).
    public var priceWays: WordSet
    /// A business's offer to the members watching its listing (migration 84), on the listing for a member who got it: its
    /// words, and its sentences with their blanks ("{store}", "{amount}", "{day}" and "{city}", "{what}").
    public var watchOffer: WordSet
    /// A seller's Fixed Price Offer (migration 131), for a member it was sent to, and asking for one: its words, and its
    /// sentences with their blanks ("{seller}", "{price}", "{left}", "{when}", "{title}").
    public var fixedOffer: WordSet
    /// Making an offer on a private seller's open listing (migration 150): its words, its sentences with their blanks
    /// ("{price}", "{counter}", "{when}", "{min}", "{max}", "{left}", "{most}", "{title}") and why one closed ("why"); a
    /// listing sold by one, which never says for how much; and a sale the two of them arrange (no account to pay into).
    public var makeOffer: WordSet
    public var soldByOffer: WordSet
    public var arrange: WordSet
    /// A sale that falls through (migration 142): what the seller says, and the buyer's answer; its sentences with their
    /// blanks ("{note}", "{when}", "{money}", "{max}", "{on}", "{days}") and what each reason says ("said").
    public var fellThrough: WordSet
    /// Buy Now only, with a quantity (migration 89): the listing's box and its confirming step.
    public var buyOnly: WordSet
    /// Shipping (migration 90): choosing how to get it, the address, the totals and the seller sending a cost; and the
    /// listing's own shipping words.
    public var delivery: WordSet
    public var ship: WordSet
    /// Shipping by destination (migration 94): where an option can deliver to, choosing where you're delivering to (under
    /// Refine), and a card's fixed shipping lines.
    public var shipDests: [String]
    public var deliverTo: WordSet
    public var cardShip: WordSet
    /// Problems with a trade (migration 96): cancelling one that isn't sent and its refund, and a dispute report's words.
    public var cancel: WordSet
    public var dispute: DisputeWords
    /// A business's enquiry forms (migration 79): a viewing request and a trade-in, and the kinds in the form's order.
    public var enquiry: WordSet
    public var enquiryKinds: [Choice<String>]
    /// The card's mark for a store's listing on sale (migration 67): "On sale" (when it's under 5% off).
    public var onSale: String
    public var seePurchase: String
    public var reserveNote: String
    public var safe: String
    public var paySteps: [String]
    public var payWarning: String
    /// The consumer-rights paragraph and line, by the seller's kind ("private", "business").
    public var rights: [String: String]
    public var rightsLine: [String: String]

    enum CodingKeys: String, CodingKey {
        case gate, bid, confirm, buyNow, closed, offer, question, report, purchase, lot, asking, buyOnly, delivery, ship, enquiry, enquiryKinds, onSale, seePurchase, reserveNote, safe, paySteps, payWarning, rights, rightsLine
        case priceWays, bidding, shipDests, deliverTo, cardShip, cancel, dispute, watchOffer, fixedOffer, makeOffer, soldByOffer, arrange, fellThrough
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        gate = c.or(.gate, WordSet())
        bid = c.or(.bid, WordSet())
        confirm = c.or(.confirm, WordSet())
        bidding = c.or(.bidding, WordSet())
        buyNow = c.or(.buyNow, WordSet())
        closed = c.or(.closed, WordSet())
        offer = c.or(.offer, WordSet())
        question = c.or(.question, WordSet())
        report = c.or(.report, WordSet())
        purchase = c.or(.purchase, WordSet())
        lot = c.or(.lot, WordSet())
        asking = c.or(.asking, WordSet())
        priceWays = c.or(.priceWays, WordSet())
        watchOffer = c.or(.watchOffer, WordSet())
        fixedOffer = c.or(.fixedOffer, WordSet())
        makeOffer = c.or(.makeOffer, WordSet())
        soldByOffer = c.or(.soldByOffer, WordSet())
        arrange = c.or(.arrange, WordSet())
        fellThrough = c.or(.fellThrough, WordSet())
        buyOnly = c.or(.buyOnly, WordSet())
        delivery = c.or(.delivery, WordSet())
        ship = c.or(.ship, WordSet())
        shipDests = c.or(.shipDests, [])
        deliverTo = c.or(.deliverTo, WordSet())
        cardShip = c.or(.cardShip, WordSet())
        cancel = c.or(.cancel, WordSet())
        dispute = c.or(.dispute, DisputeWords())
        enquiry = c.or(.enquiry, WordSet())
        enquiryKinds = c.or(.enquiryKinds, [])
        onSale = c.or(.onSale, "")
        seePurchase = c.or(.seePurchase, "")
        reserveNote = c.or(.reserveNote, "")
        safe = c.or(.safe, "")
        paySteps = c.or(.paySteps, [])
        payWarning = c.or(.payWarning, "")
        rights = c.or(.rights, [:])
        rightsLine = c.or(.rightsLine, [:])
    }

    /// The consumer-rights paragraph for a listing's seller (a business, or a private owner).
    public func rights(_ sellerType: String?) -> String { rights[sellerType == "business" ? "business" : "private"] ?? "" }
    public func rightsLine(_ sellerType: String?) -> String { rightsLine[sellerType == "business" ? "business" : "private"] ?? "" }
}

/// Feedback after a sale (src/lib/feedback.ts): the ratings and their colours, the rules, what's asked for, how long.
public struct FeedbackWords: Decodable, Sendable, Hashable {
    public struct Rating: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
        public var tone: String
    }

    public var ratings: [Rating]
    public var rules: [String]
    public var ask: [String: String]
    public var notRemoved: String
    public var promise: String
    public var commentMax: Int
    public var changeDays: Int
    public var days: Int

    enum CodingKeys: String, CodingKey { case ratings, rules, ask, notRemoved, promise, commentMax, changeDays, days }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ratings = c.or(.ratings, [])
        rules = c.or(.rules, [])
        ask = c.or(.ask, [:])
        notRemoved = c.or(.notRemoved, "")
        promise = c.or(.promise, "")
        commentMax = c.or(.commentMax, 280)
        changeDays = c.or(.changeDays, 30)
        days = c.or(.days, 60)
    }

    public func rating(_ key: String) -> Rating? { ratings.first { $0.key == key } }
}

/// The balance (src/lib/balance.ts): what authentication unlocks, what it pays, its lines and how a top-up is paid.
public struct BalanceWords: Decodable, Sendable, Hashable {
    public var unlocks: [String]
    public var pays: String
    public var entries: [String: String]
    public var methods: [String: String]
    public var check: [String]
    public var arrives: String
    public var gstLine: String
    /// Refunds of our fees (migration 142): where each went ("to"), and where it's written down ("{number}", "{month}").
    public var refunds: WordSet
    /// A cash-out that isn't paid straight away (migration 181): until when ("{when}") and why, or that we're checking it.
    public var cashout: WordSet

    enum CodingKeys: String, CodingKey { case unlocks, pays, entries, methods, check, arrives, gstLine, refunds, cashout }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        unlocks = c.or(.unlocks, [])
        pays = c.or(.pays, "")
        entries = c.or(.entries, [:])
        methods = c.or(.methods, [:])
        check = c.or(.check, [])
        arrives = c.or(.arrives, "")
        gstLine = c.or(.gstLine, "")
        refunds = c.or(.refunds, WordSet())
        cashout = c.or(.cashout, WordSet())
    }
}

public struct SharedWords: Decodable, Sendable, Hashable {
    public var pickup: [String: String]
    public var pay: [String: String]
    public var authFree: String
    public var featured: String
    /// The header's words, the reference site's (src/lib/marketplace.ts HEADER_WORDS): "Log in", "Sign up", "Log out", "Start a listing".
    public var header: [String: String]
    /// "All categories", after Discover's six tiles.
    public var allCategories: String
    /// Signing in and joining's words (src/lib/authWords.ts): the API answers in them too.
    public var auth: [String: String]
    /// Logging in's buttons and headings (AUTH_LABELS): the second step, passkeys, "Use another way".
    public var authLabels: [String: String]
    /// Log-in and security's words (LOGIN_SECURITY).
    public var loginSecurity: [String: String]
    /// What each change to an account is called (ACCOUNT_CHANGES), and each state in words ("the Northern Territory").
    public var accountChanges: [String: String]
    public var statePlaces: [String: String]
    public var passwordMin: Int
    public var emailPattern: String
    public var join: JoinWords?
    public var account: AccountWords?
    public var notifications: [String: String]
    public var alerts: AlertWords?
    public var remind: RemindWords?
    public var watch: WatchWords?
    public var balance: BalanceWords?
    public var deleteAccount: [String: String]
    /// The states a member's address can be in.
    public var states: [String]
    public var buy: BuyWords?
    public var feedback: FeedbackWords?
    /// Selling: List an item's steps, fields and words, and how a listing is shown.
    public var sell: SellWords?
    /// My listings: the tabs, each status, deciding, the reserve, questions, the sale and editing a live listing.
    public var mine: MineWords?
    /// Search: the orders, every filter's choices and words, what each category shows, and saving a search.
    public var search: SearchWords?
    /// The screen an app too old to use shows.
    public var update: UpdateWords?
    /// Stores: the list and a store's page.
    public var stores: StoreWords?
    /// Compare: the tick, the tray and the screen.
    public var compare: CompareWords?
    /// The legal documents' pages and Help: their own words (the documents are the API's).
    public var legal: LegalWords?
    /// Finance and insurance: the pages', the listing's box and "Ask them to call me" (the law's own words among them).
    public var finance: FinanceWords?
    /// 360° spins (migration 88): the viewer's words and the tag on a card ("{title}", "{pct}" and "{deg}" filled in), and
    /// its 360° photo of the inside's (migration 136).
    public var spins: [String: String]
    /// The inside's view (migration 136): how wide it starts, how far it zooms, how far it looks up and down.
    public var insides: InsideRules
    /// When the app can't reach Tyrebiter (docs/legal-basis.md section 59): the banner's words and the status page's.
    public var status: ReachWords?
    /// Keeping on when an answer doesn't come (src/lib/steady.ts).
    public var steady: SteadyWords?
    /// Live prices (src/lib/livePrices.ts).
    public var live: LiveRules?
    /// Ads in the apps (migration 121; register section 69): the label, "About this ad", reporting one, and the spots' sizes.
    public var ads: AdWords?
    /// Recently viewed (migration 122): its screen's words, its limits, and Discover's Look again.
    public var recent: RecentWords?
    /// Saved searches that say how many listings are new (migration 153): Discover's row, the counts and the results' line.
    public var saved: SavedWords?
    /// A listing's YouTube video (migration 124): List an item's words, the listing's, and how a link is read.
    public var video: VideoWords?
    /// Saved cards (migration 132): the screen's words, the brands' names, and paying with one.
    public var cards: CardsWords?
    /// AutoPay (migration 133): the balance's lines and the plan picker's, and its limits.
    public var autopay: AutoPayWords?
    /// Shipping templates (migrations 92 to 94): their screen's words, what a seller chooses from, and a new one's start.
    public var templates: TemplateWords?
    /// Monthly invoicing (migration 82): its name in the menu, and paying a listing fee on the account.
    public var invoicing: InvoicingWords?
    /// Search by photo (register section 82): the camera's sheet, the results' line, and what the API says.
    public var photo: PhotoWords?
    /// Listings you might like (migration 134): Discover's row, how many it asks for, and its switch on Recently viewed.
    public var suggest: SuggestWords?
    /// Live chat (migration 137): the buyer's words, why someone can't start one, reporting one, and how often it asks.
    public var chat: ChatWords?
    /// A message that reads like a known scam (migration 186): what's said under it to whoever it was written to.
    public var scam: ScamWords?
    /// Help writing a listing (register section 92): "Write it for me" and the price guide in List an item.
    public var listHelp: ListHelpWords?
    /// Hotspots on 360° spins (migration 144): each kind's name and colour, and the viewer's words.
    public var spots: SpotWords?
    /// A vehicle's background check (migration 157): a listing's, its seller's, a purchase's, and what a listing asks for.
    public var background: BackgroundWords?
    /// A car's safety and fuel ratings on its listing (migration 158).
    public var carRatings: CarRatingsWords?
    /// New, a demonstrator or used (migration 168): the row's name on a listing, and each in a word.
    public var condition: ConditionWords?
    /// Reviews & advice (migration 168): its sections, the pages' words, and what a piece without a picture shows.
    public var reading: ReadingWords?
    /// The New Car Showroom (migration 168): its pages' words, and what a version of a model can say.
    public var showroom: ShowroomWords?
    /// What's bought on its own (migration 159): how it's paid for.
    public var services: ServicePayWords?
    /// Before you buy (migration 160): the rows under a listing's check, the inspections and mechanics screens, and the
    /// vehicle history reports a member's bought.
    public var beforeYouBuy: BeforeYouBuyWords?
    /// Value my car (migration 161): the page's words, the kinds it prices, and valuing by number plate.
    public var value: ValueWords?
    /// Shipping estimates and Book a courier (migration 162).
    public var courier: CourierWords?
    /// A business's pin on the map (migration 166): its page's and its listings'.
    public var map: MapWords?
    /// A business making its listings' 360° spins in the app (build 17): taking one, its inside, its hotspots, and the blur.
    public var spinMake: SpinMakeWords?
    /// What can be done from an alert itself (migration 174): its buttons, and an answer typed in one that didn't go.
    public var acts: AlertActWords?
    /// Siri: what it answers about their bids and listings, and its part of the Alerts page.
    public var siri: SiriWords?
    /// The watch app's own words (in its own copy of this list only).
    public var wrist: WordSet?

    enum CodingKeys: String, CodingKey {
        case pickup, pay, authFree, featured, header, allCategories, auth, authLabels, loginSecurity, accountChanges, statePlaces, passwordMin, emailPattern, join, account, notifications, alerts, remind, watch, balance, deleteAccount, states
        case buy, feedback, sell, mine, search, update, stores, compare, legal, finance, spins, insides, status, steady, live, ads, recent, saved, video, cards, autopay, templates, invoicing, photo, suggest, chat, scam, listHelp, spots, background, carRatings, condition, reading, showroom, services, beforeYouBuy, value, courier, map, spinMake, acts, siri, wrist
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pickup = c.or(.pickup, [:])
        pay = c.or(.pay, [:])
        authFree = c.or(.authFree, "")
        featured = c.or(.featured, "Featured")
        header = c.or(.header, [:])
        allCategories = c.or(.allCategories, "All categories")
        auth = c.or(.auth, [:])
        authLabels = c.or(.authLabels, [:])
        loginSecurity = c.or(.loginSecurity, [:])
        accountChanges = c.or(.accountChanges, [:])
        statePlaces = c.or(.statePlaces, [:])
        passwordMin = c.or(.passwordMin, 10)
        emailPattern = c.or(.emailPattern, #"^\S+@\S+\.\S+$"#)
        join = c.maybe(.join)
        account = c.maybe(.account)
        notifications = c.or(.notifications, [:])
        alerts = c.maybe(.alerts)
        remind = c.maybe(.remind)
        watch = c.maybe(.watch)
        balance = c.maybe(.balance)
        deleteAccount = c.or(.deleteAccount, [:])
        states = c.or(.states, ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "NT", "ACT"])
        buy = c.maybe(.buy)
        feedback = c.maybe(.feedback)
        sell = c.maybe(.sell)
        mine = c.maybe(.mine)
        search = c.maybe(.search)
        update = c.maybe(.update)
        stores = c.maybe(.stores)
        compare = c.maybe(.compare)
        legal = c.maybe(.legal)
        finance = c.maybe(.finance)
        spins = c.or(.spins, ["tag": "360°"])
        insides = c.or(.insides, InsideRules.standard)
        status = c.maybe(.status)
        steady = c.maybe(.steady)
        live = c.maybe(.live)
        ads = c.maybe(.ads)
        recent = c.maybe(.recent)
        saved = c.maybe(.saved)
        video = c.maybe(.video)
        cards = c.maybe(.cards)
        autopay = c.maybe(.autopay)
        templates = c.maybe(.templates)
        invoicing = c.maybe(.invoicing)
        photo = c.maybe(.photo)
        suggest = c.maybe(.suggest)
        chat = c.maybe(.chat)
        scam = c.maybe(.scam)
        listHelp = c.maybe(.listHelp)
        spots = c.maybe(.spots)
        background = c.maybe(.background)
        carRatings = c.maybe(.carRatings)
        condition = c.maybe(.condition)
        reading = c.maybe(.reading)
        showroom = c.maybe(.showroom)
        services = c.maybe(.services)
        beforeYouBuy = c.maybe(.beforeYouBuy)
        value = c.maybe(.value)
        courier = c.maybe(.courier)
        map = c.maybe(.map)
        spinMake = c.maybe(.spinMake)
        acts = c.maybe(.acts)
        siri = c.maybe(.siri)
        wrist = c.maybe(.wrist)
    }

    /// One of signing in's words ("tooMany"), with its blanks filled ("{email}").
    public func auth(_ key: String, _ blanks: [String: String] = [:]) -> String {
        Words.fill(auth[key] ?? "", blanks)
    }

    /// One of logging in's buttons or headings ("checkTitle", "passkeyLogin").
    public func label(_ key: String) -> String { authLabels[key] ?? "" }

    /// One of the 360° spin's words ("hint"), with its blanks filled ("{title}").
    public func spin(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(spins[key] ?? "", blanks) }

    /// One of Log-in and security's words ("gateButton"), with its blanks filled ("{n}").
    public func security(_ key: String, _ blanks: [String: String] = [:]) -> String {
        Words.fill(loginSecurity[key] ?? "", blanks)
    }
}

/// New, a demonstrator or used (migration 168; src/lib/newOrUsed.ts): the row's name on a listing, and each in a word.
public struct ConditionWords: Decodable, Sendable, Hashable {
    public var label: String
    var words: [String: String]

    enum CodingKeys: String, CodingKey { case label, words }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = c.or(.label, "")
        words = c.or(.words, [:])
    }

    /// "New", "Demonstrator", "Used", or nil for one that doesn't say (conditionWord()).
    public func word(_ condition: String?) -> String? { condition.flatMap { words[$0] } }

    /// What a card says (conditionTag()): a part's either way, a vehicle's only when it's new or a demonstrator, since most
    /// are used.
    public func tag(_ condition: String?, part: Bool) -> String? { condition == "used" && !part ? nil : word(condition) }
}

/// What the app shares with the website (exported from src/lib by api/tools/export-shared.mjs): categories, clocks, words.
public struct Shared: Decodable, Sendable {
    public var categories: [Category]
    public var zones: [String: Zone]
    public var words: SharedWords
    /// the reference site's six home tiles, in its order (HOME_TILES): Discover's row, then "All categories".
    public var homeTiles: [String] = []
    /// Photos at the size they're shown (src/lib/photoSizes.ts): the widths and which addresses; none, every photo as it is.
    public var photos: PhotoSizes?

    enum CodingKeys: String, CodingKey { case categories, zones, words, homeTiles, photos }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        categories = try c.decode([Category].self, forKey: .categories)
        zones = try c.decode([String: Zone].self, forKey: .zones)
        words = try c.decode(SharedWords.self, forKey: .words)
        homeTiles = (try? c.decodeIfPresent([String].self, forKey: .homeTiles)) ?? []
        photos = try? c.decodeIfPresent(PhotoSizes.self, forKey: .photos)
    }

    /// The home tiles' categories, in their order.
    public var tiles: [Category] { homeTiles.compactMap { category($0) } }

    public static func load(_ data: Data) throws -> Shared { try JSONDecoder().decode(Shared.self, from: data) }

    public func category(_ key: String?) -> Category? { categories.first { $0.key == key } }

    /// A kind's label ("ute" -> "Ute"), as the website's kindLabel(): the category's own kinds, else the kind as it is.
    public func kindLabel(_ category: String?, _ kind: String?) -> String? {
        guard let kind, !kind.isEmpty else { return nil }
        if let cat = self.category(category) { return cat.kinds[kind] ?? kind }
        for cat in categories { if let label = cat.kinds[kind] { return label } }
        return kind
    }

    /// A state's clock: Queensland's when the state is unknown.
    public func zone(_ state: String?) -> Zone {
        zones[state?.uppercased() ?? ""] ?? zones["QLD"] ?? Zone(tz: "Australia/Brisbane", name: "Brisbane")
    }
}
