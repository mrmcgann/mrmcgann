import Foundation

// Background checks on vehicle listings, the reference site's way (migration 157; register section 111; src/lib/background.ts):
// whether it's recorded as stolen, written off, registered, and whether money owing is recorded on it, read from the
// national records by its number plate or VIN, shown under what it is; its seller's side of it on My listings; and its
// whole VIN on a purchase, before it's paid for. A check says what was recorded on the day it was read, never that a
// vehicle is fine. None is ever free (migration 159; register section 113): a listing's own price pays for one as it's
// listed and one as an offer's accepted, and another is bought on its own (Services.swift). The words are shared.json's
// words.background; the lines are held to the website's by tests/fixtures/words/app.json's background, sellerBackground,
// offerCheck, planCheck, recordDay and registrationLine cases.

/// A listing's background check, as buyers see it (lot_background()).
public struct Background: Decodable, Sendable, Hashable {
    /// "none" (the seller hasn't given its number plate or VIN, or nothing's paid for one: `need`), "waiting", "done",
    /// "failed" (the records couldn't be read), "unmatched" (they're for something else, or don't know it) or "old" (its
    /// last one, read `at`, is too long ago to go by).
    public var state: String
    /// "plate", "vin" or "check".
    public var need: String?
    /// When the vehicle and police records were read, and the PPSR.
    public var at: String?
    public var owingAt: String?
    /// The end of the VIN the records have, so a buyer can match it to the one on the vehicle.
    public var vinEnd: String?
    public var stolen: Bool?
    /// "none", "repairable", "statutory", "inspected" or "other"; where and when.
    public var writtenOff: String?
    public var writtenState: String?
    public var writtenOn: String?
    /// "registered", "unregistered" or "suspended"; where, and until when.
    public var registered: String?
    public var regoState: String?
    public var regoUntil: String?
    /// Nil when it hasn't been checked.
    public var owing: Bool?
    public var owingWaiting: Bool
    /// Its listing's price has paid for it to be read again first, as an offer on it is accepted.
    public var recheck: Bool

    enum CodingKeys: String, CodingKey {
        case state, need, at, stolen, registered, owing, recheck
        case owingAt = "owing_at", vinEnd = "vin_end", writtenOff = "written_off", writtenState = "written_state", writtenOn = "written_on"
        case regoState = "rego_state", regoUntil = "rego_until", owingWaiting = "owing_waiting"
    }

    public init(state: String, need: String? = nil, at: String? = nil, owingAt: String? = nil, vinEnd: String? = nil, stolen: Bool? = nil,
                writtenOff: String? = nil, writtenState: String? = nil, writtenOn: String? = nil, registered: String? = nil,
                regoState: String? = nil, regoUntil: String? = nil, owing: Bool? = nil, owingWaiting: Bool = false, recheck: Bool = false) {
        self.state = state; self.need = need; self.at = at; self.owingAt = owingAt; self.vinEnd = vinEnd; self.stolen = stolen
        self.writtenOff = writtenOff; self.writtenState = writtenState; self.writtenOn = writtenOn; self.registered = registered
        self.regoState = regoState; self.regoUntil = regoUntil; self.owing = owing; self.owingWaiting = owingWaiting; self.recheck = recheck
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.or(.state, "none")
        need = c.maybe(.need)
        at = c.maybe(.at)
        owingAt = c.maybe(.owingAt)
        vinEnd = c.maybe(.vinEnd)
        stolen = c.maybe(.stolen)
        writtenOff = c.maybe(.writtenOff)
        writtenState = c.maybe(.writtenState)
        writtenOn = c.maybe(.writtenOn)
        registered = c.maybe(.registered)
        regoState = c.maybe(.regoState)
        regoUntil = c.maybe(.regoUntil)
        owing = c.maybe(.owing)
        owingWaiting = c.or(.owingWaiting, false)
        recheck = c.or(.recheck, false)
    }

    /// Recorded as stolen: nobody can bid on it, buy it or be put in touch with its seller.
    public var isStolen: Bool { state == "done" && stolen == true }
}

