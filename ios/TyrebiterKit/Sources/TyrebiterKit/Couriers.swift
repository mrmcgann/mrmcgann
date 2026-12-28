import Foundation

// Shipping estimates and Book a courier (migration 162; register section 116; src/lib/courier.ts), the website's in the app: what a
// seller of parts and gear sends it in, and what a courier costs to each state, put on the listing or template as they like; a
// courier booked for a sale by its seller, or by a buyer who can't get there, or for anything else; and where each one is.
// Paid for first, as anything bought on its own is (Services.swift). The words are shared.json's words.courier, what's worked
// out here is held to the website's by tests/fixtures/words/app.json's parcelFrom, withEstimate, courier… cases, and where a
// booking is now is said by the API.

// MARK: the parcel

/// What something's sent in: a bag or a box, each side in whole centimetres, its weight in kilograms, and how many the same.
public struct Parcel: Decodable, Sendable, Hashable {
    public var kind: String
    public var length: Double
    public var width: Double
    public var height: Double
    public var weight: Double
    public var count: Int

    enum CodingKeys: String, CodingKey { case kind, length, width, height, weight, count }

    public init(kind: String, length: Double, width: Double, height: Double, weight: Double, count: Int = 1) {
        self.kind = kind; self.length = length; self.width = width; self.height = height; self.weight = weight; self.count = count
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.or(.kind, "box")
        length = c.amount(.length) ?? 0
        width = c.amount(.width) ?? 0
        height = c.amount(.height) ?? 0
        weight = c.amount(.weight) ?? 0
        count = Int(c.amount(.count) ?? 1)
    }
}

/// A parcel as it's being typed, each number as its box has it (ParcelDraft).
public struct ParcelDraft: Sendable, Hashable {
    public var kind = "box"
    public var length = ""
    public var width = ""
    public var height = ""
    public var weight = ""
    public var count = "1"

    public init() {}

    /// One that's been kept, to change (parcelDraft()); a new one without.
    public init(_ p: Parcel?) {
        guard let p else { return }
        kind = p.kind
        length = Words.plain(p.length)
        width = Words.plain(p.width)
        height = Words.plain(p.height)
        weight = Words.plain(p.weight)
        count = String(p.count)
    }

    public init(kind: String, length: String, width: String, height: String, weight: String, count: String) {
        self.kind = kind; self.length = length; self.width = width; self.height = height; self.weight = weight; self.count = count
    }

    /// Whether they've started on it (parcelStarted()).
    public var started: Bool { [length, width, height, weight].contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }

    /// What's typed, as numbers: one that isn't a number yet is left out, for the words to ask for (parcelFrom()).
    public var typed: Typed {
        func number(_ s: String) -> Double? {
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            guard t.range(of: #"^[0-9]+(\.[0-9]+)?$|^\.[0-9]+$"#, options: .regularExpression) != nil else { return nil }
            return Double(t.hasPrefix(".") ? "0" + t : t)
        }
        let n = count.trimmingCharacters(in: .whitespacesAndNewlines)
        let many = n.isEmpty ? 1 : n.range(of: "^[0-9]+$", options: .regularExpression) != nil ? Double(n) ?? 0 : 0
        return Typed(kind: kind, length: number(length), width: number(width), height: number(height), weight: number(weight), count: many)
    }

    public struct Typed: Sendable, Hashable {
        public var kind: String
        public var length: Double?
        public var width: Double?
        public var height: Double?
        public var weight: Double?
        public var count: Double

        /// As the API takes it.
        public var json: JSON {
            var o: [String: JSON] = ["kind": .string(kind), "count": .number(count)]
            for (k, v) in [("length", length), ("width", width), ("height", height), ("weight", weight)] { if let v { o[k] = .number(v) } }
            return .object(o)
        }
    }
}

// MARK: an estimate

/// A shipping option as a listing keeps it, and the delivery time a template gives it.
public struct EstimateOption: Decodable, Sendable, Hashable {
    public var label: String
    public var cost: Double
    public var to: String
    public var time: String

