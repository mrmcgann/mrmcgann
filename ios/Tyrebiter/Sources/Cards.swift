import SwiftUI
import TyrebiterKit

/// The listing's photo, or its silhouette on its backdrop colour while it has none.
struct Stage: View {
    @Environment(AppModel.self) private var app
    let lot: CardLot
    var artWidth: CGFloat = 0.78

    var body: some View {
        ZStack(alignment: .bottom) {
            Palette.backdrop(lot.backdrop)
            if let cover = lot.coverUrl, URL(string: cover) != nil {
                // at the size it's drawn (RemotePhoto), never as it was uploaded
                RemotePhoto(url: cover)
            } else {
                GeometryReader { geo in
                    CarArt(type: lot.vehicleType ?? app.shared.category(lot.category)?.silhouette)
                        .frame(width: geo.size.width * artWidth)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                        .padding(.bottom, 14)
                }
            }
        }
        .clipped()
    }
}

/// The time left on a white chip, urgent orange in the last hour; an asking price (migration 64) says when it was listed.
struct TimeChip: View {
    @Environment(AppModel.self) private var app
    let lot: CardLot

    var body: some View {
        if lot.isAsking {
            Text(Words.listedAgo(lot.startsAt, now: app.now())).font(Txt.jakarta("Bold", 12, .caption))
                .foregroundStyle(Palette.ink)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Palette.card, in: PillShape(corner: 18))
        } else {
            countdown
        }
    }

    private var countdown: some View {
        EachSecond { now in
            let urgent = Words.instant(lot.endsAt).map { $0.timeIntervalSince(now) < 3_600 } ?? false
            HStack(spacing: 5) {
                Glyph(ico: .clock, size: 14)
                Text(Words.countdown(lot.endsAt, now: now)).font(Txt.jakarta("Bold", 12, .caption)).monospacedDigit()
            }
            .foregroundStyle(urgent ? Palette.urgent : Palette.ink)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Palette.card, in: PillShape(corner: 18))
        }
    }
}

/// A card's listing as it is now: an auction that's closing within the hour changes on it as people bid (CardPrices).
private struct AsItIsNow<Content: View>: View {
    @Environment(AppModel.self) private var app
    @State private var news: CardNews?
    let lot: CardLot
    @ViewBuilder let content: (CardLot) -> Content

    var body: some View {
        content(lot.now(news?.live))
            .onAppear { news = app.cards.show(lot, again: news) }
            .onDisappear { app.cards.hide(lot.id) }
    }
}

/// A listing in a list: photo with the time left, then where, what, and the price (the website's market card), then the
/// business's logo and name while its store is on show (`brand`: not where every card is the same seller's).
struct LotCardView: View {
    let lot: CardLot
    var compact = false
    var brand = true
    /// A mark in the words of the screen it's on: "New listing" in a saved search's results (migration 153).
    var mark: String?

    var body: some View {
        AsItIsNow(lot: lot) { LotCardFace(lot: $0, compact: compact, brand: brand, mark: mark) }
    }
}