/// A listing's background check as its seller sees it (seller_background()): what buyers see, and besides, what was looked
/// up, what the records say it is, who's owed, and what another costs.
public struct SellerBackground: Decodable, Sendable, Hashable {
    public var check: Background
    /// The number plate or VIN we looked up, as they gave it.
    public var plate: String?
    public var plateState: String?
    public var vin: String?
    /// When it didn't match: what the records have ("a 2015 Mazda CX-5"), or nil when they don't know it.
    public var found: String?
    /// Who it's recorded as owed to.
    public var holders: [String]
    /// Their listing says it's registered (when the records don't).
    public var saysRegistered: Bool
    /// They can still change its details (no bid yet).
    public var canEdit: Bool
    /// What a money owing check costs, when it hasn't got one and it can be added.
    public var owingPrice: Double?
    /// It's being checked now.
    public var checking: Bool
    public var open: Bool
    /// What another check costs, while one can be bought.
    public var checkPrice: Double?

    enum CodingKeys: String, CodingKey {
        case plate, vin, holders, checking, open
        case found = "is", plateState = "plate_state", saysRegistered = "says_registered", canEdit = "can_edit", owingPrice = "owing_price"
        case checkPrice = "check_price"
    }

    public init(check: Background, plate: String? = nil, plateState: String? = nil, vin: String? = nil, found: String? = nil, holders: [String] = [],
                saysRegistered: Bool = false, canEdit: Bool = true, owingPrice: Double? = nil, checking: Bool = false, open: Bool = true,
                checkPrice: Double? = nil) {
        self.check = check; self.plate = plate; self.plateState = plateState; self.vin = vin; self.found = found; self.holders = holders
        self.saysRegistered = saysRegistered; self.canEdit = canEdit; self.owingPrice = owingPrice; self.checking = checking
        self.open = open; self.checkPrice = checkPrice
    }

    public init(from decoder: Decoder) throws {
        check = try Background(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        plate = c.maybe(.plate)
        plateState = c.maybe(.plateState)
        vin = c.maybe(.vin)
        found = c.maybe(.found)
        holders = c.or(.holders, [])
        saysRegistered = c.or(.saysRegistered, false)
        canEdit = c.or(.canEdit, true)
        owingPrice = c.amount(.owingPrice)
        checking = c.or(.checking, false)
        open = c.or(.open, false)
        checkPrice = c.amount(.checkPrice)
    }

    /// A money owing check can be added to it (a stolen one has more to sort out first).
    public var canAddOwing: Bool { open && check.state == "done" && check.owing == nil && owingPrice != nil && check.stolen != true }
}

/// What a sale's buyer sees on their purchase (sale_background()): its background check and its whole VIN, so they can
/// search the PPSR themselves before they pay.
public struct SaleBackground: Decodable, Sendable, Hashable {
    public var check: Background
    public var vin: String?

    enum CodingKeys: String, CodingKey { case vin }

    public init(check: Background, vin: String? = nil) { self.check = check; self.vin = vin }

    public init(from decoder: Decoder) throws {
        check = try Background(from: decoder)
        vin = try decoder.container(keyedBy: CodingKeys.self).maybe(.vin)
    }
}

/// How a line looks: a clear record, one to ask about, one to walk away from, or nothing to go on.
public enum BackgroundLook: String, Sendable, Hashable { case ok, note, bad, none }

/// One line of a check: "Reported stolen", "Not recorded as stolen", and what it means for a buyer.
public struct BackgroundRow: Sendable, Hashable, Identifiable {
    /// "stolen", "written", "registered" or "owing".
    public var key: String
    public var label: String
    public var look: BackgroundLook
    public var text: String
    public var help: String?
    public var id: String { key }

    public init(key: String, label: String, look: BackgroundLook, text: String, help: String? = nil) {
        self.key = key; self.label = label; self.look = look; self.text = text; self.help = help
    }
}

/// What a seller can do about a line, by its key ("" is the whole check's).
public struct SellerBackgroundLine: Sendable, Hashable {
    public var key: String
    public var text: String

    public init(key: String, text: String) { self.key = key; self.text = text }
}

/// Another check for a listing: what the button says (`go`) and what it costs, or why there isn't one (`why`: it's being
/// checked now).
public struct AnotherCheck: Sendable, Hashable {
    public var go: String?
    public var price: Double?
    public var why: String?

    public init(go: String? = nil, price: Double? = nil, why: String? = nil) { self.go = go; self.price = price; self.why = why }
}

/// Whose offer it is that says what happens to its check: making one, a buyer taking a counter-offer, or a seller
/// accepting one.
public enum OfferSide: String, Sendable, Hashable { case buyer, accept, seller }

/// Background checks' words (shared.json's words.background), and the lines put together from them.
public struct BackgroundWords: Decodable, Sendable, Hashable {
    private var words: WordSet

    public init(words: WordSet = WordSet()) { self.words = words }

    public init(from decoder: Decoder) throws { words = try WordSet(from: decoder) }