    enum CodingKeys: String, CodingKey { case label, cost, to, time }

    public init(label: String, cost: Double, to: String, time: String) { self.label = label; self.cost = cost; self.to = to; self.time = time }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = c.or(.label, "")
        cost = c.amount(.cost) ?? 0
        to = c.or(.to, "")
        time = c.or(.time, "")
    }
}

/// What a courier costs from a place to each state, at our prices, and the ways to put that on a listing
/// (POST /api/couriers/estimate).
public struct CourierEstimate: Decodable, Sendable, Hashable {
    public struct Place: Decodable, Sendable, Hashable {
        public var price: Double

        enum CodingKeys: String, CodingKey { case price }

        public init(from decoder: Decoder) throws { price = try decoder.container(keyedBy: CodingKeys.self).amount(.price) ?? 0 }
    }
    /// A state's: to its main city, and a regional one (none where no courier goes).
    public struct State: Decodable, Sendable, Hashable {
        public var state: String
        public var city: Place?
        public var region: Place?
    }
    /// A way to use it: each state's, main cities only, or one Australia-wide.
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public var key: String
        public var title: String
        public var note: String
        public var options: [EstimateOption]
        public var id: String { key }
    }

    public var from: CourierParty
    public var parcel: Parcel
    public var states: [State]
    public var choices: [Choice]

    enum CodingKeys: String, CodingKey { case from, parcel, states, choices }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        from = c.or(.from, CourierParty())
        parcel = try c.decode(Parcel.self, forKey: .parcel)
        states = c.or(.states, [])
        choices = c.or(.choices, [])
    }
}

extension ListingForm {
    /// A courier's prices put on it, in place of the last ones (their names start with "Courier"), after the seller's own
    /// while there's room for them all, else on their own (withEstimate()).
    public mutating func use(_ estimate: [EstimateOption], most: Int) {
        let mine = shipping.filter { r in
            let name = r.label.trimmingCharacters(in: .whitespacesAndNewlines)
            return !name.isEmpty && name.range(of: #"^courier\b"#, options: [.regularExpression, .caseInsensitive]) == nil
        }
        let add = estimate.map { ShipRow(label: $0.label, cost: Words.costText($0.cost), to: $0.to) }
        shipping = mine.count + add.count <= most ? mine + add : add
    }
}

extension TemplateDraft {
    /// The same on a template, with where each delivers to and how long it takes.
    public mutating func use(_ estimate: [EstimateOption], most: Int) {
        let was = zip(form.shipping, times + Array(repeating: "", count: max(form.shipping.count - times.count, 0))).map { ($0, $1) }
        var next = form
        next.use(estimate, most: most)
        set(rows: next.shipping)
        for (i, r) in form.shipping.enumerated() {
            time(i, estimate.first { $0.label == r.label && $0.to == (r.to ?? "") }?.time ?? was.first { $0.0 == r }?.1 ?? "")
        }
    }
}

// MARK: booking one

/// Where it's picked up from, or goes to. A sale's other side comes from the sale.
public struct CourierParty: Decodable, Sendable, Hashable {
    public var name: String
    public var company: String
    public var line1: String
    public var line2: String
    public var suburb: String
    public var state: String
    public var postcode: String
    public var phone: String
    public var business: Bool

    enum CodingKeys: String, CodingKey { case name, company, line1, line2, suburb, state, postcode, phone, business }

    public init(name: String = "", company: String = "", line1: String = "", line2: String = "", suburb: String = "", state: String = "", postcode: String = "", phone: String = "", business: Bool = false) {
        self.name = name; self.company = company; self.line1 = line1; self.line2 = line2; self.suburb = suburb; self.state = state
        self.postcode = postcode; self.phone = phone; self.business = business
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        company = c.or(.company, "")
        line1 = c.or(.line1, "")
        line2 = c.or(.line2, "")
        suburb = c.or(.suburb, "")
        state = c.or(.state, "")
        postcode = c.or(.postcode, "")
        phone = c.or(.phone, "")
        business = c.or(.business, false)
    }

