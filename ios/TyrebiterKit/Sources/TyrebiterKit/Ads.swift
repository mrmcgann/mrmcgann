import Foundation

/// Ads in the apps (migration 121; register section 69): the website's ad spots where they fit on a phone, as the reference site
/// runs ads in its own apps (a 300x250 in search, listings, the watchlist and the home screen, and its native ads in
/// search results). Each ad carries its options ("About this ad": why it's there, and reporting it), as Apple's App
/// Review Guideline 2.5.18 asks. The words are shared.json's words.ads (src/lib/adOptions.ts and ads.ts); the rules are
/// the website's (adFor(), feedAdSlots(), adWhy(), boxFor(), searchContext(), listingContext(), adSeenBody()), held to
/// its answers by app.json. A business's Dealer Ads (migration 149) are shown only to its audience: a search near one of
/// its postcodes, or a member whose own audience (GET /api/ads/mine) has it, who are told why it's theirs.
public struct AdWords: Decodable, Sendable, Hashable {
    /// The small words above each ad: "Advertisement", or "From Tyrebiter" for ours.
    public var label: [String: String]
    /// "About this ad": its title, why it's there (`aimed` with its blank, {what}), and reporting it.
    public var options: [String: String]
    /// What someone reporting an ad can say is wrong with it, in order.
    public var reasons: [Reason]
    /// The longest note a report can carry.
    public var noteMax: Int
    /// Every size, by its name ("300x250").
    public var sizes: [String: Size]
    /// Each spot's sizes, each with the narrowest space it's used in (the biggest that fits is shown).
    public var boxes: [String: [Box]]
    /// What goes with a spot's picture: a native ad's logo.
    public var also: [String: [String]]
    /// A native ad's picture and logo sizes.
    public var native: NativeSizes
    /// The spots' settings when the site's say nothing.
    public var defaults: Defaults
    /// The categories' and states' names, for "Why you're seeing it".
    public var names: Names
    /// The switch on Recently viewed (migration 149, ADS_SWITCH): its title, hint and what it says when it's off.
    public var `switch`: [String: String]

    public struct Reason: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
    }

    public struct Size: Decodable, Sendable, Hashable {
        public var w: Int
        public var h: Int

        public init(w: Int, h: Int) {
            self.w = w
            self.h = h
        }
    }

    public struct Box: Decodable, Sendable, Hashable {
        public var size: String
        public var from: Int
    }

    public struct NativeSizes: Decodable, Sendable, Hashable {
        public var picture: String
        public var logo: String
    }

    public struct Defaults: Decodable, Sendable, Hashable {
        public var spots: [String: Bool]
    }

    public struct Names: Decodable, Sendable, Hashable {
        public var cats: [String: String]
        public var states: [String: String]
    }

    /// One of the options' words ("" when there's none).
    public subscript(_ key: String) -> String { options[key] ?? "" }
}

/// What a campaign bought by the thousand views is aimed at: categories, states and a price range (each empty or none
/// for any); and Dealer Ads' audience (migration 149): `who` while it has one, with the postcodes it's for.
public struct AdAim: Decodable, Sendable, Hashable {
    public var cats: [String]
    public var states: [String]
    public var min: Double?
    public var max: Double?
    public var who: Bool
    public var pcs: [String]

    public init(cats: [String] = [], states: [String] = [], min: Double? = nil, max: Double? = nil, who: Bool = false, pcs: [String] = []) {
        self.cats = cats
        self.states = states
        self.min = min
        self.max = max
        self.who = who
        self.pcs = pcs
    }

    enum CodingKeys: String, CodingKey { case cats, states, min, max, who, pcs }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // only the strings in a list, and a number only when it's one (as the website's aimedAt() reads them)
        func strings(_ k: CodingKeys) -> [String] { ((try? c.decodeIfPresent([JSON].self, forKey: k)) ?? nil)?.compactMap(\.string) ?? [] }
        func number(_ k: CodingKeys) -> Double? { ((try? c.decodeIfPresent(JSON.self, forKey: k)) ?? nil)?.number.flatMap { $0.isFinite ? $0 : nil } }
        cats = strings(.cats)
        states = strings(.states)
        min = number(.min)
        max = number(.max)
        who = (try? c.decodeIfPresent(Bool.self, forKey: .who)) ?? false
        pcs = strings(.pcs)
    }
}

/// A native ad's own words: the reference site's headline, line, button and the advertiser's name.
public struct NativeCopy: Decodable, Sendable, Hashable {
    public var headline: String
    public var body: String
    public var cta: String
    public var name: String
}