    public subscript(_ key: String) -> String { words[key] }
    /// A check in a few words ("see", "clear"…), its seller's side, a purchase's, Start a listing's, and an offer's.
    public func brief(_ key: String) -> String { words.map("brief")[key] ?? "" }
    public func seller(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(words.map("seller")[key] ?? "", blanks) }
    public func sale(_ key: String) -> String { words.map("sale")[key] ?? "" }
    public func identity(_ key: String) -> String { words.map("identity")[key] ?? "" }
    public func offer(_ key: String) -> String { words.map("offer")[key] ?? "" }

    /// Whether a category has background checks: anything with a number plate or a VIN.
    public func covers(_ category: String?) -> Bool { category.map(words.list("categories").contains) ?? false }

    // MARK: the days

    private static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    private static func brisbane(_ at: Date) -> DateComponents {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 10 * 3_600)!
        return cal.dateComponents([.year, .month, .day], from: at)
    }

    /// "2027-03-14" as its numbers.
    private static func date(_ s: String?, day: Bool = true) -> (Int, Int, Int)? {
        let p = (s ?? "").prefix(10).split(separator: "-", omittingEmptySubsequences: false)
        guard p.count == 3 || (!day && p.count >= 2), p[0].count == 4, p[1].count == 2, let y = Int(p[0]), let m = Int(p[1]) else { return nil }
        guard day else { return (y, m, 1) }
        guard (s ?? "").count == 10, p[2].count == 2, let d = Int(p[2]) else { return nil }
        return (y, m, d)
    }

    /// A day as the check says it, "28 December 2026" (recordDay()): a date as it's written, or a moment on Brisbane's day;
    /// fixed names, never the system's.
    public static func day(_ when: String?) -> String {
        if let (y, m, d) = date(when) { return (1...12).contains(m) ? "\(d) \(months[m - 1]) \(y)" : "" }
        guard let at = Words.instant(when) else { return "" }
        let c = brisbane(at)
        return "\(c.day ?? 1) \(months[(c.month ?? 1) - 1]) \(c.year ?? 0)"
    }

    /// When it was written off, to the month: "March 2021".
    private static func month(_ on: String?) -> String {
        guard let (y, m, _) = date(on, day: false), (1...12).contains(m) else { return "" }
        return "\(months[m - 1]) \(y)"
    }

    /// A state as a sentence says it ("Queensland", "the Northern Territory"), or nothing (recordPlace()).
    public func place(_ state: String?) -> String { words.map("places")[(state ?? "").uppercased()] ?? "" }
    private func fill(_ key: String, _ blanks: [String: String]) -> String { Words.fill(words[key], blanks) }

    // MARK: what buyers read

    /// The four lines of a finished check, in the reference site's order; none until it's done. Recorded as stolen, it says
    /// one thing to do, not to buy it: what the other lines would mean to its buyer is left off (backgroundRows()).
    public func rows(_ b: Background?) -> [BackgroundRow] {
        guard let b, b.state == "done" else { return [] }
        let labels = words.map("rows")
        func row(_ key: String, _ look: BackgroundLook, _ text: String, _ help: String? = nil) -> BackgroundRow {
            BackgroundRow(key: key, label: labels[key] ?? "", look: look, text: text, help: b.isStolen && key != "stolen" ? nil : help)
        }
        let unknown = words["unknown"]
        let stolen: BackgroundRow = switch b.stolen {
        case true?: row("stolen", .bad, words["stolenYes"], words["stolenHelp"])
        case false?: row("stolen", .ok, words["stolenNo"])
        case nil: row("stolen", .none, unknown)
        }
        let written: BackgroundRow
        switch b.writtenOff {
        case nil, "": written = row("written", .none, unknown)
        case "none": written = row("written", .ok, words["writtenNo"])
        case let w?:
            let what = words.map("written")[w] ?? ""
            let at = [place(b.writtenState), Self.month(b.writtenOn)].filter { !$0.isEmpty }.joined(separator: ", ")
            written = row("written", w == "statutory" ? .bad : .note, at.isEmpty ? what : fill("writtenWhere", ["what": what, "where": at]), words.map("writtenHelp")[w])
        }
        let registered: BackgroundRow
        switch b.registered {
        case "unregistered": registered = row("registered", .note, words["registeredNo"], words["registeredNoHelp"])
        case "suspended": registered = row("registered", .note, words["suspended"], words["suspendedHelp"])
        case "registered":
            var text = words["registered"]
            let at = place(b.regoState), until = Self.day(b.regoUntil)
            if !at.isEmpty { text = fill("registeredIn", ["what": text, "place": at]) }
            if !until.isEmpty { text = fill("registeredUntil", ["what": text, "day": until]) }
            registered = row("registered", .ok, text)
        default: registered = row("registered", .none, unknown)
        }
        let owing: BackgroundRow = switch b.owing {
        case true?: row("owing", .note, words["owingYes"], words["owingHelp"])
        case false?: row("owing", .ok, words["owingNo"])
        case nil: b.owingWaiting ? row("owing", .none, words["owingWaiting"]) : row("owing", .none, words["owingNot"], words["owingNotHelp"])
        }
        return [stolen, written, registered, owing]
    }