private struct LotCardFace: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(DeliverTo.self) private var deliverTo
    @Environment(\.appWindow) private var window
    @Environment(\.bigWords) private var big
    let lot: CardLot
    let compact: Bool
    let brand: Bool
    let mark: String?

    var body: some View {
        let live = lot.status == "live"
        VStack(alignment: .leading, spacing: 12) {
            // a phone's as tall as it is there; side by side in a wide window, a photo's own shape
            PhotoBox(ratio: 1.5, height: window.side ? nil : compact ? 170 : 220) { Stage(lot: lot) }
                .clipShape(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
                .overlay(alignment: .topLeading) { if live { TimeChip(lot: lot).padding(12) } }
                .overlay(alignment: .topTrailing) { if let mark { TagView(label: mark, colour: Palette.blueFill, ink: .white).padding(12) } }
                .overlay(alignment: .bottom) {
                    HStack {
                        if live && lot.featured { TagView(label: app.shared.words.featured, colour: Palette.ink, ink: Palette.onInk) }
                        // the 360° tag (migration 88)
                        if lot.spin { TagView(label: app.shared.words.spin("tag"), colour: Palette.ink, ink: Palette.onInk) }
                        Spacer()
                        if let reserve = lot.reserveLabel { TagView(label: reserve, colour: reserve == "No reserve" ? Palette.lime : Palette.mint) }
                        // a store's sale (migration 67): how much off, or "On sale"
                        if let sale = lot.sale(now: app.now()) { TagView(label: sale.off ?? (app.words.buy?.onSale ?? ""), colour: Palette.sun) }
                    }
                    .padding(12)
                }
            VStack(alignment: .leading, spacing: 3) {
                if !lot.place.isEmpty { Text(placeLine.uppercased()).font(Txt.eyebrow).tracking(0.4).foregroundStyle(Palette.muted) }
                WholeWords(lot.title, .title).foregroundStyle(Palette.ink).lines(2)
                if live && lot.cardSubtitle, let sub = lot.subtitle, !sub.isEmpty {
                    Text(sub).font(Txt.muted).foregroundStyle(Palette.ink2).lines(1)
                }
                if let spec = Words.cardSpec(lot, app.shared) { Text(spec).font(Txt.small).foregroundStyle(Palette.muted).lines(1) }
                if lot.isAsking {
                    // in full; plus GST with the full price under it, drawn the same; or on application (migration 164)
                    let ask = lot.askingView(app.words.buy)
                    PriceRow(label: ask.onApplication ? "" : priceLabel, value: ask.price)
                    if let full = ask.full { PriceRow(label: app.words.buy?.priceWays["includingLabel"] ?? "", value: full) }
                } else {
                    PriceRow(label: priceLabel, value: lot.priceText(app.words.buy))
                }
                if let sale = lot.sale(now: app.now()) {
                    Text(sale.was).font(Txt.small).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: big ? .leading : .trailing)
                }
                if let buyNow = lot.buyNow { PriceRow(label: "Buy Now", value: Words.money(buyNow)) }
                // a part's shipping to where the buyer is, and when it's expected (migration 94: the reference site's "$9.99 shipping
                // nationwide", "Expected delivery in 3-5 business days"); other kinds keep "Free shipping" (migration 90)
                if isPart {
                    if let ship = Words.cardShipping(lot, state: deliverTo.state(member)) {
                        Text(ship.line).font(Txt.label).foregroundStyle(Palette.ink)
                        if let eta = ship.eta { Text(eta).font(Txt.small).foregroundStyle(Palette.muted) }
                    }
                } else if lot.shipFree, let tag = app.words.buy?.ship["freeTag"], !tag.isEmpty {
                    Text(tag).font(Txt.label).foregroundStyle(Palette.ink)
                }
                // its business's store: its logo and name under the listing, as the reference site's dealer logo appears under a
                // dealer's vehicles on its search cards
                if brand, let store = lot.store { StoreTag(store: store) }
            }
            .padding(.horizontal, 4)
        }
        .padding(live && lot.highlighted ? 8 : 0)
        .background(live && lot.highlighted ? Palette.sunFaint : .clear, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// A car part or stereo: the reference site's Marketplace shows its shipping on the card (the Refine's Shipping categories).
    private var isPart: Bool { app.words.search?.shipFilter.contains(lot.category ?? "") ?? false }

    /// Where it is, and on a search near a place how far away (migration 123): "Highfields QLD · 12 km away".
    private var placeLine: String {
        let away = app.words.search?.near?.distance(lot.distance) ?? ""
        return away.isEmpty ? lot.place : lot.place + " · " + away
    }

    /// "Asking price, or near offer" (migration 64), else the bidding's own label.
    private var priceLabel: String {
        guard lot.isAsking, let w = app.words.buy?.asking else { return lot.priceLabel }
        return lot.nearOffer ? "\(w["label"]), \(w["nearOffer"])" : w["label"]
    }
}

/// A business's logo and name under its listing on a card (`CardLot.store`); the logo says nothing more to VoiceOver.
struct StoreTag: View {
    let store: CardStore

    var body: some View {
        HStack(spacing: 8) {
            if let logo = store.logoURL, URL(string: logo) != nil {
                RemotePhoto(url: logo, fit: true)
                .frame(width: 28, height: 28)
                .background(.white)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Palette.line, lineWidth: 1))
                .accessibilityHidden(true)
            }
            Text(store.name).font(Txt.label).foregroundStyle(Palette.ink).lines(1)
        }
        .padding(.top, 2)
    }
}

private struct PriceRow: View {
    @Environment(\.bigWords) private var big
    let label: String
    let value: String

