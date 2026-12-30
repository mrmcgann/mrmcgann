import Foundation

/// Buying's sums and sentences, written the website's way (src/lib/buyWords.ts, live.ts, listItem.ts, feedback.ts) and
/// held to it word for word by the cases in tests/fixtures/words/app.json, which the Android app's tests read too. The
/// words that stand alone come from the shared lists (BuyWords); these are the ones with a number or a name in them.
extension Words {
    // ---- the line above a listing

    /// "Seller located in Dandenong, VIC · 40 views" (locatedLine()), from the listing words' own ("located", "view", "views").
    public static func locatedLine(_ place: String, views: Int, lot: WordSet) -> String {
        [place.isEmpty ? "" : "\(lot["located"]) \(place)", "\(views) \(views == 1 ? lot["view"] : lot["views"])"].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// "18 others watchlisted" (watchedLine()): everyone watching it but the member looking; "" when nobody else is.
    public static func watchedLine(_ watchers: Int, mine: Bool, lot: WordSet) -> String {
        let n = max(0, watchers - (mine ? 1 : 0))
        return n == 0 ? "" : "\(n) \(n == 1 ? lot["other"] : lot["others"]) \(lot["watchlisted"])"
    }

    // ---- a business's offer to the members watching its listing (migration 84), for a member who got it

    /// An offer's lines on the listing (watchOfferLines()): the price and how much off the asking price it is now (the
    /// asking price can have come down since), or what's included; when it ends on the listing's clock (`city`, the
    /// listing's state's: `Shared.zone(_:)`); and what "Ask about this offer" fills the email with. The sentences are the
    /// shared words' (`BuyWords.watchOffer`), their blanks filled once each.
    public static func watchOfferLines(_ o: WatchOffer, city: String, words: WordSet) -> WatchOfferLines {
        let discount = o.kind == "discount" && o.price != nil
        let off = discount ? (o.asking ?? 0) - (o.price ?? 0) : 0
        return WatchOfferLines(
            title: fill(words["title"], ["store": o.store]),
            price: discount ? money(o.price) : nil,
            off: discount && off > 0 ? fill(words["off"], ["amount": money(off)]) : nil,
            extra: discount ? nil : o.extra,
            // one with its price on application (migration 164) has no price to say it's at
            extraLabel: words[o.asking == nil ? "withIt" : "extra"],
            ends: fill(words["ends"], ["day": enquiryDay(o.lastDay), "city": city]),
            ask: fill(words["askText"], ["what": discount ? money(o.price) : "\"\(o.extra ?? "")\""]))
    }

    // ---- a business's listing (migration 85): more of its listings, and its hours today

    /// "More from Westside Trucks" (moreFromLine()).
    public static func moreFromLine(_ store: String, lot: WordSet) -> String { "\(lot["moreFrom"]) \(store)" }

    /// "See all 8 listings ›" (seeAllLine()).
    public static func seeAllLine(_ n: Double?, lot: WordSet) -> String {
        let k = max(0, Int((n ?? 0).rounded(.down)))
        return "\(lot["seeAll"]) \(k) \(k == 1 ? lot["listing"] : lot["listings"]) ›"
    }

    private static let dayKeys = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

    /// A business's hours today on its own clock (todayLine()): "Open today 8:30 am to 5:30 pm (Brisbane time)", "Closed
    /// today", or "" when it hasn't set its hours.
    public static func todayLine(_ hours: [String: [String]], zone: Zone, now: Date, lot: WordSet) -> String {
        guard !hours.isEmpty else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: zone.tz) ?? TimeZone(identifier: "Australia/Brisbane")!
        let day = dayKeys[cal.component(.weekday, from: now) - 1]
        guard let h = hours[day], h.count == 2 else { return lot["closedToday"] }
        return "\(lot["openToday"]) \(StoreLines.hoursLine(hours, day: day)) (\(zone.name) time)"
    }

    // ---- a business's enquiry forms (migration 79): a viewing's day and time