    /// Why there are no lines yet, in a sentence; nil once it's done (backgroundWhyNot()).
    public func whyNot(_ b: Background?) -> String? {
        switch b?.state {
        case nil, "done": nil
        case "none": words.map("none")[b?.need == "plate" || b?.need == "check" ? b?.need ?? "" : "vin"]
        case "old": fill("old", ["day": Self.day(b?.at)])
        case "waiting": words["waiting"]
        case "failed": words["failed"]
        default: words["unmatched"]
        }
    }

    /// What's said under the lines: when the records were read, which vehicle they're for, and to search the PPSR yourself (a
    /// purchase says that above them: `sale`; one recorded as stolen isn't to be paid for at all) (backgroundFoot()).
    public func foot(_ b: Background?, sale: Bool = false) -> [String] {
        guard let b else { return [] }
        guard b.state == "done" else { return b.state == "waiting" || sale ? [] : [words["ownSearch"]] }
        var out: [String] = []
        let read = Self.day(b.at), owing = b.owing == nil ? "" : Self.day(b.owingAt)
        if !read.isEmpty {
            out.append(owing.isEmpty ? fill("read", ["day": read]) : owing == read ? fill("readBoth", ["day": read]) : fill("readTwo", ["day": read, "owing": owing]))
        }
        if let end = b.vinEnd, !end.isEmpty { out.append(fill("vin", ["end": end])) }
        out.append(sale || b.isStolen ? words["own"] : "\(words["own"]) \(words["ownSearch"])")
        return out
    }

    /// What there is to ask about or walk away from. Not being registered isn't something against it (its line says so).
    private func against(_ b: Background) -> [BackgroundRow] {
        rows(b).filter { ($0.look == .note || $0.look == .bad) && ($0.key != "registered" || b.registered != "unregistered") }
    }

    /// A check in a few words, where a buyer's about to bid or buy (backgroundBrief()).
    public func brief(of b: Background?) -> String {
        guard let b else { return "" }
        guard b.state == "done" else { return brief(b.state == "none" && b.need == "check" ? "noCheck" : b.state) }
        let flags = against(b).map(\.text)
        return !flags.isEmpty ? flags.joined(separator: " · ") : brief(b.owing == nil ? "owingNot" : "clear")
    }

    /// The mark beside those words: a tick only once all of it's been read and there's nothing against it (backgroundLook()).
    public func look(of b: Background?) -> BackgroundLook {
        guard let b, b.state == "done" else { return .none }
        let flags = against(b)
        return flags.contains { $0.look == .bad } ? .bad : !flags.isEmpty ? .note : b.owing == false ? .ok : .none
    }

    // MARK: its seller's side

