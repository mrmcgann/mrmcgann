import Foundation

/// One way a buyer can get it (migration 90; the reference site's shipping), as the API gives a listing's (its `delivery`:
/// lot_delivery_choices()) and as a purchase keeps the one chosen: pick-up, free shipping, one of the seller's shipping
/// costs (each item's or the order's, on a Buy Now only listing of several), or shipping the seller prices after the sale.
public struct DeliveryChoice: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var kind: String
    public var label: String
    public var cost: Double?
    public var per: String?
    /// Combined shipping (migration 92), as a purchase keeps it: the purchase it goes with, its reference and title.
    public var with: String?
    public var withTitle: String?
    /// Delivery times (migration 93): how long delivery takes once it's sent, in business days, and the estimated delivery
    /// if it's paid now (two days, "YYYY-MM-DD").
    public var days: [Int]?
    public var arrive: [String]?
    /// Where a shipping option delivers to, when its template says (migration 94): "AU" (Australia-wide) or one state.
    public var to: String?

    public var id: String { key }

    enum CodingKeys: String, CodingKey { case key, kind, label, cost, per, with, withTitle = "with_title", days, arrive, to }

    public init(key: String, kind: String, label: String, cost: Double?, per: String? = nil, with: String? = nil, withTitle: String? = nil, to: String? = nil) {
        self.key = key; self.kind = kind; self.label = label; self.cost = cost; self.per = per; self.with = with; self.withTitle = withTitle
        self.to = Words.destOf(to)
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = c.or(.key, "")
        kind = c.or(.kind, "")
        label = c.or(.label, "")
        cost = c.amount(.cost)
        per = c.maybe(.per)
        with = c.maybe(.with)
        withTitle = c.maybe(.withTitle)
        days = try? c.decodeIfPresent([Int].self, forKey: .days)
        arrive = try? c.decodeIfPresent([String].self, forKey: .arrive)
        to = Words.destOf(c.maybe(.to))
    }
}

/// The member's other purchase from the seller combined shipping goes with (migration 92; my_lot_state()'s and
/// sale_contacts()'s `combine`): on its way to them and not paid for yet, and where it's going.
public struct CombineWith: Decodable, Sendable, Hashable {
    public var invoice: String
    public var ref: String
    public var title: String
    public var shipTo: ShipTo?

    enum CodingKeys: String, CodingKey { case invoice, ref, title, shipTo = "ship_to" }

    public init(invoice: String, ref: String, title: String, shipTo: ShipTo?) {
        self.invoice = invoice; self.ref = ref; self.title = title; self.shipTo = shipTo
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invoice = c.or(.invoice, "")
        ref = c.or(.ref, "")
        title = c.or(.title, "")
        shipTo = c.maybe(.shipTo)
    }
}

/// Where the buyer wants it sent. Only the seller sees it (and our team, if something goes wrong).
public struct ShipTo: Codable, Sendable, Hashable {
    public var name: String
    public var line1: String
    public var line2: String?
    public var suburb: String
    public var state: String
    public var postcode: String

    public init(name: String = "", line1: String = "", line2: String? = nil, suburb: String = "", state: String = "", postcode: String = "") {
        self.name = name; self.line1 = line1; self.line2 = line2; self.suburb = suburb; self.state = state; self.postcode = postcode
    }

    enum CodingKeys: String, CodingKey { case name, line1, line2, suburb, state, postcode }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        line1 = c.or(.line1, "")
        line2 = c.maybe(.line2)
        suburb = c.or(.suburb, "")
        state = c.or(.state, "")
        postcode = c.or(.postcode, "")
    }

    /// As the API takes it (the website's cleanShipTo(), sent tidied).
    public var json: JSON {
        var o: [String: JSON] = ["name": .string(name), "line1": .string(line1), "suburb": .string(suburb), "state": .string(state), "postcode": .string(postcode)]
        if let l = line2, !l.isEmpty { o["line2"] = .string(l) }
        return .object(o)
    }
}

/// shipping.ts (migration 90): what a choice comes to, the cell a purchase shows, the address checked and tidied, and in
/// a line; held to the website's by app.json's shipTotal, shippingCell, shipTo and deliverySent cases.
extension Words {
    /// The states an address can be in (ship_to_clean() takes the same).
    public static let shipStates = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"]

    /// What a choice's shipping comes to for how many they buy: each item's, once for the order, nothing for pick-up
    /// or free shipping, or nil while the seller is to send it.
    public static func shipTotal(_ c: DeliveryChoice?, quantity: Int = 1) -> Double? {
        guard let c, c.kind != "later", let cost = c.cost, cost.isFinite else { return nil }
        let q = max(1, quantity)
        return jsRound(cost * Double(c.per == "item" ? q : 1) * 100) / 100
    }