/// A banner as /api/ads gives it: never its link, its advertiser or its price.
public struct AdBanner: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    /// "paid" or "ours".
    public var kind: String
    /// What it says, for people who use screen readers.
    public var alt: String
    public var spots: [String]
    /// Its pictures by size, as paths.
    public var images: [String: String]
    /// Its pictures by size, as addresses (the API's).
    public var urls: [String: String]
    /// Whether a tap leaves Tyrebiter (the advertiser's own page).
    public var external: Bool
    public var startsAt: String
    public var endsAt: String?
    /// How its campaign was bought: "day", "week" or "views" (none for ours, or a banner from before campaigns).
    public var buy: String?
    /// Bought by the thousand views: how far behind it is today (picked by it), and what it's aimed at.
    public var weight: Double?
    public var aim: AdAim?
    /// A native ad's words.
    public var native: NativeCopy?
    /// A campaign banner's campaign (migration 149): how a member's own audience names it.
    public var campaign: Int64?

    enum CodingKeys: String, CodingKey {
        case id, kind, alt, spots, images, urls, external, buy, weight, aim, native, campaign
        case startsAt = "starts_at", endsAt = "ends_at"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        kind = (try? c.decode(String.self, forKey: .kind)) ?? "ours"
        alt = (try? c.decode(String.self, forKey: .alt)) ?? ""
        spots = (try? c.decode([String].self, forKey: .spots)) ?? []
        images = (try? c.decode([String: String].self, forKey: .images)) ?? [:]
        urls = (try? c.decode([String: String].self, forKey: .urls)) ?? [:]
        external = (try? c.decode(Bool.self, forKey: .external)) ?? false
        startsAt = (try? c.decode(String.self, forKey: .startsAt)) ?? ""
        endsAt = try? c.decodeIfPresent(String.self, forKey: .endsAt)
        buy = try? c.decodeIfPresent(String.self, forKey: .buy)
        weight = try? c.decodeIfPresent(Double.self, forKey: .weight)
        aim = try? c.decodeIfPresent(AdAim.self, forKey: .aim)
        native = try? c.decodeIfPresent(NativeCopy.self, forKey: .native)
        campaign = try? c.decodeIfPresent(Int64.self, forKey: .campaign)
    }
}

/// A member's own audience (GET /api/ads/mine = ad_audience_mine(), migration 149): the Dealer Ads they're in the audience of, by why
/// (where they live, or what they looked at). Asked for only while they're logged in, kept only in memory, and empty while
/// "Show me ads based on what I look at" is off.
public struct AdAudience: Decodable, Sendable, Hashable {
    public var on: Bool
    public var place: [Int64]
    public var looked: [Int64]

    public init(on: Bool = false, place: [Int64] = [], looked: [Int64] = []) {
        self.on = on
        self.place = place
        self.looked = looked
    }

    enum CodingKeys: String, CodingKey { case on, place, looked }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // only whole, positive numbers (audienceOf())
        func ids(_ k: CodingKeys) -> [Int64] {
            (((try? c.decodeIfPresent([JSON].self, forKey: k)) ?? nil) ?? []).compactMap { j in
                guard let n = j.number, n.isFinite, n > 0, n == n.rounded(), n <= 9_007_199_254_740_991 else { return nil }
                return Int64(n)
            }
        }
        on = (try? c.decodeIfPresent(Bool.self, forKey: .on)) == true
        place = ids(.place)
        looked = ids(.looked)
    }
}

/// GET /api/ads: the spots' settings as the site stores them, and the banners running now.
public struct AdsData: Decodable, Sendable, Hashable {
    /// Which spots are on, as stored (the defaults fill any gap: `on(_:words:)`).
    public var spots: [String: JSON]
    public var banners: [AdBanner]

    public init(spots: [String: JSON] = [:], banners: [AdBanner] = []) {
        self.spots = spots
        self.banners = banners
    }

    enum CodingKeys: String, CodingKey { case settings, banners }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if case let .object(o)? = ((try? c.decodeIfPresent(JSON.self, forKey: .settings)) ?? nil), case let .object(s)? = o["spots"] {
            spots = s
        } else {
            spots = [:]
        }
        // a banner the app can't read is left out, never the whole list
        banners = ((try? c.decodeIfPresent([Lenient].self, forKey: .banners)) ?? nil)?.compactMap(\.banner) ?? []
    }

    private struct Lenient: Decodable {
        var banner: AdBanner?
        init(from decoder: Decoder) throws { banner = try? AdBanner(from: decoder) }
    }

    /// Whether a spot is on: its setting when it's a yes or no, else the default (adSettings()).
    public func on(_ spot: String, words: AdWords) -> Bool {
        if case let .bool(b)? = spots[spot] { return b }
        return words.defaults.spots[spot] ?? false
    }
}

