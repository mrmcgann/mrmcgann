import Foundation

// List an item in the app (migration 52; phase 3, part 3), the website's own steps: the category and kind, the details,
// photos, the price (an auction, or an asking price: migration 64), pick-up and payment, then the seller's promises and
// how it's shown, paid from the balance, on a business's monthly account or by card. A draft is the website's form as it is: the API checks every step as it's saved,
// in the website's words, so the app never checks one its own way.

// MARK: the words (shared.json "words.sell", exported from src/lib)

/// A field of the details step as the app draws it (exported from detailFields() and LIST_WORDS): its label, how it's
/// entered ("text", "number", "decimal" or "choice"), its choices and its example.
public struct ListField: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var label: String
    public var input: String
    public var choices: [Choice<String>]
    public var placeholder: String
    public var hint: String
    public var max: Int?
    /// What it starts as, and what each choice means, said under them ("New or used": migration 168).
    public var start: String
    public var hints: [String: String]
    /// The choices only a business has (a demonstrator).
    var businessOnly: Set<String>
    public var id: String { key }

    enum CodingKeys: String, CodingKey { case key, label, input, choices, placeholder, hint, max, start, hints }
    private struct Only: Decodable { var value: String?; var business: Bool? }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = c.or(.label, key)
        input = c.or(.input, "text")
        choices = c.or(.choices, [])
        placeholder = c.or(.placeholder, "")
        hint = c.or(.hint, "")
        max = c.maybe(.max)
        start = c.or(.start, "")
        hints = c.or(.hints, [:])
        businessOnly = Set((c.or(.choices, []) as [Only]).filter { $0.business == true }.compactMap(\.value))
    }

    /// The choices this member has.
    public func choices(business: Bool) -> [Choice<String>] { business ? choices : choices.filter { !businessOnly.contains($0.value) } }
}

/// How it's sold: an auction, or an asking price, with what each means.
public struct SaleKindWords: Decodable, Sendable, Hashable {
    public var key: String
    public var label: String
    public var detail: String
}

/// One of the seller's promises (MARKET_SELLER_ACKS: never typed into an app).
public struct SellerAck: Decodable, Sendable, Hashable {
    public var key: String
    public var text: String
}

/// A package (what it does, the extras it includes, and what its background check covers on a vehicle) and an extra.
public struct PackageWords: Decodable, Sendable, Hashable {
    public var key: String
    public var name: String
    public var does: [String]
    public var includes: [String]
    public var check: String?
}

public struct ExtraWords: Decodable, Sendable, Hashable {
    public var key: String
    public var name: String
    public var does: String
}

/// A dealer package's words in the plan picker: each level's name, the line while it's this listing's and while it would
/// be, and what's paid already (coveredLine(), held by app.json's cases).
public struct CoveredWords: Decodable, Sendable, Hashable {
    public var levels: [String: String] = [:]
    public var paid = ""
    public var now = ""
    public var then = ""

    public init() {}

    public func line(_ c: PlanCovered) -> String {
        Words.fill(c.now ? now : then, ["name": levels[c.tier] ?? "", "used": "\(c.used ?? 0)", "limit": "\(c.limit ?? 0)"])
    }

    /// "Your Premium dealer package".
    public func paidBy(_ tier: String) -> String { Words.fill(paid, ["name": levels[tier] ?? ""]) }
}

/// Monthly invoicing's words in the apps (shared.json words.invoicing): its name in the menu, and paying on the account
/// (accountPay's cases in app.json).
public struct InvoicingWords: Decodable, Sendable, Hashable {
    public var title: String
    public var menu: [String: String]
    public var pay: [String: String]

    public subscript(_ key: String) -> String { pay[key] ?? "" }
    private func money(_ key: String, _ blank: String, _ n: Double) -> String { Words.fill(self[key], [blank: Words.moneyAuto(n)]) }
    /// "Put $49 on my account and list it".
    public func go(_ due: Double, live: Bool) -> String { money(live ? "goLive" : "go", "due", due) }
    public func full(_ room: Double) -> String { money("full", "room", max(room, 0)) }
    public func edit(_ due: Double) -> String { money("edit", "due", due) }
    public func onInvoice(_ number: String) -> String { Words.fill(self["onInvoice"], ["number": number]) }
}

/// Selling's words (src/lib/sellWords.ts, listItem.ts, listingPlans.ts): each step's, each category's kinds and fields, how
/// it's sold, picked up and paid for, the promises, the packages and extras, and the choices the app offers as chips.
public struct SellWords: Decodable, Sendable, Hashable {
    public var list: WordSet
    public var plan: WordSet
    public var gate: WordSet
    public var done: WordSet
    public var photos: WordSet
    /// List an item's headings and links (LIST_PAGE): a new listing, theirs, or editing it once it's live.
    public var page: WordSet
    public var steps: [Choice<String>]
    public var saleKinds: [SaleKindWords]
    /// The kinds each category sells by (saleKindsFor()): parts and accessories by auction or Buy Now only, the rest by
    /// auction or with an asking price (migration 89), and the most a Buy Now only listing holds.
    public var kindsFor: [String: [String]]
    public var quantityMax: Int
    public var pickups: [Choice<String>]
    public var payMethods: [Choice<String>]
    public var states: [String]
    public var kinds: [String: [Choice<String>]]
    public var ones: [String: String]
    /// A kind with a picture of its own among the suggested categories (KIND_ART: a ute for a ute, not a car).
    public var kindArt: [String: String]
    /// An example title for parts and gear, category by category (migration 155).
    public var titleExamples: [String: String]
    public var fields: [String: [ListField]]
    public var acks: [SellerAck]
    public var blank: [String: JSON]
    public var packages: [PackageWords]
    public var extras: [ExtraWords]
    public var runDaysMin: Int
    public var runDaysMax: Int
    public var defaultRunDays: Int
    public var defaultEndHour: Int
    public var subtitleMax: Int
    public var classifiedBand: Int
    public var partsBand: Int
    public var dayChips: [Int]
    public var hourChips: [Int]
    /// Shipping, one of the reference site's ways (migration 90: free, your costs, arranged after the sale, none), up to ten costs,
    /// and each item's or the order's.
    public var shipModes: [Choice<String>]
    public var shipPers: [Choice<String>]
    public var shipMax: Int
    /// Price tests (migration 145): the plan picker's usual price beside a member's own, and its line (PRICE_TEST_WORDS).
    public var priceTest: WordSet
    /// A dealer package that covers a listing (migration 75), in the plan picker.
    public var covered: CoveredWords
    /// Listing it again free, and an asking price's renewal, with their blanks (RELIST_WORDS).
    public var relist: WordSet
    /// How an asking price shows, for a dealer with a package (migration 164): the price step's choice (PRICE_STEP).
    public var priceStep: PriceStepWords

