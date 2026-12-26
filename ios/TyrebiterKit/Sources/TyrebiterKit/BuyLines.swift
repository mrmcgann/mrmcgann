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
        let off = discount ? o.asking - (o.price ?? 0) : 0
        return WatchOfferLines(
            title: fill(words["title"], ["store": o.store]),
            price: discount ? money(o.price) : nil,
            off: discount && off > 0 ? fill(words["off"], ["amount": money(off)]) : nil,
            extra: discount ? nil : o.extra,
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

    /// An asking-price listing on sale until a time still to come, below the price it was (saleOn() and saleLines()).
    public static func saleLines(method: String?, price: Double?, was: Double?, endsAt: String?, now: Date) -> Sale? {
        guard method == "classified", let price, price > 0, let was, was > price, let end = instant(endsAt), end > now else { return nil }
        let off = Int(((was - price) * 100 / was).rounded(.down))
        return Sale(was: "Was \(money(was))", off: off >= 5 ? "\(off)% off" : nil, ends: "Sale ends \(dateLong(endsAt))")
    }

    // ---- the next bid (the database's rule: place_bid() refuses less)

    /// The step between bids, Trade Me's in whole dollars: $1 up to $200, $5 to $1,000, $10 to $5,000, $50 to $25,000, then
    /// $100 (bid_increment(), migration 151).
    public static func bidIncrement(_ n: Double) -> Double { n < 200 ? 1 : n < 1000 ? 5 : n < 5000 ? 10 : n < 25000 ? 50 : 100 }

    /// The least the next bid can be: the opening price (at least $1) before anyone bids, then a step above the bid.
    public static func nextBid(currentBid: Double, bidCount: Int, startPrice: Double) -> Double {
        bidCount == 0 ? max(startPrice.isFinite ? startPrice : 0, currentBid.isFinite ? currentBid : 0, 1) : currentBid + bidIncrement(currentBid)
    }

    // ---- the bid box

    /// What a maximum does while the reserve isn't met (RESERVE_BID; bid_lands() in the database, migration 152).
    static let reserveBid = "The reserve isn't met yet, so a max up to the reserve goes in as your bid in full. If yours is higher, your bid goes to the reserve and we bid for you from there."

    /// `reserve`: bidding still has a reserve to meet (reserveOpen()).
    public static func bidHelp(_ min: Double, reserve: Bool = false) -> String {
        "Minimum \(money(min)). \(reserve ? reserveBid : "We bid for you, one increment at a time, up to your max.") A bid in the last 2 minutes adds 2 minutes."
    }

    public static func bidUntilClose(hasReserve: Bool) -> String {
        "You can withdraw your bid until the auction closes. At the close, the highest bid buys it\(hasReserve ? " if it meets the reserve (if not, it goes to the seller to accept or decline)" : "")."
    }

    /// After a leading bid: we bid for them up to their maximum, or it's all in.
    private static func theirMax(_ bid: Double, _ max: Double, _ reserveMet: Bool) -> String {
        bid >= max ? ", your full maximum.\(reserveMet ? "" : " The reserve isn't met yet.")" : ". We'll bid for you up to \(money(max))."
    }

    /// `extended` is the bid words' own sentence for a close that moved ("The auction has been extended by 2 minutes.").
    public static func bidLeading(_ bid: Double, max: Double, extended: String? = nil, reserveMet: Bool = true) -> String {
        "You're the highest bidder at \(money(bid))\(theirMax(bid, max, reserveMet))\(extended.map { " \($0)" } ?? "")"
    }

    /// Outbid: by a higher maximum, or by the same one set first.
    public static func bidOutbid(_ bid: Double, max: Double) -> String {
        bid == max
            ? "Another bidder set the same maximum before you, so they're in front at \(money(bid)). Try a higher maximum."
            : "Another bidder's maximum is higher. The current bid is now \(money(bid)). Try a higher maximum."
    }
    public static func bidMinimum(_ min: Double) -> String { "Enter \(money(min)) or more." }

    /// How the buyer pays, after "No buyer fees." (the bid words' `noFees`).
    public static func payWays(_ ways: [String], gstInc: Bool, noFees: String) -> String {
        "\(noFees) \(gstInc ? "The price includes GST. " : "")Pay the seller directly: \(waysWords(ways))."
    }

    /// The ways a listing takes payment in a sentence: in lower case, but PayID, a name.
    static func waysWords(_ ways: [String]) -> String { ways.map { $0 == "PayID" ? $0 : $0.lowercased() }.joined(separator: ", ") }

    // ---- confirming a bid (nothing is placed until it's confirmed)

    public static func confirmTitle(_ max: Double) -> String { "Confirm your maximum: \(money(max))" }
    public static func confirmLead(_ title: String, max: Double, reserve: Bool = false) -> String {
        reserve
            ? "\(title). The reserve isn't met yet. If \(money(max)) is at or below it, your bid goes in at the full \(money(max)). If it's more, your bid goes to the reserve, and we bid for you from there, only as far as needed to keep you in front."
            : "\(title). We'll bid for you, one increment at a time, only as far as needed to keep you in front, up to \(money(max))."
    }
    public static func placeBid(_ max: Double) -> String { "Place bid of up to \(money(max))" }

    /// A maximum this far above the next bid needs a second tick (a finger that slipped).
    public static func isBigJump(_ typed: Double, minNext: Double) -> Bool {
        typed >= 50_000 || (typed > minNext * 2 && typed - minNext >= 2_000)
    }

    public static func bigJumpLine(_ typed: Double, minNext: Double) -> String {
        let times = typed >= minNext * 2 ? "\(Int64((typed / Swift.max(1, minNext)).rounded(.down)))×" : "well above"
        return "That's \(times) the next bid of \(money(minNext)). Tick to confirm \(money(typed)) is right."
    }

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

    // ---- bidding from the watchlist

    public static func quickBidHint(floor: Double, amount: Double, reserve: Bool = false) -> String {
        "Minimum \(money(floor)). \(reserve ? reserveBid : "We bid for you, one increment at a time, only as far as needed.") If you win at \(money(amount)) you pay the seller \(money(amount)): no buyer fees."
    }

    public static func quickBidResult(_ title: String, leading: Bool, bid: Double, max: Double, extended: String? = nil, reserveMet: Bool = true) -> String {
        if leading { return "You're winning \(title) at \(money(bid))\(theirMax(bid, max, reserveMet))\(extended.map { " \($0)" } ?? "")" }
        return "\(bid == max ? "Another bidder set the same maximum before you, so they're in front." : "Another bidder's maximum is higher.") The bid on \(title) is now \(money(bid))."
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

    // ---- a bid's time in the history ("6:16:17 pm"), on the phone's own clock

    public static func clockTime(_ iso: String?, zone: TimeZone = .current) -> String {
        guard let at = instant(iso) else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let c = cal.dateComponents([.hour, .minute, .second], from: at)
        let h = c.hour ?? 0
        func two(_ n: Int?) -> String { String(format: "%02d", n ?? 0) }
        return "\(h % 12 == 0 ? 12 : h % 12):\(two(c.minute)):\(two(c.second)) \(h < 12 ? "am" : "pm")"
    }
}

/// A listing's bid box as the website's works it out (BidPanel in web/src/app/shared/bid-panel.ts): the price shown,
/// the next bid, Buy Now while it's there and bidding hasn't passed it, whether it's closed on the server's clock, and who leads.
public struct BidBox: Sendable, Equatable {
    public var live: LiveState
    public var startPrice: Double
    /// The server's clock less this phone's, from the last copy (so the countdown agrees with the close).
    public var skew: TimeInterval = 0

    public init(live: LiveState, startPrice: Double) {
        self.live = live
        self.startPrice = startPrice
    }

    /// Bidding still has a reserve to meet (reserveOpen()): how a maximum goes in is said first (migration 152).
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

    /// When it closes, on this phone's clock.
    public var endsAt: Date? { Words.instant(live.endsAt).map { $0.addingTimeInterval(-skew) } }

    /// Closed: not live any more, or past its close on the server's clock.
    public func ended(now: Date) -> Bool {
        if live.status != "live" { return true }
        guard let end = endsAt else { return false }
        return end <= now
    }

    public func leading(userId: String?) -> Bool { userId.map { live.leaderId == $0 } ?? false }

    /// Bought by this member (they won it, or they have its purchase).
    public func mine(userId: String?, invoiceId: String?) -> Bool { (userId.map { live.winnerId == $0 } ?? false) || invoiceId != nil }

    /// A copy from before the one shown (the edge keeps one for a second or two), by the listing's change number
    /// (olderCopy(), migration 152): never shown over it, so neither the price nor who leads goes backwards.
    public func older(_ next: LiveState) -> Bool { next.rev < live.rev }

    /// A newer copy from the edge (or a bid's answer), never an older one. True when it changed.
    @discardableResult
    public mutating func apply(_ next: LiveState, now: Date = Date()) -> Bool {
        if let t = Words.instant(next.serverTime) { skew = t.timeIntervalSince(now) }
        if older(next) { return false }
        var merged = next
        merged.serverTime = nil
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
    public var ends: String
    public var ask: String
}