/// What a page is about, as an ad can be aimed at it (the website's AdContext), with the postcode a search is near (a
/// Dealer Ads's): never anything about the person (that's their own AdAudience).
public struct AdContext: Sendable, Hashable {
    public var cat: String?
    public var state: String?
    public var min: Double?
    public var max: Double?
    public var pc: String?

    public init(cat: String? = nil, state: String? = nil, min: Double? = nil, max: Double? = nil, pc: String? = nil) {
        self.cat = cat
        self.state = state
        self.min = min
        self.max = max
        self.pc = pc
    }

    /// A page about nothing in particular (the home screen, the watchlist).
    public static let none = AdContext()
}

/// An ad among a list of results: after how many listings, which spot, and which of its banners (n).
public struct FeedAdSlot: Sendable, Hashable {
    public var after: Int
    public var spot: String
    public var n: Int

    public init(after: Int, spot: String, n: Int) {
        self.after = after
        self.spot = spot
        self.n = n
    }
}

/// The website's rules for its ad spots (src/lib/ads.ts, adOptions.ts), as the apps use them.
public enum AdLines {
    /// running(): on its dates at this moment.
    public static func running(_ b: AdBanner, now: Date) -> Bool {
        guard let start = Words.instant(b.startsAt), start <= now else { return false }
        guard let end = b.endsAt else { return true }
        return Words.instant(end).map { $0 > now } ?? false
    }

    /// aimedAt(): every part it's aimed by is on the page (a page with no category never shows one aimed at categories),
    /// and a price range overlaps the page's.
    public static func aimedAt(_ aim: AdAim?, _ ctx: AdContext) -> Bool {
        guard let aim else { return true }
        let (lo, hi) = (ctx.min.flatMap { $0.isFinite ? $0 : nil }, ctx.max.flatMap { $0.isFinite ? $0 : nil })
        if !aim.cats.isEmpty && !(ctx.cat.map { !$0.isEmpty && aim.cats.contains($0) } ?? false) { return false }
        if !aim.states.isEmpty && !(ctx.state.map { !$0.isEmpty && aim.states.contains($0.uppercased()) } ?? false) { return false }
        if aim.min != nil || aim.max != nil {
            if lo == nil && hi == nil { return false }
            if let max = aim.max, let lo, lo > max { return false }
            if let min = aim.min, let hi, hi < min { return false }
        }
        return true
    }

    /// The sizes a banner needs for a spot: each box's, and what goes with them (a native ad's logo).
    static func sizes(_ spot: String, words: AdWords) -> [String] {
        (words.boxes[spot] ?? []).map(\.size) + (words.also[spot] ?? [])
    }

    /// adChosen(): why Dealer Ads with an audience are this person's: "near" (the page searches near one of its
    /// postcodes), "place" (they live in one) or "looked" (they looked at its business's listings or ones like them); none
    /// when it isn't theirs to see, or it has no audience.
    public static func chosen(_ b: AdBanner, ctx: AdContext, mine: AdAudience?) -> String? {
        guard let aim = b.aim, aim.who, let campaign = b.campaign else { return nil }
        if let pc = ctx.pc, !pc.isEmpty, aim.pcs.contains(pc) { return "near" }
        if mine?.place.contains(campaign) == true { return "place" }
        if mine?.looked.contains(campaign) == true { return "looked" }
        return nil
    }

    /// inAudience(): every ad is for this person but Dealer Ads with an audience, which is only for its own.
    public static func inAudience(_ b: AdBanner, ctx: AdContext, mine: AdAudience?) -> Bool {
        !(b.aim?.who ?? false) || chosen(b, ctx: ctx, mine: mine) != nil
    }

    /// candidates(): those bought by the day or week (the spot is theirs alone), else those bought by the thousand views
    /// aimed at this page (and, Dealer Ads with an audience, at this person) with views to show, else ours.
    public static func candidates(_ spot: String, data: AdsData, words: AdWords, now: Date?, ctx: AdContext, mine: AdAudience? = nil) -> [AdBanner] {
        guard data.on(spot, words: words) else { return [] }
        let need = sizes(spot, words: words)
        let here = data.banners.filter { b in
            b.spots.contains(spot) && need.allSatisfy { !(b.images[$0] ?? "").isEmpty } && (spot != "native" || b.native != nil)
                && (now.map { running(b, now: $0) } ?? true)
        }
        let owned = here.filter { $0.kind == "paid" && $0.buy != "views" }
        if !owned.isEmpty { return owned }
        let shared = here.filter { $0.kind == "paid" && $0.buy == "views" && ($0.weight ?? 0) > 0 && aimedAt($0.aim, ctx) && inAudience($0, ctx: ctx, mine: mine) }
        return shared.isEmpty ? here.filter { $0.kind == "ours" } : shared
    }