    enum CodingKeys: String, CodingKey {
        case list, plan, gate, done, photos, page, steps, saleKinds, kindsFor, quantityMax, pickups, payMethods, states, kinds, ones, kindArt, titleExamples, fields, acks, blank
        case packages, extras, runDaysMin, runDaysMax, defaultRunDays, defaultEndHour, subtitleMax, classifiedBand, partsBand, dayChips, hourChips
        case shipModes, shipPers, shipMax, priceTest, covered, relist, priceStep
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        list = c.or(.list, WordSet())
        plan = c.or(.plan, WordSet())
        gate = c.or(.gate, WordSet())
        done = c.or(.done, WordSet())
        photos = c.or(.photos, WordSet())
        page = c.or(.page, WordSet())
        steps = c.or(.steps, [])
        saleKinds = c.or(.saleKinds, [])
        kindsFor = c.or(.kindsFor, [:])
        quantityMax = c.or(.quantityMax, 1000)
        pickups = c.or(.pickups, [])
        payMethods = c.or(.payMethods, [])
        states = c.or(.states, ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"])
        kinds = c.or(.kinds, [:])
        ones = c.or(.ones, [:])
        kindArt = c.or(.kindArt, [:])
        titleExamples = c.or(.titleExamples, [:])
        fields = c.or(.fields, [:])
        acks = c.or(.acks, [])
        blank = c.or(.blank, [:])
        packages = c.or(.packages, [])
        extras = c.or(.extras, [])
        runDaysMin = c.or(.runDaysMin, 2)
        runDaysMax = c.or(.runDaysMax, 30)
        defaultRunDays = c.or(.defaultRunDays, 14)
        defaultEndHour = c.or(.defaultEndHour, 19)
        subtitleMax = c.or(.subtitleMax, 50)
        classifiedBand = c.or(.classifiedBand, 4)
        partsBand = c.or(.partsBand, 3)
        dayChips = c.or(.dayChips, [3, 5, 7, 10, 14, 21, 30])
        hourChips = c.or(.hourChips, [9, 12, 17, 18, 19, 20, 21])
        shipModes = c.or(.shipModes, [])
        shipPers = c.or(.shipPers, [])
        shipMax = c.or(.shipMax, 10)
        priceTest = c.or(.priceTest, WordSet())
        covered = c.or(.covered, CoveredWords())
        relist = c.or(.relist, WordSet())
        priceStep = c.or(.priceStep, PriceStepWords())
    }

    /// What a package does, with what its background check covers on a vehicle while they're on (migration 157): money owing
    /// too with Standard and Premium, while it can be read (packageCheck()).
    public func does(_ p: PackageWords, checks: PlanChecks?) -> [String] {
        guard let checks else { return p.does }
        let line = checks.owing ? p.check : packages.first { $0.key == "basic" }?.check
        return p.does + (line.map { [$0] } ?? [])
    }
    /// The extras a listing is offered: the promotions, and the money owing check where there is one.
    public func offered(checks: PlanChecks?) -> [ExtraWords] { extras.filter { $0.key != Plans.checkExtra || checks?.owing == true } }
    /// The extras a package already includes (listing_included()).
    public func included(_ package: String) -> [String] { packages.first { $0.key == package }?.includes ?? [] }
    /// A step's label ("Pick-up & payment").
    public func step(_ key: String) -> String { steps.first { $0.value == key }?.label ?? key }
    /// How a category can be sold, in the website's order (saleKindsFor()): never an asking price for parts, and Buy Now
    /// only for nothing else (migration 89). Whether a category is parts is the shared category's own `parts`.
    public func saleKinds(parts: Bool) -> [SaleKindWords] {
        let keys = kindsFor[parts ? "parts" : "other"] ?? saleKinds.map(\.key)
        return keys.compactMap { k in saleKinds.first { $0.key == k } }
    }
}

// MARK: a draft

/// A shipping cost as it's typed: what it's for, its price, and where it delivers to when a template says (migration 94:
/// "AU" for Australia-wide, or one state).
public struct ShipRow: Sendable, Hashable {
    public var label: String
    public var cost: String
    public var to: String?

    public init(label: String = "", cost: String = "", to: String? = nil) {
        self.label = label; self.cost = cost; self.to = Words.destOf(to)
    }
}

/// What the seller fills in, kept as the website's form is (its keys and values as the API sends them), so a new field
/// on the website never stops the app sending the rest.
public struct ListingForm: Sendable, Equatable {
    public var values: [String: JSON]