    /// "Eagle Farm QLD 4009".
    public var place: String { [suburb, state, postcode].filter { !$0.isEmpty }.joined(separator: " ") }

    /// The place alone, to price it by.
    var spot: JSON { ["suburb": .string(suburb), "state": .string(state), "postcode": .string(postcode), "business": .bool(business)] }
    /// Who's there and the street, once it's booked.
    var who: JSON {
        ["name": .string(name), "company": company.isEmpty ? .null : .string(company), "line1": .string(line1), "line2": line2.isEmpty ? .null : .string(line2), "phone": .string(phone)]
    }
}

/// What the booking form starts with (courier_form()): for a sale both addresses and what's known of the parcel, else where
/// the member is.
public struct CourierForm: Decodable, Sendable, Hashable {
    /// Couriers can be booked now.
    public var on: Bool
    /// "seller", "buyer" (having it picked up from the seller), or "other" (no sale).
    public var role: String
    public var title: String
    public var authenticated: Bool
    public var from: CourierParty?
    public var to: CourierParty?
    public var parcel: Parcel?
    public var contents: String
    /// What the buyer paid the seller for shipping; whether it was free; and whether the seller's still to send them the cost.
    public var paid: Double?
    public var free: Bool
    public var later: Bool
    /// What's in the way, or worth knowing: "unpaid", "booked" (which: `booking`) or "sent".
    public var why: String?
    public var booking: Int64?

    enum CodingKeys: String, CodingKey { case on, role, title, authenticated, from, to, parcel, contents, paid, free, later, why, booking }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.or(.on, true)
        role = c.or(.role, "other")
        title = c.or(.title, "")
        authenticated = c.or(.authenticated, true)
        from = c.maybe(.from)
        to = c.maybe(.to)
        parcel = c.maybe(.parcel)
        contents = c.or(.contents, "")
        paid = c.amount(.paid)
        free = c.or(.free, false)
        later = c.or(.later, false)
        why = c.maybe(.why)
        booking = c.maybe(.booking)
    }
}

/// One courier's price, in words.
public struct CourierOption: Decodable, Sendable, Hashable, Identifiable {
    public struct Day: Decodable, Sendable, Hashable {
        public var day: String
        public var label: String
    }

    public var key: String
    public var carrier: String
    public var service: String?
    public var price: Double
    public var print: Bool
    /// "1–2 business days", or none when the courier doesn't say.
    public var eta: String?
    /// What happens at the door.
    public var door: String
    /// The days it can be picked up, and between when.
    public var pickup: [Day]
    public var when: String?
    public var id: String { key }

    enum CodingKeys: String, CodingKey { case key, carrier, service, price, print, eta, door, pickup, when }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = c.or(.key, "")
        carrier = c.or(.carrier, "")
        service = c.maybe(.service)
        price = c.amount(.price) ?? 0
        print = c.or(.print, true)
        eta = c.maybe(.eta)
        door = c.or(.door, "")
        pickup = c.or(.pickup, [])
        when = c.maybe(.when)
    }

    /// "Swift Couriers, Road".
    public var name: String { Self.name(carrier, service) }

    static func name(_ carrier: String, _ service: String?) -> String { [carrier, service == carrier ? "" : service ?? ""].filter { !$0.isEmpty }.joined(separator: ", ") }
}

/// Each courier's price between two places, for an hour.
public struct CourierPrices: Decodable, Sendable, Hashable {
    public var quote: String
    public var options: [CourierOption]

    enum CodingKeys: String, CodingKey { case quote, options }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        quote = c.or(.quote, "")
        options = c.or(.options, [])
    }
}

/// A booking as it's asked for (courier_start()): one of the prices, the day, who's at each end, and what's in it.
public struct CourierOrder: Sendable, Hashable {
    public var quote: String?
    public var option: String?
    public var day: String?
    public var from: CourierParty?
    public var to: CourierParty?
    public var contents: String
    public var note: String
    public var agree: Bool