    /// weighted(): one of those shared by views, by weight: n chooses where along the weights it falls.
    public static func weighted(_ c: [AdBanner], n: Int) -> AdBanner {
        let total = c.reduce(0) { $0 + ($1.weight ?? 0) }
        let f = (Double(n) * 0.6180339887498949).truncatingRemainder(dividingBy: 1)
        var at = ((f + 1).truncatingRemainder(dividingBy: 1)) * total
        for b in c {
            at -= b.weight ?? 0
            if at < 0 { return b }
        }
        return c[c.count - 1]
    }

    /// adFor(): the banner a spot shows (the n-th of those it can show; by weight when they're shared by views), or none:
    /// the apps never show the "Ad space" card.
    public static func pick(_ spot: String, data: AdsData, words: AdWords, now: Date?, n: Int, ctx: AdContext, mine: AdAudience? = nil) -> AdBanner? {
        let c = candidates(spot, data: data, words: words, now: now, ctx: ctx, mine: mine)
        guard let first = c.first else { return nil }
        if first.buy == "views" { return weighted(c, n: n) }
        return c[((n % c.count) + c.count) % c.count]
    }

    /// boxFor(): the size a spot shows in a space this wide: the biggest that fits.
    public static func box(_ spot: String, width: Double, words: AdWords) -> String {
        let boxes = words.boxes[spot] ?? []
        var pick = boxes.first?.size ?? "300x250"
        for b in boxes where width >= Double(b.from) { pick = b.size }
        return pick
    }

    /// feedAdSlots(): where the ads go among a list of results: one column gets the search spot after the 4th and the
    /// 10th listing and a native ad after the 7th; a grid keeps them to whole rows (the 6th, 12th and 18th, rounded up to
    /// a full row). Only between listings, never after the last.
    public static func feedSlots(count: Int, cols: Int) -> [FeedAdSlot] {
        let c = Swift.max(1, cols)
        let want: [FeedAdSlot] = c == 1
            ? [FeedAdSlot(after: 4, spot: "search", n: 0), FeedAdSlot(after: 7, spot: "native", n: 0), FeedAdSlot(after: 10, spot: "search", n: 1)]
            : [FeedAdSlot(after: 6, spot: "search", n: 0), FeedAdSlot(after: 12, spot: "native", n: 0), FeedAdSlot(after: 18, spot: "search", n: 1)]
                .map { FeedAdSlot(after: ($0.after + c - 1) / c * c, spot: $0.spot, n: $0.n) }
        var out: [FeedAdSlot] = []
        for s in want {
            var after = s.after
            while out.contains(where: { $0.after == after }) { after += c }
            if count > after { out.append(FeedAdSlot(after: after, spot: s.spot, n: s.n)) }
        }
        return out
    }

    /// adAimWhat(): what a campaign is aimed at, as "Why you're seeing it" says it ("Boats & marine in Queensland, priced
    /// $20,000 to $50,000"); none when it isn't aimed at all.
    public static func aimWhat(_ aim: AdAim?, words: AdWords) -> String? {
        guard let aim else { return nil }
        let cats = aim.cats.map { words.names.cats[$0] ?? $0 }
        let states = aim.states.map { words.names.states[$0.uppercased()] ?? $0 }
        let (lo, hi) = (aim.min, aim.max)
        if cats.isEmpty && states.isEmpty && lo == nil && hi == nil { return nil }
        func list(_ xs: [String], _ last: String) -> String {
            xs.count <= 1 ? xs.joined() : xs.dropLast().joined(separator: ", ") + " \(last) " + xs[xs.count - 1]
        }
        var what = cats.isEmpty ? "anything" : list(cats, "and")
        if !states.isEmpty { what += " in \(list(states, "or"))" }
        if let lo, let hi { what += ", priced \(Words.money(lo)) to \(Words.money(hi))" }
        else if let lo { what += ", priced from \(Words.money(lo))" }
        else if let hi { what += ", priced up to \(Words.money(hi))" }
        return what
    }

    /// adWhy(): why an ad is there: one of ours; a spot a business booked by the day or the week (or before campaigns);
    /// views shared with other ads, or what its campaign was aimed at; and for Dealer Ads, why it's this person's
    /// (`chosen`: "near", "place" or "looked").
    public static func why(kind: String, buy: String?, aim: AdAim?, chosen: String? = nil, words: AdWords) -> String {
        if kind == "ours" { return words["ours"] }
        if buy == "views" {
            let base = aimWhat(aim, words: words).map { words["aimed"].replacingOccurrences(of: "{what}", with: $0) } ?? words["shared"]
            if let chosen, ["near", "place", "looked"].contains(chosen) { return "\(base) \(words[chosen])" }
            return base
        }
        return words["owned"]
    }