    public init(_ values: [String: JSON] = [:]) { self.values = values }

    /// The text of a field (a number shows as the website writes it).
    public func text(_ key: String) -> String {
        switch values[key] {
        case let .string(s): return s
        case let .number(n): return Words.plain(n)
        default: return ""
        }
    }

    public mutating func set(_ key: String, _ text: String) { values[key] = .string(text) }
    public func flag(_ key: String) -> Bool { values[key]?.bool ?? false }
    public mutating func set(_ key: String, flag: Bool) { values[key] = .bool(flag) }
    public func list(_ key: String) -> [String] {
        if case let .array(a) = values[key] { return a.compactMap(\.string) }
        return []
    }
    public mutating func set(_ key: String, list: [String]) { values[key] = .array(list.map(JSON.string)) }

    /// The shipping costs, as they're typed (one without a name or a price is refused by the API, in the website's words).
    public var shipping: [ShipRow] {
        get {
            guard case let .array(a) = values["shipping"] else { return [] }
            return a.map { ShipRow(label: $0["label"]?.string ?? "", cost: $0["cost"].map(Self.plain) ?? "", to: $0["to"]?.string) }
        }
        set {
            values["shipping"] = .array(newValue.map { r in
                var o: [String: JSON] = ["label": .string(r.label), "cost": .string(r.cost)]
                if let to = r.to { o["to"] = .string(to) }
                return .object(o)
            })
        }
    }

    /// A cost as it's shown in its box: what was typed, or a number as money (costText()).
    static func plain(_ cost: JSON) -> String { cost.string ?? Words.costText(cost.number) }

    /// A shipping template chosen (migration 92): its pick-up and shipping, as the listing's.
    public mutating func use(_ t: ShippingTemplate) {
        set("pickup", t.pickup)
        set("ship_free", flag: t.shipFree)
        set("ship_arrange", flag: t.shipArrange)
        set("ship_per", t.shipPer)
        shipping = t.shipping.map { ShipRow(label: $0.label, cost: Self.plain($0.raw), to: $0.to) }
    }

    /// Choosing new, a demonstrator or used (pickCondition(); `asks`: the details its category asks for): something new has
    /// never been registered, so that's answered with it while it hasn't been.
    public mutating func pick(condition: String, asks fields: [ListField]) {
        set("condition", condition)
        if condition == "new", text("registration").isEmpty, fields.contains(where: { $0.key == "registration" }) { set("registration", "unregistered") }
    }

    /// How it's shipped, as the website's form shows it (migration 90): free, the seller's costs, arranged after the sale,
    /// or none.
    public var shipMode: String { flag("ship_free") ? "free" : !shipping.isEmpty ? "costs" : flag("ship_arrange") ? "later" : "none" }

    /// Choosing a way to ship: free on its own, costs (one to fill in, if there are none), arranged after the sale, or none.
    public mutating func setShipMode(_ mode: String) {
        set("ship_free", flag: mode == "free")
        set("ship_arrange", flag: mode == "later")
        if mode == "costs" { if shipping.isEmpty { shipping = [ShipRow()] } } else { shipping = [] }
    }

    public var category: String { text("category") }
    public var json: JSON { .object(values) }
}

/// A photo of a draft: its id, where it's kept and its address, and its place (0 is the cover).
public struct ListingPhoto: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var path: String
    public var sort: Int
    public var url: String

    enum CodingKeys: String, CodingKey { case id, path, sort, url }

    public init(id: String, path: String, sort: Int, url: String) {
        self.id = id; self.path = path; self.sort = sort; self.url = url
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        path = c.or(.path, "")
        sort = c.or(.sort, 0)
        url = c.or(.url, "")
    }
}

/// The account a seller's buyers pay into, from their last listing (they check it on the last step).
public struct SellerBank: Decodable, Sendable, Equatable {
    public var name: String
    public var bsb: String
    public var account: String
    public var payid: String

    public init(name: String = "", bsb: String = "", account: String = "", payid: String = "") {
        self.name = name; self.bsb = bsb; self.account = account; self.payid = payid
    }

    enum CodingKeys: String, CodingKey { case name, bsb, account, payid }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        bsb = c.or(.bsb, "")
        account = c.or(.account, "")
        payid = c.or(.payid, "")
    }
}

/// A listing of theirs as List an item opens it: the form, its photos, whether the promises are made, the private
/// address and the account (only for an auction), how many photos it can have, and, live, what can still change.
public struct ListingDraft: Decodable, Sendable {
    public var id: Int64
    public var status: String
    public var form: ListingForm
    public var photos: [ListingPhoto]
    public var confirmed: Bool
    public var address: String
    public var addressNotes: String
    public var bank: SellerBank?
    public var mediaMax: Int
    /// A live listing until its first bid (migration 57): "open", "bids" or "closed", what stays, and when it closes.
    public var editState: String?
    public var locks: [String]
    public var closes: String?
    /// Its YouTube video's id (migration 124), and whether this seller has a store on show (a car part's video is a store's).
    public var video: String?
    public var videoStore: Bool
    /// The shipping template it's on (migration 92).
    public var shipTemplate: Int64?
    /// What it's sent in, for a courier's prices (migration 162).
    public var parcel: Parcel?
    /// The ways its price can show (migration 164): "asking" for everyone, more for a dealer with a package.
    public var priceWays: [String]