    /// What the seller can do about each line, by its key; "" is the whole check's (sellerBackgroundLines()).
    public func lines(_ s: SellerBackground?) -> [SellerBackgroundLine] {
        guard let s else { return [] }
        let b = s.check, fix = seller(s.canEdit ? "fix" : "fixAsk")
        if b.state == "none" {
            let what = ["what": seller(b.need == "plate" ? "needPlate" : "needVin")]
            return [SellerBackgroundLine(key: "", text: b.need == "check" ? seller("noCheck") : seller(s.canEdit ? "none" : "noneAsk", what))]
        }
        if b.state == "old" { return [SellerBackgroundLine(key: "", text: seller("old", ["day": Self.day(b.at)]))] }
        if b.state == "unmatched" {
            let what = s.plate.map { seller("plate", ["plate": $0, "state": s.plateState ?? ""]) } ?? seller("vin", ["vin": s.vin ?? ""])
            let says = s.found.map { seller("belongs", ["what": what, "is": $0]) } ?? seller("notFound", ["what": what])
            return [SellerBackgroundLine(key: "", text: "\(says) \(fix)")]
        }
        guard b.state == "done" else { return [] }
        var out: [SellerBackgroundLine] = []
        if b.stolen == true { out.append(SellerBackgroundLine(key: "stolen", text: seller("stolen"))) }
        if let w = b.writtenOff, !w.isEmpty, w != "none" { out.append(SellerBackgroundLine(key: "written", text: seller("written"))) }
        if b.registered == "unregistered" && s.saysRegistered { out.append(SellerBackgroundLine(key: "registered", text: "\(seller("registered")) \(fix)")) }
        if b.registered == "suspended" { out.append(SellerBackgroundLine(key: "registered", text: seller("suspended"))) }
        if b.owing == true {
            let who = s.holders.filter { !$0.isEmpty }
            let names = who.count > 1 ? "\(who.dropLast().joined(separator: ", ")) and \(who[who.count - 1])" : who.first
            out.append(SellerBackgroundLine(key: "owing", text: names.map { seller("owing", ["who": $0]) } ?? seller("owingNoName")))
        } else if b.owing == nil && !b.owingWaiting {
            // nothing to say when it can't be added: what buyers read there is a buyer's to do
            let price = s.owingPrice ?? 0
            out.append(SellerBackgroundLine(key: "owing", text: price > 0 && b.stolen != true ? seller("owingAdd", ["price": Words.moneyAuto(price)]) : ""))
        }
        return out
    }

    /// Whether there's something for the seller to do, or to know, before a buyer asks: its box opens by itself
    /// (sellerBackgroundAct()).
    public static func needsLook(_ s: SellerBackground?) -> Bool {
        guard let s else { return false }
        let b = s.check
        if ["none", "unmatched", "failed", "old"].contains(b.state) { return true }
        guard b.state == "done" else { return false }
        return b.stolen == true || b.owing == true || (b.writtenOff.map { !$0.isEmpty && $0 != "none" } ?? false) || (b.registered == "unregistered" && s.saysRegistered) || b.registered == "suspended"
    }

    /// Another check, bought on its own: what the button says and what it costs, or that one's on its way (neither while it
    /// isn't listed, or gives nothing to look up) (sellerCheck()).
    public func another(_ s: SellerBackground?) -> AnotherCheck {
        guard let s, s.open, s.check.state != "waiting" else { return AnotherCheck() }
        if s.checking { return AnotherCheck(why: seller("checking")) }
        guard let price = s.checkPrice, price > 0 else { return AnotherCheck() }
        let first = s.check.state == "none" || s.check.state == "failed"
        return AnotherCheck(go: seller(first ? "buy" : "buyAgain", ["price": Words.moneyAuto(price)]), price: price)
    }

    // MARK: an offer, and a listing's price

    /// What's said about its check beside making an offer, taking a counter-offer or accepting one: that it's read again
    /// first, while its price has paid for that, else to a buyer when it was last read; nil when there's nothing to say
    /// (offerCheckLine()).
    public func offerLine(_ b: Background?, _ side: OfferSide) -> String? {
        guard let b else { return nil }
        if b.recheck { return offer(side.rawValue) }
        return b.state == "done" && side != .seller ? Words.fill(offer("last"), ["day": Self.day(b.at)]) : nil
    }

    /// What a listing's price does about its check, in the plan picker: it's built in, or a listing that costs nothing keeps
    /// its last one; nil for one that's listed already (planCheckLine()). `price` is what another costs.
    public func planLine(_ p: PlanChecks?) -> String? { planLine(p, price: p?.price) }
    func planLine(_ p: PlanChecks?, price: Double?) -> String? {
        guard let p, let pays = p.pays else { return nil }
        let said = words.map("pays")
        if pays { return said["pays"] }
        guard let price, price > 0 else { return nil }
        let at = (p.at ?? "").isEmpty ? nil : p.at
        return Words.fill(said[at == nil ? "none" : "keeps"] ?? "", ["day": Self.day(at), "price": Words.moneyAuto(price)])
    }
}

extension Words {
    /// A vehicle's registration as its seller gives it, for its details (registrationLine()): "Registered (QLD), until 14
    /// March 2027", "Unregistered", or nil when they didn't say (what the records say is its background check's).
    public static func registrationLine(_ registration: String?, state: String?, until: String?) -> String? {
        if registration == "unregistered" { return "Unregistered" }
        guard registration == "registered" else { return nil }
        let day = BackgroundWords.day(until)
        return "Registered" + (state.flatMap { $0.isEmpty ? nil : " (\($0))" } ?? "") + (day.isEmpty ? "" : ", until \(day)")
    }
}