    private static let dayLong = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private static let monthLong = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    /// A day a business offers ("2027-01-02") in words (enquiryDay()): "Saturday 2 January"; "" for anything else.
    public static func enquiryDay(_ day: String) -> String {
        let parts = day.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } }),
              let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]) else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        guard let date = cal.date(from: DateComponents(year: y, month: m, day: d)) else { return "" }
        let back = cal.dateComponents([.year, .month, .day, .weekday], from: date)
        guard back.year == y, back.month == m, back.day == d, let w = back.weekday else { return "" }
        return "\(dayLong[w - 1]) \(d) \(monthLong[m - 1])"
    }

    /// A time it offers ("09:30") in words (enquiryTime()): "9:30 am", "12:00 pm", "12:30 am"; "" for anything else.
    public static func enquiryTime(_ time: String) -> String {
        let parts = time.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 2, parts[1].count == 2, parts.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } }),
              let h = Int(parts[0]), let m = Int(parts[1]), h <= 23, m <= 59 else { return "" }
        return "\((h + 11) % 12 + 1):\(parts[1]) \(h < 12 ? "am" : "pm")"
    }

    // ---- an asking price (migration 64): contacted, not bid on

    /// "$12,500" or "$12,500 or near offer" (askingLine()); `nearOffer` is the asking words' own ("or near offer").
    public static func askingLine(_ price: Double, near: Bool, nearOffer: String) -> String { "\(money(price))\(near ? " \(nearOffer)" : "")" }

    /// When an asking-price listing went up, as a card says it (listedAgo()), on Brisbane days (UTC+10 all year).
    public static func listedAgo(_ iso: String?, now: Date) -> String {
        guard let t = instant(iso) else { return "" }
        func day(_ d: Date) -> Int { Int(((d.timeIntervalSince1970 * 1000 + 10 * 3_600_000) / 86_400_000).rounded(.down)) }
        let d = day(now) - day(t)
        if d <= 0 { return "Listed today" }
        if d == 1 { return "Listed yesterday" }
        if d <= 30 { return "Listed \(d) days ago" }
        return "Listed more than a month ago"
    }

    // ---- a store's sale on an asking price (migration 67)

    /// What a listing on sale shows beside its price (saleLines()).
    public struct Sale: Sendable, Hashable {
        /// "Was $10,000": the price it had for the 28 days before the sale
        public var was: String
        /// "10% off", from 5% (rounded down), else nil
        public var off: String?
        /// "Sale ends Saturday 3 January"
        public var ends: String
    }

    /// An asking-price listing on sale until a time still to come, below the price it was (saleOn() and saleLines()). One
    /// whose price is plus GST (migration 164) says which of its two prices that was: the full one.
    public static func saleLines(method: String?, price: Double?, was: Double?, endsAt: String?, plusGst: Bool = false, now: Date) -> Sale? {
        guard method == "classified", let price, price > 0, let was, was > price, let end = instant(endsAt), end > now else { return nil }
        let off = Int(((was - price) * 100 / was).rounded(.down))
        return Sale(was: "Was \(money(was))\(plusGst ? " including GST" : "")", off: off >= 5 ? "\(off)% off" : nil, ends: "Sale ends \(dateLong(endsAt))")
    }

    // ---- the next bid (the database's rule: place_bid() refuses less)

    /// The step between bids, the reference site's in whole dollars: $1 up to $200, $5 to $1,000, $10 to $5,000, $50 to $25,000, then
    /// $100 (bid_increment(), migration 151).
    public static func bidIncrement(_ n: Double) -> Double { n < 200 ? 1 : n < 1000 ? 5 : n < 5000 ? 10 : n < 25000 ? 50 : 100 }

    /// The least the next bid can be: the opening price (at least $1) before anyone bids, then a step above the bid.
    public static func nextBid(currentBid: Double, bidCount: Int, startPrice: Double) -> Double {
        bidCount == 0 ? max(startPrice.isFinite ? startPrice : 0, currentBid.isFinite ? currentBid : 0, 1) : currentBid + bidIncrement(currentBid)
    }

    // ---- the bid box (a bid or an auto-bid: Bidding.swift)

    public static func bidUntilClose(hasReserve: Bool) -> String {
        "You can withdraw your bid until the auction closes. At the close, the highest bid buys it\(hasReserve ? " if it meets the reserve (if not, it goes to the seller to accept or decline)" : "")."
    }

    /// How the buyer pays, after "No buyer fees." (the bid words' `noFees`).
    public static func payWays(_ ways: [String], gstInc: Bool, noFees: String) -> String {
        "\(noFees) \(gstInc ? "The price includes GST. " : "")Pay the seller directly: \(waysWords(ways))."
    }

    /// The ways a listing takes payment in a sentence: in lower case, but PayID, a name.
    static func waysWords(_ ways: [String]) -> String { ways.map { $0 == "PayID" ? $0 : $0.lowercased() }.joined(separator: ", ") }

    // ---- Buy Now

    public static func buyNowTitle(_ price: Double) -> String { "Buy Now for \(money(price))?" }
    public static func buyNowLead(_ title: String) -> String { "\(title). The auction ends straight away and it's yours." }
    public static func buyNowNote(_ ways: [String]) -> String {
        "No buyer fees. Shipping is extra if you choose it. Pay the seller directly: \(waysWords(ways)). Their details are on your purchase page."
    }

    // ---- after the close

    /// What it sold for, or (sold by an offer, migration 150) that what it sold for is between the seller and the buyer.
    public static func soldLine(mine: Bool, price: Double?) -> String {
        if mine { return "You bought it." }
        guard let price, price > 0 else { return "Sold. The seller accepted an offer. What it sold for is between them and the buyer." }
        return "Sold for \(money(price))."
    }

    public static func referredLine(leading: Bool, bid: Double, decisionBy: String?) -> String {
        leading
            ? "Bidding ended below the reserve. Your bid of \(money(bid)) has gone to the seller, who has until \(dateLong(decisionBy)) to accept or decline. Your bid stays binding until then."
            : "Bidding ended below the reserve and the highest bid is with the seller. If they decline, offers will open here."
    }

    // ---- offers (once a listing closes below its reserve and the seller declines the highest bid)

    public static func offerLine(_ decisionBy: String?) -> String {
        "The auction closed below the seller's reserve. Offer an amount before \(dateLong(decisionBy)). Offers are binding if accepted, and you can raise yours while the offer period is open."
    }
    public static func offerLast(_ amount: Double, status: String) -> String {
        "Your last offer: \(money(amount)) (\(status == "pending" ? "with the seller" : status))"
    }
    public static func offerAsk(_ amount: Double) -> String {
        "Offer \(money(amount))? No buyer fees. If the seller accepts, it's binding and you pay the seller directly, as for a win."
    }

    // ---- a purchase (the buyer pays the seller directly: it's a record, not our tax invoice)

    public static func purchaseRecord(_ ref: String) -> String { "Purchase \(ref)" }
    public static func purchaseBought(_ who: String, price: Double) -> String {
        "You bought it from \(who) for \(money(price)). No buyer fees: that's the whole price, paid to the seller."
    }
    public static func purchaseGst(_ inc: Bool) -> String {
        inc ? "The seller is GST-registered: the price includes GST, and they give you their tax invoice." : "A private sale: no GST on the price."
    }
    /// The total to pay (migration 90: with any shipping, so dollars and cents when there are cents).
    public static func purchasePay(_ who: String, price: Double, by: String?) -> String {
        "Pay \(who) \(moneyAuto(price))\(by.map { " by \(dateLong($0))" } ?? "")."
    }
    public static func purchasePickup(_ address: String, notes: String?) -> String {
        "Pick it up from \(address)\(notes.flatMap { $0.isEmpty ? nil : " (\($0))" } ?? ""). Agree a time with the seller, bring your licence, and check it's what you bought before you take it away."
    }
    public static func purchaseCancelled(buyerDefault: Bool) -> String {
        "This sale has been cancelled\(buyerDefault ? " because it wasn't paid for" : ""). If you think that's wrong, contact us."
    }

    /// A purchase's state on the buyer's list, as the website's purchaseTag(): its colour (as the website names it) and words.
    public static func purchaseTag(status: String, buyerSaysPaidAt: String?) -> (tone: String, text: String) {
        switch status {
        case "paid": ("var(--mint)", "Paid")
        case "cancelled": ("var(--panel2)", "Cancelled")
        case "payment_failed": ("var(--berry)", "Not paid")
        default: buyerSaysPaidAt != nil ? ("var(--sky)", "You've paid") : ("var(--sun)", "Pay the seller")
        }
    }

    // ---- how it gets to the buyer, and how they pay (deliveryLines(), paymentLines())

    /// A shipping option's cost as the seller's form reads it (num() in listItem.ts): only digits and points count.
    static func shippingCost(_ raw: JSON) -> Double? {
        let text: String = raw.isNull ? "" : raw.jsString
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return nil }
        let digits = String(text.filter { ("0"..."9").contains($0) || $0 == "." })
        let n = JSON.string(digits).jsNumber
        return n.isFinite ? n : nil
    }

    /// The shipping the seller offers, cleaned the website's way: up to ten (migration 90), each named and between free
    /// and $20,000.
    public static func cleanShipping(_ list: [ShipOption]) -> [(label: String, cost: Double, to: String?)] {
        list.prefix(10).compactMap { o in
            let trimmed = o.label.trimmingCharacters(in: .whitespacesAndNewlines)
            let label = String(trimmed.utf16.prefix(40)) ?? trimmed
            let cost = jsRound((shippingCost(o.raw) ?? -1) * 100) / 100
            return label.utf16.count >= 2 && cost >= 0 && cost <= 20_000 ? (label: label, cost: cost, to: o.to) : nil
        }
    }

    /// How it gets to the buyer, as the listing says it: the pick-up, then free shipping, each shipping cost (each item's or
    /// the order's, on a Buy Now only listing of several), its combined shipping (migration 92), or shipping arranged after
    /// the sale (migration 90).
    public static func deliveryLines(pickup: String?, shipping: [ShipOption], shipArrange: Bool, shipFree: Bool = false, shipPer: String? = nil,
                                     method: String? = nil, quantity: Double? = nil, suburb: String?, state: String?, shipCombine: Double? = nil,
                                     shipHandling: Double? = nil, shipCutoff: String? = nil, shipTimes: [String] = [], zone: String = "Brisbane") -> [String] {
        let place = [suburb, state].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        var out: [String] = []
        // each shipped way's delivery time, and how quickly it's sent (a shipping template's: migration 93)
        func timed(_ i: Int) -> String {
            guard shipHandling != nil, i < shipTimes.count, let t = shipTimeLabel(shipTimes[i]) else { return "" }
            return " (\(t))"
        }
        if pickup != "none" {
            out.append(pickup == "must" ? "The buyer must pick it up\(place.isEmpty ? "" : " from \(place)")" : "Pick-up from \(place.isEmpty ? "the seller" : place)")
        }
        if pickup != "must" {
            if shipFree {
                out.append("Free shipping Australia-wide" + timed(0))
            } else {
                let several = method == "buynow" && (quantity ?? 0) > 1
                let per = several ? (shipPer == "order" ? "an order" : "each") : ""
                let costs = cleanShipping(shipping)
                // a cost for one state says so (a template's destination, migration 94: "Brisbane metro (Queensland only): $8")
                for (i, o) in costs.enumerated() {
                    let only = destOnly(o.to).map { " (\($0))" } ?? ""
                    out.append("\(o.label)\(only): \(o.cost == 0 ? "Free" : moneyAuto(o.cost))\(!per.isEmpty && o.cost > 0 ? " \(per)" : "")\(timed(i))")
                }
                if !costs.isEmpty, let combine = shipCombine, combine.isFinite { out.append(combineLine(combine, per: several ? (shipPer == "order" ? "order" : "item") : nil)) }
                if shipArrange { out.append("Shipping arranged after the sale: the seller sends you the cost") }
            }
            if shipFree || !cleanShipping(shipping).isEmpty, let sent = dispatchLine(handling: shipHandling, cutoff: shipCutoff, zone: zone) { out.append(sent) }
        }
        if out.isEmpty { out.append("Arrange with the seller") }
        return out
    }

    /// How the buyer pays the seller, as the listing says it: each way's words (the shared `pay` list), a note for "other".
    public static func paymentLines(_ methods: [String], note: String?, labels: [String: String]) -> [String] {
        (methods.isEmpty ? ["bank"] : methods).map { k in
            if k == "other", let note, !note.isEmpty { return note }
            return labels[k].flatMap { $0.isEmpty ? nil : $0 } ?? k
        }
    }

    // ---- feedback

    /// What's wrong with feedback a member writes (nothing when it's fine): a few words, no contact details.
    public static func commentProblem(_ raw: String, max: Int = 280) -> String? {
        let v = raw.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        let n = v.utf16.count
        if n < 3 { return "Say a few words about the trade." }
        if n > max { return "Up to \(max) characters." }
        let contact = v.range(of: #"(@|https?://|www\.|\.com\b|\.au\b)"#, options: [.regularExpression, .caseInsensitive]) != nil
        let squashed = v.replacingOccurrences(of: #"[\s().+-]"#, with: "", options: .regularExpression)
        if contact || squashed.range(of: #"\d{8,}"#, options: .regularExpression) != nil { return "No phone numbers, emails or websites." }
        return nil
    }

    // ---- a store's own colour

    /// A store's colour ("#FF7A2F", or without the #) as red, green and blue from 0 to 1; nil when it isn't one.
    public static func rgb(_ hex: String?) -> (Double, Double, Double)? {
        var h = (hex ?? "")
        if h.hasPrefix("#") { h.removeFirst() }
        guard h.count == 6, h.allSatisfy(\.isHexDigit), let n = UInt32(h, radix: 16) else { return nil }
        return (Double((n >> 16) & 0xFF) / 255, Double((n >> 8) & 0xFF) / 255, Double(n & 0xFF) / 255)
    }

    /// White or dark words on a store's colour, as the website's textOn() (WCAG relative luminance): "#FFFFFF" or "#1D1D1F".
    public static func textOn(_ hex: String?) -> String {
        guard let (r, g, b) = rgb(hex) else { return "#FFFFFF" }
        func lin(_ c: Double) -> Double { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        let lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
        return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? "#FFFFFF" : "#1D1D1F"
    }

    // ---- when something happened, on the reader's own clock

    private static let threeLetterMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// "3:04 pm" today ("3:04:17 pm" with `seconds`), "Yesterday, 3:04 pm", "22 Dec, 3:04 pm" this year, "22 Dec 2025, 3:04 pm"
    /// before: whenOn() in src/lib/when.ts, for a chat's messages and a listing's bids.
    static func whenOn(_ iso: String?, zone: TimeZone, now: Date, seconds: Bool = false) -> String {
        instant(iso).map { whenOn($0, zone: zone, now: now, seconds: seconds) } ?? ""
    }

    static func whenOn(_ t: Date, zone: TimeZone, now: Date, seconds: Bool = false) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let a = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: t)
        let n = cal.dateComponents([.year, .month, .day], from: now)
        guard let ay = a.year, let am = a.month, let ad = a.day, let ah = a.hour, let amin = a.minute, let asec = a.second,
              let ny = n.year, let nm = n.month, let nd = n.day else { return "" }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let dayOf = { (y: Int, m: Int, d: Int) -> Int in
            Int((utc.date(from: DateComponents(year: y, month: m, day: d))?.timeIntervalSince1970 ?? 0) / 86_400)
        }
        let two = { (n: Int) -> String in n < 10 ? "0\(n)" : "\(n)" }
        let back = dayOf(ny, nm, nd) - dayOf(ay, am, ad)
        let time = "\(ah % 12 == 0 ? 12 : ah % 12):\(two(amin))\(seconds && back == 0 ? ":\(two(asec))" : "") \(ah < 12 ? "am" : "pm")"
        if back == 0 { return time }
        if back == 1 { return "Yesterday, \(time)" }
        let month = threeLetterMonths[am - 1]
        return ay == ny ? "\(ad) \(month), \(time)" : "\(ad) \(month) \(ay), \(time)"
    }

    /// What VoiceOver says as bids come in, for who can't see the price move: what it is now, how many bids, and where theirs
    /// stands (bidSaid(); `label`: shared.json's bid words' "current", `tag`: Bidding.tag()).
    public static func bidSaid(_ label: String, bid: Double, bids: Int, tag: String?) -> String {
        "\(label) \(money(bid)), \(bids) \(bids == 1 ? "bid" : "bids").\(tag.flatMap { $0.isEmpty ? nil : " \($0.replacingOccurrences(of: " · ", with: ", "))." } ?? "")"
    }

    /// When a bid was made: to the second today (a close finish is seconds apart), else its day too (bidWhen()).
    public static func bidWhen(_ iso: String?, zone: TimeZone = .current, now: Date = Date()) -> String {
        whenOn(iso, zone: zone, now: now, seconds: true)
    }
}

/// A listing's bid box as the website's works it out (BidPanel in web/src/app/shared/bid-panel.ts): the price shown,
/// the next bid, Buy Now while it's there and bidding hasn't passed it, whether it's closed by our clock (ServerClock), and who leads.
public struct BidBox: Sendable, Equatable {
    public var live: LiveState
    public var startPrice: Double

    public init(live: LiveState, startPrice: Double) {
        self.live = live
        self.startPrice = startPrice
    }

    /// Bidding still has a reserve to meet (reserveOpen()): how an auto-bid goes in is said first (migration 152).
    public var reserveOpen: Bool { live.hasReserve && !live.reserveMet }

    /// The least the next bid can be.
    public var minNext: Double { Words.nextBid(currentBid: live.currentBid, bidCount: live.bidCount, startPrice: startPrice) }

    /// The price shown: what it sold for, the bid, or the opening price before anyone bids.
    public var shownPrice: Double {
        live.status == "sold" ? live.soldPrice ?? 0 : max(live.currentBid, live.bidCount > 0 ? 0 : startPrice)
    }

    /// Buy Now while the bid is under it.
    public var buyNow: Double? {
        guard let bn = live.buyNowPrice, bn > 0, live.currentBid < bn else { return nil }
        return bn
    }

    /// The auction as it is now, with the member's side of it, for a bid (Bidding).
    public func side(leading: Bool, max: Double?, auto: Bool) -> BidSide {
        BidSide(bid: live.currentBid, bids: live.bidCount, start: startPrice, reserve: reserveOpen, buyNow: buyNow, leading: leading, max: max, auto: auto)
    }

    /// When it closes, by our clock.
    public var endsAt: Date? { Words.instant(live.endsAt) }

    /// Closed: not live any more, or past its close by our clock (`now`: ServerClock's).
    public func ended(now: Date) -> Bool {
        if live.status != "live" { return true }
        guard let end = endsAt else { return false }
        return end <= now
    }

    /// Whether the member's in front, by the name their own bids go by on it.
    public func leading(mask: String?) -> Bool { LiveRules.leading(leader: live.leader, mask: mask) }

    /// Bought by this member (they won it, or they have its purchase).
    public func mine(mask: String?, invoiceId: String?) -> Bool { LiveRules.won(winner: live.winner, mask: mask, invoiceId: invoiceId) }

    /// A copy from before the one shown (the edge keeps one for a second or two), by the listing's change number
    /// (olderCopy(), migration 152): never shown over it, so neither the price nor who leads goes backwards.
    public func older(_ next: LiveState) -> Bool { next.rev < live.rev }

    /// News of it (or a bid's answer), never an older copy. True when it changed.
    @discardableResult
    public mutating func apply(_ next: LiveState) -> Bool {
        if older(next) { return false }
        var merged = next
        merged.bids = nil
        if merged == live { return false }
        live = merged
        return true
    }
}

/// What a business's offer says on its listing (`Words.watchOfferLines`): a discount's price and how much off, or what's
/// included; when it ends; and the email "Ask about this offer" starts.
public struct WatchOfferLines: Sendable, Hashable {
    public var title: String
    public var price: String?
    public var off: String?
    public var extra: String?
    /// What goes over `extra`: "With it, at the asking price".
    public var extraLabel: String
    public var ends: String
    public var ask: String
}