    enum CodingKeys: String, CodingKey { case id, status, form, photos, confirmed, address, addressNotes, bank, mediaMax, edit, video, videoStore, shipTemplate, parcel, priceWays }
    struct Edit: Decodable {
        var state: String?
        var locks: [String]?
        var closes: String?
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        status = c.or(.status, "draft")
        form = ListingForm(c.or(.form, [:]))
        photos = (c.or(.photos, [ListingPhoto]())).sorted { $0.sort < $1.sort }
        confirmed = c.or(.confirmed, false)
        address = c.or(.address, "")
        addressNotes = c.or(.addressNotes, "")
        bank = c.maybe(.bank)
        mediaMax = c.or(.mediaMax, 10)
        let edit: Edit? = c.maybe(.edit)
        editState = edit?.state
        locks = edit?.locks ?? []
        closes = edit?.closes
        video = c.maybe(.video)
        videoStore = c.or(.videoStore, false)
        shipTemplate = c.maybe(.shipTemplate)
        parcel = c.maybe(.parcel)
        priceWays = c.or(.priceWays, ["asking"])
    }
}

/// A live listing's change, saved (seller_edit_listing()): what a higher price band cost, and when it closes now.
public struct EditSaved: Decodable, Sendable, Equatable {
    public var paid: Double
    public var endsAt: String?
    /// Saved in the last minutes before the close, so the close moved back, as a bid's would.
    public var extended: Bool

    enum CodingKeys: String, CodingKey { case paid, extended, endsAt = "ends_at" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        paid = c.amount(.paid) ?? 0
        endsAt = c.maybe(.endsAt)
        extended = c.or(.extended, false)
    }
}

/// The last step's answers: the promises ticked, the seller terms accepted, where it is and the account the buyer pays
/// (an auction only), selling as a business, and a member name for someone who hasn't one.
public struct ListingConfirm: Sendable {
    public var acknowledgements: [String]
    public var agree: Bool
    public var address: String
    public var addressNotes: String
    public var bank: SellerBank
    public var memberName: String

    /// Whether a business is selling (with its ABN and GST) is the seller's membership (migration 87), never sent here.
    public init(acknowledgements: [String], agree: Bool, address: String = "", addressNotes: String = "", bank: SellerBank = SellerBank(), memberName: String = "") {
        self.acknowledgements = acknowledgements; self.agree = agree; self.address = address; self.addressNotes = addressNotes
        self.bank = bank; self.memberName = memberName
    }
}

// MARK: how it's shown (migration 47)

/// A package and the extras paid for on top of it.
public struct ListingPlan: Sendable, Equatable {
    public var package: String
    public var extras: [String]

    public init(package: String = "basic", extras: [String] = []) {
        self.package = package
        self.extras = extras
    }

    public var json: JSON { ["package": .string(package), "extras": .array(extras.map(JSON.string))] }
}

/// Monthly invoicing (migration 82), for a business that has it: whether it's on hold, and what's left before its limit
/// (nil: no limit).
public struct PlanAccount: Decodable, Sendable, Hashable {
    public var hold: Bool
    public var room: Double?

    enum CodingKeys: String, CodingKey { case hold, room }

    public init(hold: Bool = false, room: Double? = nil) { self.hold = hold; self.room = room }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        hold = c.or(.hold, false)
        room = c.amount(.room)
    }
}

/// A dealer package that covers the listing (migration 75): its level, how much of it is in use, and whether it's this
/// listing's already.
public struct PlanCovered: Decodable, Sendable, Hashable {
    public var tier: String
    public var used: Int?
    public var limit: Int?
    public var now: Bool

    enum CodingKeys: String, CodingKey { case tier, used, limit, now }

    public init(tier: String, used: Int?, limit: Int?, now: Bool) { self.tier = tier; self.used = used; self.limit = limit; self.now = now }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tier = c.or(.tier, "")
        used = c.maybe(.used)
        limit = c.maybe(.limit)
        now = c.or(.now, false)
    }
}

/// How a plan's paid for: from the balance, on the business's monthly account, with a saved card, or a new card in Stripe's
/// own sheet.
public enum PlanPay: Sendable, Hashable {
    case balance, account, saved(card: Int64), newCard

    public var isCard: Bool {
        switch self {
        case .saved, .newCard: true
        case .balance, .account: false
        }
    }
}

/// The plan picker's view of a listing (GET /api/listing-fee?lotId=): its band and the band's words, its own prices,
/// what it has and what's been paid, how long it runs, its subtitle, and every way there is to pay.
public struct PlanView: Decodable, Sendable {
    public var lotId: Int64
    public var status: String
    public var state: String?
    public var band: Int
    public var bandText: String
    public var current: ListingPlan
    public var paid: Double
    public var hasPaid: Bool
    public var runDays: Int?
    public var endHour: Int?
    public var subtitle: String?
    public var balance: Double
    public var authenticated: Bool
    public var asking: Bool
    /// Each package's and each extra's price in its band (listing_price()).
    public var packagePrices: [String: Double]
    public var extraPrices: [String: Double]
    /// How long an asking price runs (settings selling.classified_days); it's renewed for so many days within so many of
    /// ending; and how long after it first went live a listing's listed again free.
    public var classifiedDays: Int
    public var renewDays: Int
    public var renewWindow: Int
    public var relistDays: Int
    /// AutoPay (migration 133): while it's on, how far below zero a fee paid from the balance can take it (0 while it's off).
    public var autopayRoom: Double
    /// A price test (migration 145): the usual prices while one changes any of the member's own, and what the picker says of it.
    public var usualPackagePrices: [String: Double]?
    public var usualExtraPrices: [String: Double]?
    public var test: PriceTestSaw?
    /// The seller's saved cards in date, the one used last first (migration 132); a business's monthly account; and the
    /// dealer package that covers it.
    public var cards: [SavedCard]
    public var account: PlanAccount?
    public var covered: PlanCovered?
    /// A vehicle while background checks are on (migration 157); nil for anything else.
    public var checks: PlanChecks?