    /// The price at the right of its label, or under it where there isn't room for both; one with no label is where it would be.
    var body: some View {
        if label.isEmpty {
            price.frame(maxWidth: .infinity, alignment: .leading)
        } else if big {
            VStack(alignment: .leading, spacing: 0) { name; price }
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { name; Spacer(minLength: 0); price }
                VStack(alignment: .leading, spacing: 0) { name; price.frame(maxWidth: .infinity, alignment: .trailing) }
            }
        }
    }

    private var name: some View { Text(label).font(Txt.small).foregroundStyle(Palette.muted) }
    private var price: some View { WholeWords(value, .price).foregroundStyle(Palette.ink) }
}

/// A small card for the rows on Discover (featured, just listed, similar).
struct MiniCardView: View {
    let lot: CardLot
    var featured = false

    var body: some View {
        AsItIsNow(lot: lot) { MiniCardFace(lot: $0, featured: featured) }
    }
}

private struct MiniCardFace: View {
    @Environment(AppModel.self) private var app
    @Environment(\.appWindow) private var window
    let lot: CardLot
    let featured: Bool

    private var buyNowOnly: Bool { !lot.isAsking && lot.buyNowPrice != nil && lot.bidCount == 0 }

    /// "Buy Now", "3 bids", "Starting price" or "Asking price", then where.
    private var line: String {
        let what: String
        if lot.isAsking {
            // one with its price on application (migration 164) says so where the price is
            if lot.askingView(app.words.buy).onApplication { return lot.suburb ?? lot.state ?? "" }
            what = app.words.buy?.asking["label"] ?? ""
        } else if buyNowOnly {
            what = "Buy Now"
        } else if lot.soldByOffer {
            what = lot.priceLabel
        } else if lot.bidCount > 0 {
            what = lot.bidCount == 1 ? "1 bid" : "\(lot.bidCount) bids"
        } else {
            what = "Starting price"
        }
        return what + " · " + (lot.suburb ?? lot.state ?? "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Stage(lot: lot, artWidth: 0.8)
                .frame(width: window.card(220), height: 148)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(alignment: .topLeading) {
                    if featured { TagView(label: app.shared.words.featured, colour: Palette.ink, ink: Palette.onInk).padding(10) }
                }
                .overlay(alignment: .bottomLeading) {
                    if lot.spin { TagView(label: app.shared.words.spin("tag"), colour: Palette.ink, ink: Palette.onInk).padding(10) }
                }
                .padding(.bottom, 6)
            Text(lot.title).font(Txt.jakarta("Bold", 15, .subheadline)).foregroundStyle(Palette.ink).lines(2)
            WholeWords(buyNowOnly ? Words.money(lot.buyNowPrice) : lot.priceText(app.words.buy), .price).foregroundStyle(Palette.ink)
            Text(line).font(Txt.small).foregroundStyle(Palette.muted).lines(1)
        }
        .frame(width: window.card(220), alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A category on Discover: its colour, its silhouette, what's live in it.
struct CategoryTile: View {
    @Environment(\.dynamicTypeSize) private var size
    let category: TyrebiterKit.Category
    let live: Int?
    /// As wide as its column, its whole name (on two lines when it needs them) and no count: List an item's own list.
    var fills = false
    /// As wide as its share of the page, where all of them fit across it.
    var wide = false

    var body: some View {
        let ink = Palette.onBackdrop(category.backdrop)
        // as tall as its name needs, for somebody whose words are big
        let grows = size >= .xxLarge
        VStack(alignment: .leading, spacing: grows ? 4 : 0) {
            CarArt(type: category.silhouette)
                .padding(.horizontal, 2)
                .frame(height: grows ? 52 : nil)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            if fills {
                WholeWords(category.short, .label).foregroundStyle(ink).lineLimit(grows ? 4 : 2, reservesSpace: !grows).multilineTextAlignment(.leading)
            } else {
                WholeWords(category.short, .tile).foregroundStyle(ink).lines(1).multilineTextAlignment(.leading)
                Text(live.map { "\(Words.count($0)) live" } ?? " ").font(Txt.jakarta("Medium", 12, .caption)).foregroundStyle(ink)
            }
        }
        .padding(.horizontal, fills ? 10 : 12).padding(.vertical, 12)
        .frame(width: fills || wide ? nil : 136 * size.reach, height: grows ? nil : 122)
        .frame(maxWidth: fills || wide ? .infinity : nil, minHeight: 122, maxHeight: grows ? .infinity : nil)
        .background(Palette.backdrop(category.backdrop), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(category.label), \(live ?? 0) live")
        .accessibilityAddTraits(.isButton)
    }
}