    public init(quote: String? = nil, option: String? = nil, day: String? = nil, from: CourierParty? = nil, to: CourierParty? = nil, contents: String = "", note: String = "", agree: Bool = false) {
        self.quote = quote; self.option = option; self.day = day; self.from = from; self.to = to; self.contents = contents; self.note = note; self.agree = agree
    }

    var json: JSON {
        ["quote": .string(quote ?? ""), "option": .string(option ?? ""), "day": .string(day ?? ""), "from": from?.who ?? .null, "to": to?.who ?? .null,
         "contents": .string(contents), "note": .string(note), "agree": .bool(agree)]
    }
}

/// A courier that's been booked (courier_doc()): all of it for whoever booked it (`mine`), and where it is for the other side of
/// its sale, who never sees what it cost.
public struct CourierBooking: Decodable, Sendable, Hashable, Identifiable {
    public struct Event: Decodable, Sendable, Hashable {
        public var at: String?
        public var what: String

        /// When, on their own clock: "3:04 pm", "Yesterday, 3:04 pm", "22 Dec, 3:04 pm".
        public func when(zone: TimeZone = .current, now: Date = Date()) -> String { Words.whenOn(at, zone: zone, now: now) }
    }

    public var id: Int64
    public var ref: String
    public var mine: Bool
    public var role: String
    /// "waiting", "booked", "collected", "delivered", "cancelled" or "failed".
    public var status: String
    /// Where it is, in words, and how it looks: "wait", "good", "bad" or "off".
    public var title: String
    public var line: String
    public var tone: String
    public var events: [Event]
    public var carrier: String
    public var service: String?
    public var signed: Bool
    public var number: String?
    public var day: String
    public var dayFrom: String?
    public var dayTo: String?
    public var route: String
    public var contents: String
    public var parcel: Parcel?
    public var print: Bool
    public var label: Bool
    /// The day it was due to be picked up has gone by, and nobody's scanned it.
    public var missed: Bool
    public var from: CourierParty?
    public var to: CourierParty?
    public var note: String?
    public var price: Double?
    public var extra: Double?
    public var madeAt: String?
    public var sale: ServiceSale?
    /// The sale it's for: its invoice, and its listing's title and number.
    public var invoice: String?
    public var listing: String?
    public var lot: Int64?
    public var canCancel: Bool
    public var cancelling: Bool
    public var canAsk: Bool
    /// What they told us is wrong with it, and what our team said.
    public var asked: String?
    public var answer: String?

    enum CodingKeys: String, CodingKey {
        case id, ref, mine, role, status, title, line, tone, events, carrier, service, signed, number, day, route, contents, parcel, print, label, missed, from, to, note, price, extra, sale, invoice, listing, lot
        case cancelling, asked, answer, dayFrom = "day_from", dayTo = "day_to", madeAt = "made_at", canCancel = "can_cancel", canAsk = "can_ask"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        ref = c.or(.ref, "")
        mine = c.or(.mine, false)
        role = c.or(.role, "")
        status = c.or(.status, "")
        title = c.or(.title, "")
        line = c.or(.line, "")
        tone = c.or(.tone, "wait")
        events = c.or(.events, [])
        carrier = c.or(.carrier, "")
        service = c.maybe(.service)
        signed = c.or(.signed, false)
        number = c.maybe(.number)
        day = c.or(.day, "")
        dayFrom = c.maybe(.dayFrom)
        dayTo = c.maybe(.dayTo)
        route = c.or(.route, "")
        contents = c.or(.contents, "")
        parcel = c.maybe(.parcel)
        print = c.or(.print, true)
        label = c.or(.label, false)
        missed = c.or(.missed, false)
        from = c.maybe(.from)
        to = c.maybe(.to)
        note = c.maybe(.note)
        price = c.amount(.price)
        extra = c.amount(.extra)
        madeAt = c.maybe(.madeAt)
        sale = c.maybe(.sale)
        invoice = c.maybe(.invoice)
        listing = c.maybe(.listing)
        lot = c.maybe(.lot)
        canCancel = c.or(.canCancel, false)
        cancelling = c.or(.cancelling, false)
        canAsk = c.or(.canAsk, false)
        asked = c.maybe(.asked)
        answer = c.maybe(.answer)
    }