    enum CodingKeys: String, CodingKey {
        case lotId, status, state, band, bandText, current, paid, hasPaid, runDays, endHour, subtitle, balance, authenticated, asking, packagePrices, extraPrices, prices, autopay
        case usualPackagePrices, usualExtraPrices, test, cards, account, covered, checks = "background"
    }
    struct AutoPay: Decodable {
        var on: Bool?
        var room: JSON?
    }
    struct Current: Decodable {
        var package: String?
        var extras: [String]?
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lotId = try c.decode(Int64.self, forKey: .lotId)
        status = c.or(.status, "draft")
        state = c.maybe(.state)
        band = c.or(.band, 0)
        bandText = c.or(.bandText, "")
        let cur: Current? = c.maybe(.current)
        current = ListingPlan(package: cur?.package ?? "basic", extras: cur?.extras ?? [])
        paid = c.amount(.paid) ?? 0
        hasPaid = c.or(.hasPaid, false)
        runDays = c.maybe(.runDays)
        endHour = c.maybe(.endHour)
        subtitle = c.maybe(.subtitle)
        balance = c.amount(.balance) ?? 0
        authenticated = c.or(.authenticated, false)
        asking = c.or(.asking, false)
        packagePrices = (c.or(.packagePrices, [String: JSON]())).compactMapValues { $0.jsNumber.isFinite ? $0.jsNumber : nil }
        extraPrices = (c.or(.extraPrices, [String: JSON]())).compactMapValues { $0.jsNumber.isFinite ? $0.jsNumber : nil }
        let prices: [String: JSON] = c.or(.prices, [:])
        func days(_ key: String, _ usual: Int) -> Int {
            let n = prices[key]?.jsNumber ?? 0
            return n.isFinite && n >= 1 ? Int(n) : usual
        }
        classifiedDays = days("classified_days", 90)
        renewDays = days("renew_days", 30)
        renewWindow = days("renew_window_days", 45)
        relistDays = days("free_relist_days", 90)
        let ab: AutoPay? = c.maybe(.autopay)
        let room = ab?.on == true ? ab?.room?.jsNumber ?? 0 : 0
        autopayRoom = room.isFinite && room > 0 ? room : 0
        usualPackagePrices = (c.maybe(.usualPackagePrices) as [String: JSON]?)?.compactMapValues { $0.jsNumber.isFinite ? $0.jsNumber : nil }
        usualExtraPrices = (c.maybe(.usualExtraPrices) as [String: JSON]?)?.compactMapValues { $0.jsNumber.isFinite ? $0.jsNumber : nil }
        test = c.maybe(.test)
        cards = CardLines.payable(c.or(.cards, []))
        account = c.maybe(.account)
        covered = c.maybe(.covered)
        checks = c.maybe(.checks)
    }

    /// What the balance can pay: what's on it, and while AutoPay's on, how far below zero a fee can take it.
    public var spendable: Double { balance + autopayRoom }

    /// What it has is kept and added to: paid for, live, or its dealer package's already.
    public var locked: Bool { hasPaid || status == "live" || covered?.now == true }

    /// What the balance can't cover of what's due.
    public func short(_ due: Double) -> Double { max(Words.jsRound((due - spendable) * 100) / 100, 0) }

    /// Every way there is to pay, the likeliest first: a business's account, the balance, their saved cards (the one used
    /// last first), and a new card; a card only where they're set up (`byCard`).
    public func ways(byCard: Bool) -> [PlanPay] {
        (account == nil ? [] : [.account]) + [.balance] + (byCard ? cards.map { .saved(card: $0.id) } + [.newCard] : [])
    }

    /// Whether it can pay what's due now: the account while it isn't on hold and has the room, the balance while it covers it.
    public func can(_ way: PlanPay, due: Double, byCard: Bool) -> Bool {
        switch way {
        case .account: account.map { !$0.hold && $0.room.map { $0 >= due } ?? true } ?? false
        case .balance: short(due) <= 0
        case .saved, .newCard: byCard
        }
    }

    /// How it's paid: what they chose while it can, else the first way that can.
    public func way(chosen: PlanPay?, due: Double, byCard: Bool) -> PlanPay {
        if due <= 0 { return .balance }
        let all = ways(byCard: byCard)
        if let chosen, all.contains(chosen), can(chosen, due: due, byCard: byCard) { return chosen }
        return all.first { can($0, due: due, byCard: byCard) } ?? .balance
    }
}

/// A vehicle's background check in the plan picker: whether money owing can be read too (an extra on Basic, included in the
/// others: migration 157), and whether what's about to be paid has a check built in (`pays`), or it costs nothing and keeps
/// its last one, read `at` (migration 159; nil for one that's listed already). `price` is what another one costs.
public struct PlanChecks: Decodable, Sendable, Hashable {
    public var owing: Bool
    public var pays: Bool?
    public var at: String?
    public var price: Double?

    enum CodingKeys: String, CodingKey { case owing, pays, at, price }

    public init(owing: Bool, pays: Bool? = nil, at: String? = nil, price: Double? = nil) { self.owing = owing; self.pays = pays; self.at = at; self.price = price }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        owing = c.or(.owing, false)
        pays = c.maybe(.pays)
        at = c.maybe(.at)
        price = c.amount(.price)
    }
}

