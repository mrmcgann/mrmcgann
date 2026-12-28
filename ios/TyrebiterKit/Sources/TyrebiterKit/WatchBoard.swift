import Foundation

/// The watchlist as the website's watchlist page lays it out (web/src/app/pages/member/watchlist.ts): what's shown (what
/// they watch, and everything they've bid on), each listing's state for this member, the tabs and their counts, the
/// order, the line under the heading, and the listings they've been outbid on.
public struct WatchBoard: Sendable {
    public let items: [WatchItem]
    public let userId: String?
    public let now: Date

    public init(items: [WatchItem], userId: String?, now: Date) {
        self.items = items
        self.userId = userId
        self.now = now
    }

    /// What they watch, everything they've bid on, and what they've an offer on that's still going (migration 150).
    public var visible: [WatchItem] { items.filter { $0.watched || $0.myMax != nil || $0.priceOffer != nil } }

    /// When it closes (nothing: never, for sorting).
    public static func ends(_ i: WatchItem) -> Double { Words.instant(i.lot.endsAt)?.timeIntervalSince1970 ?? 0 }

    public func isLive(_ i: WatchItem) -> Bool {
        i.lot.status == "live" && (i.lot.endsAt == nil || (Words.instant(i.lot.endsAt).map { $0 > now } ?? false))
    }

    /// Closing within a day.
    public func soon(_ i: WatchItem) -> Bool { isLive(i) && Self.ends(i) - now.timeIntervalSince1970 < 86_400 }

    public func state(_ i: WatchItem) -> (k: String, t: String, tone: String) {
        Words.watchState(status: i.lot.status, endsAt: i.lot.endsAt, myMax: i.myMax, leaderId: i.leaderId, winnerId: i.winnerId, userId: userId, now: now,
                         method: i.lot.method, soldPrice: i.lot.soldPrice)
    }

    public func result(_ i: WatchItem) -> String {
        Words.watchResult(status: i.lot.status, k: state(i).k, soldPrice: i.lot.soldPrice, currentBid: i.lot.currentBid, method: i.lot.method)
    }

    /// Each tab's count: all, ending today, winning, outbid, won and didn't win.
    public var counts: [String: Int] {
        let v = visible
        var c = ["all": v.count, "soon": v.filter(soon).count]
        for k in ["winning", "outbid", "won", "lost"] { c[k] = v.filter { state($0).k == k }.count }
        return c
    }

    /// The line under the heading: "5 listings, 3 still live, 2 ending today, you're winning 1, outbid on 1."
    public var summary: String {
        let c = counts
        return Words.watchSummary(total: visible.count, live: visible.filter(isLive).count, soon: c["soon"] ?? 0, winning: c["winning"] ?? 0,
                                  outbid: c["outbid"] ?? 0)
    }

    public func shown(_ tab: String) -> [WatchItem] {
        visible.filter { tab == "all" || (tab == "soon" ? soon($0) : state($0).k == tab) }
    }

    private func price(_ i: WatchItem) -> Double {
        // a Buy Now only listing's is its price, sold or not (migration 89)
        if i.lot.isBuyOnly { return i.lot.price }
        return i.lot.status == "sold" ? (i.lot.soldPrice ?? 0) : i.lot.isAsking ? i.lot.price : (i.lot.currentBid ?? 0)
    }

    private func unpriced(_ i: WatchItem) -> Bool { i.lot.isAsking && i.lot.status != "sold" && i.lot.priceType == "poa" }

    /// Whether a comes before b in this order: ending soonest, recently added, lowest or highest price.
    private func before(_ a: WatchItem, _ b: WatchItem, _ sort: String) -> Bool {
        switch sort {
        case "added": return (a.addedAt ?? "") > (b.addedAt ?? "")
        // one with its price on application (migration 164) has none to sort by: last, whichever way
        case "low", "high":
            if unpriced(a) != unpriced(b) { return unpriced(b) }
            return sort == "low" ? price(a) < price(b) : price(a) > price(b)
        default: return Self.ends(a) < Self.ends(b)
        }
    }

    /// What's still open, in the order chosen.
    public func live(_ tab: String, sort: String) -> [WatchItem] { shown(tab).filter(isLive).sorted { before($0, $1, sort) } }

    /// What's closed: the latest first when they're in closing order.
    public func finished(_ tab: String, sort: String) -> [WatchItem] {
        shown(tab).filter { !isLive($0) }.sorted { sort == "ending" ? Self.ends($0) > Self.ends($1) : before($0, $1, sort) }
    }

    /// The listings they've been outbid on, closing first (on the All tab).
    public var outbid: [WatchItem] { visible.filter { state($0).k == "outbid" }.sorted { Self.ends($0) < Self.ends($1) } }
}