    public static func why(_ b: AdBanner, chosen: String? = nil, words: AdWords) -> String { why(kind: b.kind, buy: b.buy, aim: b.aim, chosen: chosen, words: words) }

    /// nearPostcode(): the postcode a search near a place is near ("Toowoomba, QLD 4350" or "4350" is 4350).
    public static func nearPostcode(_ near: String?) -> String? {
        let t = (near ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let digits = t.suffix(4)
        guard digits.count == 4, digits.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        let before = t.dropLast(4)
        if let last = before.last, last.isASCII, last.isNumber { return nil }
        return String(digits)
    }

    /// searchContext(): a search's page, by its filters: the category, the state, the price range searched and the
    /// postcode it's near.
    public static func searchContext(_ f: [String: String]) -> AdContext {
        func n(_ v: String?) -> Double? {
            guard let v, !v.isEmpty, let x = Double(v.trimmingCharacters(in: .whitespaces)), x.isFinite, x >= 0 else { return nil }
            return x
        }
        return AdContext(cat: f["cat"].flatMap { $0.isEmpty ? nil : $0 }, state: f["state"].flatMap { $0.isEmpty ? nil : $0 }, min: n(f["min"]), max: n(f["max"]),
                         pc: nearPostcode(f["near"]))
    }

    /// listingContext(): a listing's page: its category and state, and its price now (the bid, else the price it starts
    /// at) as both ends of the range.
    public static func listingContext(category: String?, state: String?, currentBid: Double?, startPrice: Double?) -> AdContext {
        let bid = currentBid ?? 0, start = startPrice ?? 0
        let price: Double? = bid > 0 ? bid : start > 0 ? start : nil
        return AdContext(cat: category.flatMap { $0.isEmpty ? nil : $0 }, state: state.flatMap { $0.isEmpty ? nil : $0 }, min: price, max: price)
    }

    /// adSeenBody(): a view (or a tap) to count: the banner and its spot, the size it was shown at and what the page is
    /// about; with the app it came from ("ios"), so the API knows it's the app.
    public static func seenBody(id: Int64, spot: String, size: String?, ctx: AdContext?, app: String? = nil) -> JSON {
        var o: [String: JSON] = ["id": .number(Double(id)), "s": .string(spot)]
        if let size { o["z"] = .string(size) }
        if let cat = ctx?.cat, !cat.isEmpty { o["c"] = .string(cat) }
        if let state = ctx?.state, !state.isEmpty { o["st"] = .string(state.uppercased()) }
        if let app { o["app"] = .string(app) }
        return .object(o)
    }
}

extension TyrebiterAPI {
    /// GET /api/ads: the spots' settings and the banners running now (the same for everyone, a minute at the edge).
    public func ads() async throws -> AdsData { try decode(AdsData.self, try await get("/api/ads", beside: true)) }

    /// GET /api/ads/mine (migration 149): the Dealer Ads this member's in the audience of, by why; only while they're logged in.
    public func adsMine() async throws -> AdAudience { try decode(AdAudience.self, try await call("GET", "/api/ads/mine")) }

    /// POST /api/ads/seen: a view counted, saying it's the app; nothing comes back, and a failure is let go.
    public func adSeen(_ body: JSON) async {
        _ = try? await raw("POST", "/api/ads/seen", body: body, token: nil, once: true)
    }

    /// POST /api/ads/click: a tap counted, and where it goes (our page on the site's address, or the advertiser's);
    /// none for an ad that isn't running any more, or when Tyrebiter can't be reached.
    public func adClick(_ body: JSON) async -> String? {
        struct Go: Decodable { var go: String? }
        guard let (data, status) = try? await raw("POST", "/api/ads/click", body: body, token: nil, once: true), (200..<300).contains(status) else { return nil }
        return (try? JSONDecoder().decode(Go.self, from: data))?.go
    }

    /// POST /api/ads/report: someone reporting an ad (as the member when they're logged in); the API's refusal in its words.
    public func reportAd(id: Int64, spot: String, reason: String, note: String?) async throws {
        var body: [String: JSON] = ["id": .number(Double(id)), "s": .string(spot), "reason": .string(reason), "app": "ios"]
        if let note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["note"] = .string(note) }
        _ = try await call("POST", "/api/ads/report", body: .object(body))
    }
}