/// What paying for a plan did: live now, or paid and not live yet (and why). By card: the payment for Stripe's card sheet
/// (`clientSecret`), or a saved card's that the bank wants to check first (`authenticate`), each then `confirmPlan()`; or
/// the bank's still taking it (`processing`, and what to say).
public struct PlanPaid: Decodable, Sendable, Equatable {
    public var paid: Bool
    public var live: Bool
    public var liveError: String?
    public var clientSecret: String?
    public var intentId: String?
    public var authenticate: Bool
    public var processing: Bool
    public var said: String?

    enum CodingKeys: String, CodingKey { case paid, live, liveError, clientSecret, intentId, authenticate, processing, said }

    public init(live: Bool, liveError: String? = nil) {
        paid = true
        self.live = live
        self.liveError = liveError
        authenticate = false
        processing = false
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        paid = c.or(.paid, false)
        live = c.or(.live, false)
        liveError = c.maybe(.liveError)
        clientSecret = c.maybe(.clientSecret)
        intentId = c.maybe(.intentId)
        authenticate = c.or(.authenticate, false)
        processing = c.or(.processing, false)
        said = c.maybe(.said)
    }
}

/// A card payment looked at again once Stripe's sheet is done: whether it's in (`ok`), and live now, or why not.
public struct PlanConfirmed: Decodable, Sendable, Equatable {
    public var ok: Bool
    public var live: Bool
    public var liveError: String?

    enum CodingKeys: String, CodingKey { case ok, live, liveError }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = c.or(.ok, false)
        live = c.or(.live, false)
        liveError = c.maybe(.liveError)
    }
}

/// The plan rules the picker adds up with (listingPlans.ts' cleanPlan, planPrice, planHas, planMore, mergePlan), on the
/// listing's own prices from the API.
public enum Plans {
    public static let packageKeys = ["basic", "standard", "premium"]
    /// The extra that isn't a promotion: whether money's owing on it, in its background check (migration 157).
    public static let checkExtra = "owing"
    public static let extraKeys = ["subtitle", "highlight", "feature", checkExtra]

    /// A known package, and only the extras it doesn't already include, once each, in order.
    public static func clean(_ p: ListingPlan, included: (String) -> [String]) -> ListingPlan {
        let pkg = packageKeys.contains(p.package) ? p.package : "basic"
        let inc = included(pkg)
        let extras = Array(Set(p.extras.filter { extraKeys.contains($0) && !inc.contains($0) })).sorted()
        return ListingPlan(package: pkg, extras: extras)
    }

    /// What a plan costs, GST included (listing_price()).
    public static func price(_ p: ListingPlan, packagePrices: [String: Double], extraPrices: [String: Double], included: (String) -> [String]) -> Double {
        let c = clean(p, included: included)
        let total = (packagePrices[c.package] ?? 0) + c.extras.reduce(0) { $0 + (extraPrices[$1] ?? 0) }
        return Words.jsRound(total * 100) / 100
    }

    /// Everything a plan gives: its package's own extras and the ones paid for.
    public static func has(_ p: ListingPlan, _ extra: String, included: (String) -> [String]) -> Bool {
        let c = clean(p, included: included)
        return included(c.package).contains(extra) || c.extras.contains(extra)
    }

    private static func rank(_ k: String) -> Int { packageKeys.firstIndex(of: k) ?? 0 }

    /// Does a plan give more than a listing has (a better package, or an extra it doesn't have)?
    public static func more(_ current: ListingPlan, _ next: ListingPlan, included: (String) -> [String]) -> Bool {
        let c = clean(current, included: included), n = clean(next, included: included)
        return rank(n.package) > rank(c.package) || n.extras.contains { !has(c, $0, included: included) && !included(n.package).contains($0) }
    }

    /// A live or paid-for listing is never moved down: what's asked for, plus everything it already has.
    public static func merge(_ current: ListingPlan, _ next: ListingPlan, included: (String) -> [String]) -> ListingPlan {
        let c = clean(current, included: included), n = clean(next, included: included)
        return clean(ListingPlan(package: rank(n.package) >= rank(c.package) ? n.package : c.package, extras: n.extras + c.extras), included: included)
    }
}

// MARK: the website's sentences with a number or a name in them (held by tests/fixtures/words/app.json)

extension Words {
    /// "What kind of car?"
    public static func listKind(_ one: String) -> String { "What kind of \(one)?" }

    public static func listPhotosLine(max: Int, one: String, parts: Bool) -> String {
        "Up to \(max). The first one is the cover in search. Good light, the whole \(one), then close-ups of anything a buyer should see"
            + (parts ? ", including any labels and part numbers" : ", including any damage, the dash and the tyres") + "."
    }

    public static func listPhotosMost(_ max: Int) -> String { "That's the most this listing can have (\(max))." }
    public static func listAdding(_ n: Int) -> String { "Adding \(n)…" }

    public static func listShowPhoneHint(_ mobile: String) -> String {
        "\(mobile.isEmpty ? "" : "\(mobile). ")Only logged-in members see it. Buyers can always email you through Tyrebiter instead."
    }

    /// A mobile number as a listing shows it ("0412 345 678"), as the website's phoneShown(); anything else as it is.
    public static func phoneShown(_ raw: String) -> String {
        let d = raw.filter(\.isASCII).filter(\.isNumber)
        let local = d.hasPrefix("61") && d.count == 11 ? "0" + d.dropFirst(2) : d
        guard local.count == 10, local.hasPrefix("04") else { return raw.trimmingCharacters(in: .whitespacesAndNewlines) }
        let a = Array(local)
        return "\(String(a[0..<4])) \(String(a[4..<7])) \(String(a[7...]))"
    }

    public static func listAskingRuns(_ days: Int) -> String {
        "It runs \(days) days from when you list it. Take it down from My listings as soon as it's sold."
    }