    /// "Swift Couriers, Road".
    public var name: String { CourierOption.name(carrier, service) }
    /// It's on its way to being picked up or there: a sale it's for is sent by it.
    public var carrying: Bool { status != "cancelled" && status != "failed" }
    /// It's being booked or tracked, so where it is changes: how long until it's looked at again, or never.
    public var lookAgain: Double? { status == "waiting" ? 2.5 : status == "booked" && number == nil ? 20 : nil }
}

/// The couriers they've booked, newest first, and whether one can be booked now (GET /api/couriers).
public struct Couriers: Decodable, Sendable, Hashable {
    public var on: Bool
    public var couriers: [CourierBooking]

    enum CodingKeys: String, CodingKey { case on, couriers }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.or(.on, false)
        couriers = c.or(.couriers, [])
    }
}

// MARK: the words

/// The couriers' words, and what's worked out with them (shared.json's words.courier).
public struct CourierWords: Decodable, Sendable, Hashable {
    /// The parcel's boxes, and what's wrong with one.
    public var parcel: WordSet
    public var problems: WordSet
    public var limits: Limits
    /// "What would a courier cost?"
    public var estimate: WordSet
    /// Each state's main city and a regional one, as the estimate's worked out to.
    public var places: [Place]
    /// The booking form, and what couriers won't carry.
    public var form: WordSet
    public var never: [String]
    /// What's wrong with a booking before it's paid for.
    public var wrong: WordSet
    /// Their bookings, what they can say is wrong with one, and a sale's.
    public var page: WordSet
    public var help: [Reason]
    public var sale: WordSet

    public struct Side: Decodable, Sendable, Hashable {
        public var side: Double
        public var litres: Double
        public var kg: Double
    }
    public struct Limits: Decodable, Sendable, Hashable {
        public var count: Int
        public var bag: Side
        public var box: Side
        public var contents: Int
        public var note: Int
    }
    public struct Place: Decodable, Sendable, Hashable {
        public var state: String
        public var city: String
        public var region: String?
    }
    public struct Reason: Decodable, Sendable, Hashable, Identifiable {
        public var key: String
        public var label: String
        public var id: String { key }
    }
    /// One of a booking's facts, with its name.
    public struct Fact: Sendable, Hashable, Identifiable {
        public var label: String
        public var value: String
        public var id: String { label }

        public init(label: String, value: String) { self.label = label; self.value = value }
    }