    /// The shipping a purchase shows beside "Shipping": "Free", "$75 ($25 each)", "$25 for the order", the seller's cost
    /// once sent (with their note), or that it's to come; nothing for a pick-up.
    public static func shippingCell(_ d: DeliveryChoice?, shipping: Double?, quantity: Int = 1, note: String? = nil, words: WordSet) -> String? {
        guard let d, d.kind != "pickup" else { return nil }
        let q = max(1, quantity)
        if d.kind == "later" {
            guard let shipping else { return words["costToCome"] }
            let n = (note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return "\(moneyAuto(shipping))\(n.isEmpty ? "" : " (\(n))")"
        }
        let total = shipping ?? shipTotal(d, quantity: q) ?? 0
        if total == 0 { return words["free"] }
        if q > 1 && d.per == "item" { return "\(moneyAuto(total)) (\(moneyAuto(d.cost ?? 0)) each)" }
        if q > 1 && d.per == "order" { return "\(moneyAuto(total)) for the order" }
        return moneyAuto(total)
    }

    /// What's wrong with a delivery address (nil when it's fine): ship_to_clean() refuses with the same words.
    public static func shipToProblem(_ a: ShipTo?) -> String? {
        func t(_ s: String?) -> String { (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if t(a?.name).count < 2 { return "Add the name to send it to." }
        if t(a?.line1).count < 3 { return "Add the street address." }
        if t(a?.suburb).count < 2 { return "Add the suburb." }
        if !shipStates.contains(t(a?.state).uppercased()) { return "Choose the state." }
        if t(a?.postcode).range(of: #"^[0-9]{4}$"#, options: .regularExpression) == nil { return "Add the 4-digit postcode." }
        return nil
    }

    /// A delivery address, tidied the way ship_to_clean() keeps it.
    public static func cleanShipTo(_ a: ShipTo) -> ShipTo {
        func t(_ s: String?, _ max: Int) -> String {
            let one = (s ?? "").replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
            return String(one.prefix(max))
        }
        let line2 = t(a.line2, 120)
        return ShipTo(name: t(a.name, 80), line1: t(a.line1, 120), line2: line2.isEmpty ? nil : line2, suburb: t(a.suburb, 60), state: t(a.state, 3).uppercased(), postcode: t(a.postcode, 4))
    }

    /// An address on the seller's sale: "Mel Hollis, 12 Example St, Unit 4, Paddington QLD 4064".
    public static func shipToLine(_ a: ShipTo?) -> String {
        guard let a else { return "" }
        let last = [a.suburb, a.state, a.postcode].filter { !$0.isEmpty }.joined(separator: " ")
        return [a.name, a.line1, a.line2 ?? "", last].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// "You sent the shipping cost: $35.50. Change it until the sale's paid." (DELIVERY_WORDS.sent)
    public static func deliverySent(_ amount: Double) -> String { "You sent the shipping cost: \(moneyAuto(amount)). Change it until the sale's paid." }

    /// A listing's combined shipping, as its page says it (combineLine(): migration 92): "Combined shipping, with another
    /// item from this seller: $2 each".
    public static func combineLine(_ cost: Double, per: String?) -> String {
        let tail = per == "item" ? " each" : per == "order" ? " an order" : ""
        return "Combined shipping, with another item from this seller: \(cost > 0 ? "\(moneyAuto(cost))\(tail)" : "free")"
    }

    // ---- delivery times and sending it (migration 93; shipping.ts' words, held by app.json's cases)

    /// A delivery time's words: "2–5 business days", "1 business day" (SHIP_TIMES), or nil for one that isn't.
    public static func shipTimeLabel(_ key: String?) -> String? {
        guard let key, ["1", "1-2", "1-3", "2-5", "3-7", "5-10", "7-15"].contains(key) else { return nil }
        if key == "1" { return "1 business day" }
        return key.replacingOccurrences(of: "-", with: "–") + " business days"
    }

    /// An order cut-off on the seller's clock: "2pm", "2:30pm", "12pm" (cutoffLabel()).
    public static func cutoffLabel(_ hhmm: String?) -> String {
        guard let hhmm, hhmm.count == 5, hhmm.range(of: #"^([01][0-9]|2[0-3]):[0-5][0-9]$"#, options: .regularExpression) != nil,
              let h = Int(hhmm.prefix(2)) else { return "" }
        let m = String(hhmm.suffix(2))
        return "\(h % 12 == 0 ? 12 : h % 12)\(m == "00" ? "" : ":\(m)")\(h < 12 ? "am" : "pm")"
    }

    /// How quickly the seller sends it (dispatchLine()), on their clock (`zone`: the state's city), or nil without a
    /// handling time.
    public static func dispatchLine(handling: Double?, cutoff: String?, zone: String) -> String? {
        guard let handling, handling.isFinite else { return nil }
        let n = max(0, Int(handling.rounded()))
        let cut = cutoffLabel(cutoff)
        if n == 0 { return cut.isEmpty ? "Sent the same business day as it's paid." : "Sent the same business day when it's paid by \(cut) \(zone) time." }
        return "Sent within \(n == 1 ? "1 business day" : "\(n) business days") of payment\(cut.isEmpty ? "" : " (paid by \(cut) \(zone) time on a business day counts from that day)")."
    }

    /// A choice's estimated delivery if it's paid now: "Estimated delivery: Tuesday 29 December to Monday 4 January".
    public static func arriveLine(_ arrive: [String?]?) -> String? {
        guard let arrive, arrive.count == 2, let a0 = arrive[0], let b0 = arrive[1] else { return nil }
        let a = enquiryDay(a0), b = enquiryDay(b0)
        if a.isEmpty || b.isEmpty { return nil }
        return "Estimated delivery: \(a == b ? a : "\(a) to \(b)")"
    }

    /// The day it's to be sent by, to the seller ("Send it by Wednesday 23 December.") or the buyer, as where it's up to
    /// says (migration 95: the sale's send_state): due today, or late with what to do now (sendByLine()).
    public static func sendByLine(_ day: String?, seller: Bool, state: String? = nil) -> String? {
        let d = enquiryDay(day ?? "")
        if d.isEmpty { return nil }
        if state == "today" { return seller ? "Send it today, \(d)." : "The seller sends it today, \(d)." }
        if state == "late" {
            return seller
                ? "Late: it was due to be sent by \(d). Send it as soon as you can and mark it as sent, or tell your buyer what's holding it up."
                : "It was due to be sent by \(d) and isn't marked as sent yet. Ask the seller what's happening."
        }
        return seller ? "Send it by \(d)." : "The seller sends it by \(d)."
    }

    /// How it was sent (trackingLine()): "Tracking number: 33ABC1234 (Australia Post).", "Sent with Couriers Please.".
    public static func trackingLine(courier: String?, number: String?) -> String? {
        let c = (courier ?? "").trimmingCharacters(in: .whitespaces), n = (number ?? "").trimmingCharacters(in: .whitespaces)
        if !n.isEmpty { return "Tracking number: \(n)\(c.isEmpty ? "" : " (\(c))")." }
        if !c.isEmpty { return "Sent with \(c)." }
        return nil
    }

    /// What's wrong with a courier or tracking number (sentProblem(); the database refuses with the same words), from the
    /// shared words: DELIVERY_WORDS.courierProblem and numberProblem.
    public static func sentProblem(courier: String, number: String, words: WordSet) -> String? {
        let c = courier.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let n = number.filter { !$0.isWhitespace }
        if !c.isEmpty && (c.count > 40 || c.range(of: #"^[A-Za-z0-9 &'.()-]+$"#, options: .regularExpression) == nil) { return words["courierProblem"] }
        if !n.isEmpty && (n.count > 40 || n.range(of: #"^[A-Za-z0-9-]+$"#, options: .regularExpression) == nil) { return words["numberProblem"] }
        return nil
    }

    // ---- shipping by destination, and delivery estimates in search (migration 94; shipping.ts' words, held by app.json's
    // cases): each shipping option on a template delivers Australia-wide or to one state or territory, and a search
    // result's card shows the shipping and expected delivery to where the buyer is (the reference site's "delivery location")

    /// The states an address can be in, and their names (shipPlace(), held for every one by app.json's shipPlace cases).
    static let shipStateNames = ["ACT": "Australian Capital Territory", "NSW": "New South Wales", "NT": "Northern Territory", "QLD": "Queensland",
                                 "SA": "South Australia", "TAS": "Tasmania", "VIC": "Victoria", "WA": "Western Australia"]

    /// Where a shipping option can deliver to, as the website reads it: "AU" (Australia-wide) or a state, in capitals; nil
    /// for anything else.
    public static func destOf(_ code: String?) -> String? {
        let c = (code ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return c == "AU" || shipStateNames[c] != nil ? c : nil
    }

    /// A destination as a sentence says it: "Australia-wide", "Queensland", "the Northern Territory" (shipPlace()).
    public static func shipPlace(_ code: String?) -> String {
        guard let c = destOf(code) else { return "" }
        if c == "AU" { return "Australia-wide" }
        let name = shipStateNames[c] ?? c
        return c == "NT" || c == "ACT" ? "the \(name)" : name
    }

    /// A destination as a list says it: "Australia-wide", "Queensland", "Northern Territory" (shipDestName()).
    public static func shipDestName(_ code: String?) -> String {
        guard let c = destOf(code) else { return "" }
        return c == "AU" ? "Australia-wide" : shipStateNames[c] ?? c
    }

    /// A shipping cost in its box, while it isn't being typed: "15", "8.50", and nothing where there's none (costText()).
    public static func costText(_ cost: Double?) -> String {
        guard let cost, cost.isFinite else { return "" }
        return cost.rounded() == cost ? plain(cost) : String(format: "%.2f", cost)
    }

    /// A shipping option's limit: "Queensland only" (nil when it goes Australia-wide or doesn't say; destOnly()).
    public static func destOnly(_ code: String?) -> String? {
        guard let c = destOf(code), c != "AU", let name = shipStateNames[c] else { return nil }
        return "\(name) only"
    }

    /// A delivery time's business days ("2-5": [2, 5]; shipTimeDays()), or nil for one that isn't.
    public static func shipTimeDays(_ key: String?) -> (Int, Int)? {
        guard shipTimeLabel(key) != nil, let key else { return nil }
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard let a = parts.first else { return nil }
        return (a, parts.count > 1 ? parts[1] : a)
    }

    /// What's wrong with sending a shipping option to a state (nil when it goes there; reachProblem()): one for one state
    /// goes only to an address in it, as the database refuses.
    public static func reachProblem(kind: String?, to: String?, state: String?) -> String? {
        guard kind == "ship", let t = destOf(to), t != "AU" else { return nil }
        return destOf(state) == t ? nil : "That shipping option only delivers to \(shipPlace(t))."
    }

    /// Combined shipping, chosen: what it goes with (DELIVERY_WORDS.combineWith), or why it can't be chosen yet
    /// (DELIVERY_WORDS.combineOnly), from the shared words.
    public static func combineWith(_ w: CombineWith?, words: WordSet) -> String {
        guard let w else { return words["combineOnly"] }
        let place = shipToLine(w.shipTo)
        return "It's sent with your \(w.title) (\(w.ref))\(place.isEmpty ? "" : ", to \(place)")."
    }
}

/// A buyer's choice as they buy: which way, the address, what's wrong (nil when it can go) and what's sent with Buy Now
/// (the website's DeliveryDraft). One way only is chosen for them; the address they last used fills in.
public struct DeliveryDraft: Sendable, Hashable {
    public var key: String?
    public var address = ShipTo()

    public init() {}

    public func chosen(_ choices: [DeliveryChoice]) -> DeliveryChoice? { choices.first { $0.key == key } }

    public mutating func start(_ choices: [DeliveryChoice], last: ShipTo?) {
        key = choices.count == 1 ? choices[0].key : nil
        if let last, address.line1.isEmpty { address = last }
    }

    public func problem(_ choices: [DeliveryChoice], words: WordSet, combine: CombineWith? = nil) -> String? {
        if choices.isEmpty { return nil }
        guard let c = chosen(choices) else { return words["chooseFirst"] }
        // combined shipping goes with the other purchase, to its address (migration 92)
        if c.kind == "combine" { return combine == nil ? words["combineOnly"] : nil }
        // and a shipping option for one state goes only to an address in it (migration 94)
        return c.kind == "pickup" ? nil : Words.shipToProblem(address) ?? Words.reachProblem(kind: c.kind, to: c.to, state: address.state)
    }

    /// What Buy Now (or choosing on the purchase page) sends: the way's key, and the tidied address unless it's picked up.
    public func body(_ choices: [DeliveryChoice]) -> [String: JSON] {
        guard let c = chosen(choices) else { return [:] }
        var o: [String: JSON] = ["delivery": .string(c.key)]
        if c.kind != "pickup" && c.kind != "combine" { o["shipTo"] = Words.cleanShipTo(address).json }
        return o
    }
}

extension TyrebiterAPI {
    /// How they'll get it, on their purchase page, once (an auction's winner, migration 90): the purchase's contacts as
    /// they are now.
    public func chooseDelivery(_ invoiceId: String, body: [String: JSON]) async throws {
        var b = body
        b["action"] = .string("delivery")
        b["invoiceId"] = .string(invoiceId)
        _ = try await call("POST", "/api/purchase", body: .object(b))
    }

    /// The seller sends the shipping cost for shipping they arrange after the sale (the reference site's "Send shipping costs").
    public func sendShipping(_ invoiceId: String, amount: Double, note: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "shipping", "invoiceId": .string(invoiceId), "amount": .number(amount), "note": .string(note)])
    }

    /// The seller says it's sent, with its courier and tracking number if they like (migration 93): the buyer is told.
    public func markSent(_ invoiceId: String, courier: String, number: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "sent", "invoiceId": .string(invoiceId), "courier": .string(courier), "number": .string(number)])
    }
}

/// A search result's shipping (migration 94; the reference site's cards): the cost line, and the expected delivery when it's known
/// for where the buyer is.
public struct CardShipping: Sendable, Hashable {
    public var line: String
    public var eta: String?
    public var free: Bool

    public init(line: String, eta: String?, free: Bool) { self.line = line; self.eta = eta; self.free = free }
}

extension Words {
    /// A search result's shipping lines for the state the buyer's delivering to (cardShipping(); nil while we don't know):
    /// free shipping and how long it takes; else the cheapest option that reaches them ("$12 shipping to Queensland",
    /// "$18 shipping Australia-wide") with its expected delivery; "Shipping from $8" while we don't know where they are, or
    /// for options that don't say; "No shipping to Victoria" when none does; "Shipping available" when it's priced after
    /// the sale; nothing for a pick-up, or a listing that isn't live. The expected delivery is the handling time and the
    /// option's delivery time, in business days.
    public static func cardShipping(status: String?, pickup: String?, shipFree: Bool, shipping: [ShipOption], shipArrange: Bool,
                                    shipHandling: Double?, shipTimes: [String?], state: String?) -> CardShipping? {
        guard status == "live", pickup != "must" else { return nil }
        let dest = destOf(state)
        let place = dest == "AU" ? nil : dest
        func eta(_ i: Int) -> String? {
            guard let h = shipHandling, h.isFinite, i < shipTimes.count, let d = shipTimeDays(shipTimes[i]) else { return nil }
            let n = max(0, Int(jsRound(h)))
            let lo = n + d.0, hi = n + d.1
            return lo == hi ? "Expected delivery in \(lo) business day\(lo == 1 ? "" : "s")" : "Expected delivery in \(lo)–\(hi) business days"
        }
        func money(_ cost: Double) -> String { moneyAuto(cost) }
        if shipFree { return CardShipping(line: "Free shipping", eta: eta(0), free: true) }
        let opts = shipping.enumerated().compactMap { (i, o) -> (i: Int, cost: Double, to: String?)? in
            let cost = o.raw.jsNumber
            return cost.isFinite && cost >= 0 ? (i: i, cost: cost, to: o.to) : nil
        }
        if !opts.isEmpty {
            func cheapest(_ list: [(i: Int, cost: Double, to: String?)]) -> (i: Int, cost: Double, to: String?) {
                list.dropFirst().reduce(list[0]) { $1.cost < $0.cost ? $1 : $0 }
            }
            if let place {
                let reach = opts.filter { $0.to == "AU" || $0.to == place }
                if !reach.isEmpty {
                    let o = cheapest(reach)
                    let line = o.to == "AU" ? (o.cost > 0 ? "\(money(o.cost)) shipping Australia-wide" : "Free shipping Australia-wide")
                        : (o.cost > 0 ? "\(money(o.cost)) shipping to \(shipPlace(place))" : "Free shipping to \(shipPlace(place))")
                    return CardShipping(line: line, eta: eta(o.i), free: false)
                }
                let open = opts.filter { $0.to == nil }
                return CardShipping(line: open.isEmpty ? "No shipping to \(shipPlace(place))" : "Shipping from \(money(cheapest(open).cost))", eta: nil, free: false)
            }
            let o = cheapest(opts)
            if o.to == "AU" {
                return CardShipping(line: o.cost > 0 ? "\(money(o.cost)) shipping Australia-wide" : "Free shipping Australia-wide", eta: eta(o.i), free: false)
            }
            return CardShipping(line: "Shipping from \(money(o.cost))", eta: nil, free: false)
        }
        return shipArrange ? CardShipping(line: "Shipping available", eta: nil, free: false) : nil
    }

    /// A card's shipping, as its listing has it.
    public static func cardShipping(_ l: CardLot, state: String?) -> CardShipping? {
        cardShipping(status: l.status, pickup: l.pickup, shipFree: l.shipFree, shipping: l.shipping, shipArrange: l.shipArrange,
                     shipHandling: l.shipHandling, shipTimes: l.shipTimes, state: state)
    }
}