    public static func listDays(_ d: Int, usual: Int) -> String { "\(d) days\(d == usual ? " (most choose this)" : "")" }

    // a live listing, changed until the first bid (migration 57)

    public static func listKindLive(_ label: String, one: String) -> String { "\(label): what kind of \(one)?" }
    public static func listClosesLive(_ when: String) -> String {
        "It closes \(when). How long it runs and when it closes can't change once it's live."
    }
    public static func listSaved(paid: String?, closes: String?, account: Bool = false) -> String {
        let cost = paid.map { account ? " \($0) went on your account, on your next monthly invoice." : " \($0) came off your balance; the tax invoice is in My listings." } ?? ""
        return "Saved: your listing shows the changes now.\(cost)\(closes.map { " It now closes \($0)." } ?? "")"
    }
    public static func listPayAndSave(_ due: Double) -> String { "Pay \(moneyAuto(due)) and save" }

    public static func listClosesLine(_ when: String) -> String {
        "Listed now, it closes \(when). A bid in the last 2 minutes adds 2 minutes, so nobody is sniped."
    }

    public static func listTakeTitle(_ t: String) -> String { "Use “\(t)”" }

    public static func listTitleExample(_ example: String?, suggestion: String?) -> String {
        example ?? ((suggestion ?? "").isEmpty ? "2018 Toyota HiLux SR5" : suggestion!)
    }

    /// A title from the details, the way the reference site titles a vehicle ("2018 Toyota HiLux SR5"); none for parts.
    public static func suggestTitle(year: String, make: String, model: String, variant: String, parts: Bool) -> String {
        if parts { return "" }
        let joined = [year, make, model, variant].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " ")
        return String(decoding: Array(joined.utf16.prefix(80)), as: UTF16.self)
    }

    /// "7pm", "12am", "12pm".
    public static func hourLabel(_ h: Int) -> String {
        let v = ((h % 24) + 24) % 24
        return "\((v + 11) % 12 + 1)\(v < 12 ? "am" : "pm")"
    }

    /// When a listing goes live at `start` and closes (listing_close_at(), to the minute): its days on from the day it
    /// starts, at its hour, on its state's own clock; never within a day of going live.
    public static func closeAt(_ start: Date, days: Int?, hour: Int?, zone: Zone) -> Date {
        let tz = TimeZone(identifier: zone.tz) ?? TimeZone(secondsFromGMT: 36_000)!
        var d = days ?? 14
        if d == 0 { d = 14 }
        d = min(max(d, 2), 30)
        let h = min(max(hour ?? 19, 0), 23)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let day = cal.dateComponents([.year, .month, .day], from: start)
        var want = DateComponents()
        want.year = day.year
        want.month = day.month
        want.day = (day.day ?? 1) + d
        want.hour = h
        want.minute = 0
        want.second = 0
        var t = cal.date(from: want) ?? start
        if t < start.addingTimeInterval(86_400) { t = t.addingTimeInterval(86_400) }
        return t
    }

    /// When a listing listed now would close, in words ("Friday 25 December at 7pm Brisbane time").
    public static func closeLabel(_ at: Date, zone: Zone) -> String {
        closeLabel(ISO8601DateFormatter().string(from: at), zone: zone)
    }

    // the plan picker's (PLAN_WORDS)

    public static func planClosesLine(_ when: String) -> String {
        "It goes live as soon as you list it. Listed now, it closes \(when). A bid in the last 2 minutes adds 2 minutes, so nobody is sniped."
    }

    public static func planAskingLine(_ days: Int) -> String {
        "It goes live as soon as you list it, with your asking price, for \(days) days. Buyers ring or email you; take it down once it's sold."
    }

    public static func planPricedFor(_ band: String) -> String { "(priced for \(band))" }

    /// Under what a plan costs: that it includes GST and where its tax invoice will be, while there's something to pay (a
    /// fee on a business's account has the monthly invoice as its tax invoice); and before it's live, listing it again.
    public static func planUnder(due: Double, onAccount: Bool, _ v: PlanView, words w: SellWords) -> String {
        let relist = v.status == "live" ? "" : v.asking
            ? fill(w.relist["renew"], ["run": "\(v.classifiedDays)", "window": "\(v.renewWindow)", "days": "\(v.renewDays)"])
            : fill(w.relist["free"], ["days": "\(v.relistDays)"])
        return [due > 0 ? w.plan["gst"] : "", due > 0 && !onAccount ? w.plan["taxInvoice"] : "", relist].filter { !$0.isEmpty }.joined(separator: " ")
    }
    public static func planIncluded(_ pkg: String) -> String { "included in \(pkg)" }
    public static func planSubtitleHint(_ max: Int) -> String {
        "Up to \(max) characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter."
    }
    public static func planDue(_ due: Double) -> String { due > 0 ? "To pay now" : "Nothing to pay" }
    public static func planFromBalance(_ balance: String) -> String { "From my balance (\(balance))" }
    public static func planBalanceShort(_ balance: String) -> String { "Your balance has \(balance)." }

    public static func planGo(due: Double, fromBalance: Bool, live: Bool) -> String {
        if due > 0 { return "Pay \(moneyAuto(due))\(fromBalance ? " from my balance" : " by card")\(live ? " to upgrade it" : " and list it")" }
        return live ? "Save the subtitle" : "List it now"
    }

    public static func planNotLive(_ why: String) -> String { "Paid. It isn't live yet: \(why)" }
}

// MARK: the calls

extension TyrebiterAPI {
    /// GET /api/listings?id=: a listing of theirs as List an item opens it.
    public func listingDraft(_ id: Int64) async throws -> ListingDraft {
        try decode(ListingDraft.self, try await call("GET", "/api/listings?id=\(id)"))
    }