    enum CodingKeys: String, CodingKey { case parcel, problems, limits, estimate, places, form, never, wrong, page, help, sale }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        parcel = c.or(.parcel, WordSet())
        problems = c.or(.problems, WordSet())
        limits = c.or(.limits, Limits(count: 10, bag: Side(side: 45, litres: 20, kg: 5), box: Side(side: 150, litres: 250, kg: 25), contents: 80, note: 100))
        estimate = c.or(.estimate, WordSet())
        places = c.or(.places, [])
        form = c.or(.form, WordSet())
        never = c.or(.never, [])
        wrong = c.or(.wrong, WordSet())
        page = c.or(.page, WordSet())
        help = c.or(.help, [])
        sale = c.or(.sale, WordSet())
    }

    // MARK: the parcel

    /// What's wrong with it, or nil (parcelProblem()).
    public func problem(_ p: ParcelDraft.Typed) -> String? {
        guard p.kind == "bag" || p.kind == "box" else { return problems["kind"] }
        let bag = p.kind == "bag", most = bag ? limits.bag : limits.box
        guard let l = p.length, let w = p.width, let h = p.height, [l, w, h].allSatisfy({ $0 >= 1 && $0.rounded() == $0 }) else { return problems["size"] }
        if max(l, w, h) > most.side || l * w * h / 1000 > most.litres { return problems[bag ? "bagSize" : "boxSize"] }
        guard let kg = p.weight else { return problems["noWeight"] }
        if kg < 0.1 || abs(Words.jsRound(kg * 10) - kg * 10) > 1e-6 { return problems["weight"] }
        if kg > most.kg { return problems[bag ? "bagWeight" : "boxWeight"] }
        if p.count.rounded() != p.count || p.count < 1 || p.count > Double(limits.count) { return problems["count"] }
        return nil
    }

    /// "Box, 40 × 30 × 20 cm, 5 kg"; "4 boxes, each 65 × 65 × 25 cm, 22 kg" (parcelLine()).
    public static func line(_ p: Parcel?) -> String {
        guard let p else { return "" }
        let size = "\(Words.plain(p.length)) × \(Words.plain(p.width)) × \(Words.plain(p.height)) cm, \(Words.plain(p.weight)) kg"
        return p.count > 1 ? "\(p.count) \(p.kind == "bag" ? "bags" : "boxes"), each \(size)" : "\(p.kind == "bag" ? "Bag" : "Box"), \(size)"
    }

    // MARK: an estimate

    /// "From Eagle Farm QLD 4009. Box, 40 × 30 × 20 cm, 5 kg."
    public func asked(_ e: CourierEstimate) -> String { Words.fill(estimate["from"], ["place": e.from.place, "parcel": Self.line(e.parcel)]) }

    /// A price in the table, with the place it's to: "$12 (Brisbane)"; that no courier goes there; or nothing for a state
    /// without a regional one.
    public func cell(_ s: CourierEstimate.State, regional: Bool) -> String {
        let place = places.first { $0.state == s.state }, near = regional ? place?.region : place?.city
        if regional, place != nil, near == nil { return "" }
        guard let p = regional ? s.region : s.city else { return estimate["none"] }
        return Words.moneyAuto(p.price) + (near.map { " (\($0))" } ?? "")
    }

    /// A state's name in the table: "New South Wales", "ACT".
    public func state(_ code: String) -> String { code == "ACT" ? code : Words.shipPlace(code).replacingOccurrences(of: "^the ", with: "", options: .regularExpression) }

    // MARK: booking one

    /// "Tuesday 5 January, between 9am and 5pm" (courierPickup()).
    public static func pickup(_ day: String?, _ from: String?, _ to: String?) -> String {
        let a = Words.cutoffLabel(from), b = Words.cutoffLabel(to), on = Words.enquiryDay(day ?? "")
        return a.isEmpty || b.isEmpty ? on : "\(on), between \(a) and \(b)"
    }

    /// Under the day it's picked up: when they come, and who has it ready: a buyer's courier picks it up from the seller
    /// (courierDayLine()).
    public func dayLine(role: String, when: String?) -> String {
        (when.map { Words.fill(form["dayWhen"], ["when": $0]) + " " } ?? "") + form[role == "buyer" ? "dayBuyer" : "dayHint"]
    }

    /// What's ticked before it's paid for: a buyer hasn't packed it, the seller has (courierAgree()).
    public func agreeLine(role: String) -> String { form[role == "buyer" ? "agreeBuyer" : "agree"] }
    /// Under a courier's name: how long it takes, what happens at the door, and whose printer its label needs (courierUnder()).
    public func under(role: String, _ o: CourierOption) -> String {
        [o.eta ?? "", o.door, form[o.print ? (role == "buyer" ? "printBuyer" : "print") : "noPrint"]].filter { !$0.isEmpty }.map { $0 + "." }.joined(separator: " ")
    }

    /// A price against what the buyer paid for shipping: how much over it is, or nothing to say (courierOver()).
    public func over(_ price: Double, paid: Double?) -> String? {
        guard let paid, price > paid else { return nil }
        return Words.fill(form["over"], ["amount": Words.moneyAuto(Words.jsRound((price - paid) * 100) / 100)])
    }

    private static func neat(_ s: String) -> String { s.filter { $0 != "<" && $0 != ">" }.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    private static func long(_ s: String) -> Int { s.unicodeScalars.count }

    /// One end of it: who's there, the street and a phone number (courierEndProblem()).
    public func problem(_ p: CourierParty?, side: String) -> String? {
        func say(_ key: String) -> String { Words.fill(wrong[key], ["side": wrong[side]]) }
        let name = Self.neat(p?.name ?? ""), one = Self.neat(p?.line1 ?? ""), two = Self.neat(p?.line2 ?? "")
        let phone = (p?.phone ?? "").filter { $0.isASCII && ($0.isNumber || $0 == "+") }
        if Self.long(name) < 2 || Self.long(name) > 60 { return say("name") }
        if Self.long(Self.neat(p?.company ?? "")) > 60 { return say("company") }
        if Self.long(one) < 3 || Self.long(one) > 100 || Self.long(two) > 60 { return say("street") }
        let box = #"(^|[^a-z])((g\.?\s*)?p\.?\s*o\.?\s*box|post\s+office\s+box|locked\s+bag|private\s+bag|parcel\s+locker|parcel\s+collect)([^a-z]|$)"#
        if "\(one) \(two)".range(of: box, options: [.regularExpression, .caseInsensitive]) != nil { return say("poBox") }
        let fine = [#"^(\+?61|0)[2-478][0-9]{8}$"#, "^1[38]00[0-9]{6}$", "^13[0-9]{4}$"].contains { phone.range(of: $0, options: .regularExpression) != nil }
        return fine ? nil : say("phone")
    }

    /// What's still to put right before it's paid for, or nil (courierProblem()).
    public func problem(_ o: CourierOrder) -> String? {
        if (o.option ?? "").isEmpty { return wrong["option"] }
        if (o.day ?? "").isEmpty { return wrong["day"] }
        let what = Self.long(Self.neat(o.contents))
        if what < 3 || what > limits.contents { return wrong["contents"] }
        if Self.long(Self.neat(o.note)) > limits.note { return wrong["note"] }
        return problem(o.from, side: "from") ?? problem(o.to, side: "to") ?? (o.agree ? nil : wrong["agree"])
    }

    // MARK: a booking

    /// What to do now it's booked, for whoever's handing it over (courierTodo()).
    public func todo(_ b: CourierBooking) -> [String] {
        guard b.status == "booked", !b.cancelling else { return [] }
        if b.missed { return b.mine && b.role != "buyer" ? [page["still"]] : [] }
        if b.role == "buyer" && b.mine { return [page["sellerTold"]] }
        if !b.mine && b.role != "buyer" { return [] }
        return [page["pack"], b.print ? page["print"] : Words.fill(page["write"], ["number": b.number ?? b.ref]), Words.fill(page["leave"], ["when": Self.pickup(b.day, b.dayFrom, b.dayTo)])]
    }

    /// One end on a line: "Sam Lee, Lee Motors, 4 Hill St, Unit 2, Dubbo NSW 2830" (courierAddress()).
    public static func address(_ p: CourierParty?) -> String {
        guard let p else { return "" }
        return [p.name, p.company == p.name ? "" : p.company, p.line1, p.line2, p.place].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// Its facts: all of them for whoever booked it, and never what it cost for the other side (courierFacts()).
    public func facts(_ b: CourierBooking) -> [Fact] {
        let all: [(String, String)] = [
            ("pickup", Self.pickup(b.day, b.dayFrom, b.dayTo)), ("from", Self.address(b.from)), ("to", Self.address(b.to)), ("contents", b.contents), ("parcel", Self.line(b.parcel)),
            ("door", form[b.signed ? "signed" : "left"]), ("note", b.note ?? ""), ("price", b.price.map { Words.moneyAuto($0) } ?? ""),
            ("extra", b.extra.flatMap { $0 == 0 ? nil : Words.moneyAuto($0) } ?? ""),
        ]
        return all.filter { !$0.1.isEmpty }.map { Fact(label: page[$0.0], value: $0.1) }
    }

    /// Where it is, on the sale: or what to do, for a seller whose buyer has sent one (courierSaleLine()).
    public func saleLine(_ b: CourierBooking, seller: Bool) -> String {
        if !seller || b.mine || b.role != "buyer" || b.status != "booked" || b.missed { return b.line }
        return Words.fill(sale[b.print ? "sellerTodo" : "sellerWrite"], ["when": Self.pickup(b.day, b.dayFrom, b.dayTo), "number": b.number ?? b.ref])
    }

    private static func ended(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.hasSuffix(".") || t.hasSuffix("!") || t.hasSuffix("?") ? t : t + "."
    }

    /// What they told us is wrong, and what our team said.
    public func asked(_ what: String) -> String { Words.fill(page["asked"], ["what": Self.ended(what)]) }
    public func answer(_ what: String) -> String { Words.fill(page["answer"], ["what": Self.ended(what)]) }
}

// MARK: the calls

extension TyrebiterAPI {
    /// What a courier costs from a place to each state, for what it's sent in.
    public func courierEstimate(from: CourierParty, parcel: ParcelDraft.Typed) async throws -> CourierEstimate {
        try JSONDecoder().decode(CourierEstimate.self, from: try await call("POST", "/api/couriers/estimate", body: ["from": from.spot, "parcel": parcel.json]))
    }

    /// The couriers they've booked.
    public func couriers() async throws -> Couriers { try JSONDecoder().decode(Couriers.self, from: try await call("GET", "/api/couriers")) }

    /// One of them, or the one on its way for a sale of theirs (404 when it's neither).
    public func courier(_ id: Int64) async throws -> CourierBooking { try JSONDecoder().decode(CourierBooking.self, from: try await call("GET", "/api/couriers/\(id)")) }

    /// What the form starts with, for a sale (either side of it) or for anything else.
    public func courierForm(sale: String? = nil) async throws -> CourierForm {
        try JSONDecoder().decode(CourierForm.self, from: try await call("GET", "/api/couriers/form\(sale.map { "?invoice=\(Self.enc($0))" } ?? "")"))
    }

    /// What each courier charges between two places.
    public func courierPrices(sale: String?, from: CourierParty, to: CourierParty, parcel: ParcelDraft.Typed) async throws -> CourierPrices {
        var body: [String: JSON] = ["from": from.spot, "to": to.spot, "parcel": parcel.json]
        if let sale { body["invoice"] = .string(sale) }
        return try JSONDecoder().decode(CourierPrices.self, from: try await call("POST", "/api/couriers/prices", body: .object(body)))
    }

    /// Pays for one the way they chose, and books it: `ServiceBought.courier`.
    public func buyCourier(_ order: CourierOrder, how: PlanPay) async throws -> ServiceBought { try await buy(["kind": "courier", "booking": order.json], how: how) }

    /// Cancels one the courier hasn't got yet.
    public func cancelCourier(_ id: Int64) async throws -> CourierBooking {
        try JSONDecoder().decode(CourierBooking.self, from: try await call("POST", "/api/couriers/\(id)", body: ["op": "cancel"]))
    }

    /// Tells our team what's wrong with one.
    public func askAboutCourier(_ id: Int64, reason: String, note: String) async throws -> CourierBooking {
        try JSONDecoder().decode(CourierBooking.self, from: try await call("POST", "/api/couriers/\(id)", body: ["op": "help", "reason": .string(reason), "note": .string(note)]))
    }

    /// Its label, as a PDF (refused with 409 while it's on its way).
    public func courierLabel(_ id: Int64) async throws -> Data { try await call("GET", "/api/couriers/\(id)/label") }
}
