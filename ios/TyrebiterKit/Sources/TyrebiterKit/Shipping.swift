import Foundation

/// One way a buyer can get it (migration 90; Trade Me's shipping), as the API gives a listing's (its `delivery`:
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

    public var id: String { key }

    enum CodingKeys: String, CodingKey { case key, kind, label, cost, per, with, withTitle = "with_title" }

    public init(key: String, kind: String, label: String, cost: Double?, per: String? = nil, with: String? = nil, withTitle: String? = nil) {
        self.key = key; self.kind = kind; self.label = label; self.cost = cost; self.per = per; self.with = with; self.withTitle = withTitle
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
        return c.kind == "pickup" ? nil : Words.shipToProblem(address)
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

    /// The seller sends the shipping cost for shipping they arrange after the sale (Trade Me's "Send shipping costs").
    public func sendShipping(_ invoiceId: String, amount: Double, note: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "shipping", "invoiceId": .string(invoiceId), "amount": .number(amount), "note": .string(note)])
    }
}