    /// Saves the draft (a new one without an id), on a shipping template or off any, checked by the API up to the step
    /// they're on: its id. `parcel` is what it's sent in (`.null` takes it away; left out, it stays as it is).
    public func saveListing(id: Int64?, step: String, form: ListingForm, template: Int64? = nil, parcel: JSON? = nil) async throws -> Int64 {
        struct Saved: Decodable { var id: Int64 }
        var body: [String: JSON] = ["op": "save", "step": .string(step), "form": form.json, "shipTemplate": template.map { .number(Double($0)) } ?? .null]
        if let id { body["id"] = .number(Double(id)) }
        if let parcel { body["parcel"] = parcel }
        return try decode(Saved.self, try await call("POST", "/api/listings", body: .object(body))).id
    }

    /// Saves a change to their live listing until its first bid (migration 57), every part together, checked by the API in
    /// the website's words. A higher price band is refused with code "edit_fee" and the amount `due`; sent back as `pay`,
    /// it comes off their balance, or goes on a business's monthly account (`account`).
    public func saveEdit(_ id: Int64, form: ListingForm, template: Int64? = nil, parcel: JSON? = nil, pay: Double? = nil) async throws -> EditSaved {
        var body: [String: JSON] = ["op": "edit", "id": .number(Double(id)), "form": form.json, "shipTemplate": template.map { .number(Double($0)) } ?? .null]
        if let parcel { body["parcel"] = parcel }
        if let pay, pay > 0 { body["pay"] = .number(pay) }
        return try decode(EditSaved.self, try await call("POST", "/api/listings", body: .object(body)))
    }

    /// The promises, the seller terms, where it is and the account the buyer pays (an auction only), and a member name.
    public func confirmListing(_ id: Int64, _ c: ListingConfirm) async throws {
        _ = try await call("POST", "/api/listings", body: [
            "op": "confirm", "id": .number(Double(id)), "acknowledgements": .array(c.acknowledgements.map(JSON.string)), "agree": .bool(c.agree),
            "address": .string(c.address), "addressNotes": .string(c.addressNotes),
            "bank": ["name": .string(c.bank.name), "bsb": .string(c.bank.bsb), "account": .string(c.bank.account), "payid": .string(c.bank.payid)],
            "memberName": .string(c.memberName),
        ])
    }

    /// Deletes a draft they don't want.
    public func deleteListing(_ id: Int64) async throws {
        _ = try await call("POST", "/api/listings", body: ["op": "delete", "id": .number(Double(id))])
    }

    /// Adds a photo (a JPEG the app has redrawn, so where and when it was taken stays on the phone; the API strips it again).
    public func addListingPhoto(lotId: Int64, jpeg: Data) async throws -> ListingPhoto {
        struct Added: Decodable { var photo: ListingPhoto }
        let form = Multipart(fields: [("lotId", "\(lotId)")], files: [Multipart.File(name: "file", filename: "photo.jpg", data: jpeg)])
        return try decode(Added.self, try await call("POST", "/api/listings/photos", data: form.body, contentType: form.contentType)).photo
    }

    public func removeListingPhoto(lotId: Int64, id: String) async throws {
        _ = try await call("DELETE", "/api/listings/photos", body: ["lotId": .number(Double(lotId)), "id": .string(id)])
    }

    /// The photos in a new order (the first is the cover).
    public func orderListingPhotos(lotId: Int64, order: [String]) async throws {
        _ = try await call("PUT", "/api/listings/photos", body: ["lotId": .number(Double(lotId)), "order": .array(order.map(JSON.string))])
    }

    /// How long an asking price runs (the site's settings, selling.classified_days): 90 days unless it says otherwise.
    public func classifiedDays() async -> Int {
        struct Config: Decodable {
            struct Prices: Decodable { var classified_days: JSON? }
            var prices: Prices?
        }
        let days = ((try? await get("/api/app/config", beside: true)).flatMap { try? JSONDecoder().decode(Config.self, from: $0) })?.prices?.classified_days?.jsNumber ?? 0
        return days > 0 && days.isFinite ? Int(days) : 90
    }

    /// GET /api/listing-fee?lotId=: the plan picker's view of a listing of theirs.
    public func planView(lotId: Int64) async throws -> PlanView {
        try decode(PlanView.self, try await call("GET", "/api/listing-fee?lotId=\(lotId)"))
    }

    /// Pays for a plan (how long it runs and its subtitle as `options`) the way they chose: live now, why not yet, or what
    /// Stripe has to do first.
    public func payPlan(lotId: Int64, plan: ListingPlan, options: JSON?, how: PlanPay = .balance) async throws -> PlanPaid {
        var body: [String: JSON] = ["lotId": .number(Double(lotId)), "plan": plan.json, "options": options ?? .null]
        switch how {
        case .balance: body["method"] = "balance"
        case .account: body["method"] = "account"
        case let .saved(card): (body["method"], body["card"], body["app"]) = ("card", .number(Double(card)), true)
        case .newCard: (body["method"], body["app"]) = ("card", true)
        }
        return try decode(PlanPaid.self, try await call("POST", "/api/listing-fee", body: .object(body)))
    }

    /// A card payment Stripe says is done: recorded (once: its own message records it too), and the listing live.
    public func confirmPlan(lotId: Int64, intentId: String) async throws -> PlanConfirmed {
        try decode(PlanConfirmed.self, try await call("POST", "/api/listing-fee", body: ["lotId": .number(Double(lotId)), "intentId": .string(intentId)]))
    }
}
