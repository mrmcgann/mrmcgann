import SwiftUI
import TyrebiterKit

/// The listings looked at since the app opened: each counted once (the website counts one a visitor a day).
@MainActor
enum ViewedListings {
    static var ids = Set<Int64>()
}

@MainActor
@Observable
final class ListingModel {
    enum State { case loading, ready(Listing), missing, failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI, _ id: Int64) async {
        do {
            state = .ready(try await api.lot(id))
        } catch APIError.notFound {
            state = .missing
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// A listing: photos, what it is, bidding (the price and time left, kept current), the details, getting it and paying
/// for it, the seller, questions, and similar listings.
struct ListingView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let id: Int64
    @State private var model = ListingModel()

    var body: some View {
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .missing:
                EmptyBox(title: "This listing isn't here.", sub: "It may have been taken down. Have a look at what's live now.") {
                    PillButton(title: "Go back") { dismiss() }
                }
                .padding(Metrics.gutter)
            case .failed:
                CantReach { Task { await model.load(app.api, id) } }.padding(Metrics.gutter)
            case let .ready(listing):
                ListingBody(listing: listing, now: app.now()) { await model.load(app.api, id) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: app.web("/lot/\(id)")) { Glyph(ico: .share) }
                    .accessibilityLabel("Share")
            }
        }
        .refreshable { await model.load(app.api, id) }
        .task(id: id) {
            if ViewedListings.ids.insert(id).inserted { Task { await app.api.countView(id) } }
            await model.load(app.api, id)
        }
    }
}

struct ListingBody: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.scenePhase) private var phase
    let listing: Listing
    /// It closed or changed state: the listing read again.
    var reload: () async -> Void = {}
    @State private var bid: BidModel
    /// a business's service tile asking about it (migration 107), for the asking box
    @State private var ask: AskRequest?

    init(listing: Listing, now: Date, reload: @escaping () async -> Void = {}) {
        self.listing = listing
        self.reload = reload
        _bid = State(initialValue: BidModel(listing, now: now))
    }

    private var lot: CardLot { listing.lot }
    private var photos: [URL] { listing.photos.compactMap { $0.url.flatMap(URL.init(string:)) } }
    private var buy: BuyWords? { app.words.buy }
    /// Still open to questions: live, or with the seller (referred, or taking offers).
    private var open: Bool { ["live", "scheduled", "referred", "offers"].contains(lot.status) }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    gallery
                    VStack(alignment: .leading, spacing: 6) {
                        // the reference site's line above a listing: "Seller located in Dandenong, VIC · 40 views"
                        Text(Words.locatedLine(lot.place, views: listing.facts.views, lot: buy?.lot ?? WordSet())).font(Txt.small).foregroundStyle(Palette.muted)
                        let others = Words.watchedLine(listing.watchers, mine: member.watched.contains(lot.id), lot: buy?.lot ?? WordSet())
                        if !others.isEmpty { Text(others).font(Txt.small).foregroundStyle(Palette.muted) }
                        Text(lot.title).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        if let sub = lot.subtitle, !sub.isEmpty { Text(sub).font(Txt.body).foregroundStyle(Palette.ink2) }
                        // ticked to compare (parts aren't compared)
                        if app.shared.category(lot.category)?.parts != true { CompareTick(id: lot.id, title: lot.title).padding(.top, 6) }
                    }
                    // a seller's Fixed Price Offer for the member, or asking for one, once it's closed (migration 131)
                    if !lot.isAsking { FixedOfferBox(listing: listing, model: bid) { await reload() } }
                    if lot.isAsking {
                        // an asking price (migration 64): contacted, not bid on
                        AskingBox(listing: listing, me: bid.me, now: app.now(), ask: ask)
                        .id("asking")
                    } else if lot.isBuyOnly {
                        // Buy Now only (migration 89): bought at its price, as many as are left
                        BuyBox(listing: listing, model: bid)
                    } else {
                        BidPanel(listing: listing, model: bid)
                    }
                    // making an offer on a private seller's listing that takes them, and where theirs is up to (migration 150)
                    if bid.me?.isSeller != true && (lot.takesOffers || bid.me?.priceOffer != nil) { OfferBox(listing: listing, model: bid) { await reload() } }
                    if !lot.isAsking && !lot.isBuyOnly { BidHistoryView(rows: bid.history) }
                    // live chat with the business while the listing's live and it has it on (migration 137)
                    if lot.status == "live", let store = listing.seller?.store, let chat = store.chat { ChatCard(lot: lot.id, store: store, chat: chat) }
                    // finance and insurance while it's for sale (parts aren't financed)
                    if open && app.shared.category(lot.category)?.parts != true { FinanceBox(listing: listing) }
                    Group {
                        details
                        if let take = listing.facts.take, !take.isEmpty {
                            section(buy?.lot["description"] ?? "") {
                                Text(take).font(Txt.body).foregroundStyle(Palette.ink)
                                // its business's standard text at the end of every listing's description (migration 86)
                                if let standard = listing.seller?.store?.standardText, !standard.isEmpty {
                                    Divider().padding(.vertical, 4)
                                    Text(standard).font(Txt.body).foregroundStyle(Palette.ink)
                                }
                            }
                        }
                        shipping
                        payment
                        if let seller = listing.seller { sellerBox(seller) }
                    }
                    section(buy?.lot["questions"] ?? "") {
                        if listing.questions.isEmpty { Text(buy?.question[lot.isAsking ? "noneAsking" : "none"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted) }
                        ForEach(Array(listing.questions.enumerated()), id: \.offset) { _, q in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(q.question).font(Txt.strong).foregroundStyle(Palette.ink)
                                Text(q.answer ?? "").font(Txt.body).foregroundStyle(Palette.ink2)
                            }
                            .padding(.vertical, 6)
                            .overlay(alignment: .bottom) { Divider() }
                        }
                        QuestionBox(lotId: lot.id, open: open, mine: bid.me?.questions ?? []) {
                            await bid.loadMe(app.api, signedIn: member.signedIn)
                        }
                    }
                    // the listing spot, under the questions and well away from bidding, as the website has it (migration
                    // 121); never on a dealer's branded listing, which shows the dealer's own
                    if listing.seller?.store?.branded != true {
                        AdSpotView(spot: "lot", ctx: AdLines.listingContext(category: lot.category, state: lot.state, currentBid: lot.currentBid, startPrice: lot.startPrice))
                    }
                    if lot.isAsking {
                        AskingSafe(lotId: lot.id)
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(buy?.safe ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                            NavigationLink(value: Route.help(anchor: "h-scams")) {
                                Text(buy?.lot["safe"] ?? "").font(Txt.strong).foregroundStyle(Palette.blue)
                            }
                            .buttonStyle(.plain)
                            ReportButton(lotId: lot.id)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(18)
                        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
                    }
                    if let store = listing.seller?.store, !listing.more.isEmpty { more(store) }
                    if !listing.similar.isEmpty { similar }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.bottom, 32)
            }
            // a business's service tile asking about it (migration 107): up to the asking box, its email ready to write
            .onChange(of: ask) { _, next in
                if next != nil { withAnimation { reader.scrollTo("asking", anchor: .top) } }
            }
        }
        .task(id: lot.id) { if !lot.isAsking { await bid.run(app.api, clock: app.now) } }
        .task { await app.loadAds() }
        .task(id: member.signedIn) { await bid.loadMe(app.api, signedIn: member.signedIn) }
        .onChange(of: listing.lot) { _, _ in bid.seed(listing) }
        .onChange(of: bid.box.live.status) { before, now in
            if before != now { Task { await reload() } }
        }
        .onChange(of: phase) { _, now in
            if now == .active { Task { await bid.sync(app.api) } }
        }
    }

    private var gallery: some View {
        ZStack(alignment: .bottom) {
            Palette.backdrop(lot.backdrop)
            if photos.isEmpty && listing.spin == nil && listing.video == nil {
                CarArt(type: lot.vehicleType ?? app.shared.category(lot.category)?.silhouette)
                    .containerRelativeFrame(.horizontal) { width, _ in width * 0.8 }
                    .padding(.bottom, 24)
            } else {
                TabView {
                    ForEach(photos.indices, id: \.self) { index in
                        RemotePhoto(url: photos[index].absoluteString)
                        .accessibilityLabel("Photo \(index + 1) of \(photos.count)")
                        // its 360° spin second, pushing the second photo to third, as the reference site places it (migration 88),
                        // and its YouTube video after it (migration 124)
                        if index == 0, let spin = listing.spin { SpinPage(spin: spin, title: lot.title) }
                        if index == 0, let video = listing.video { VideoPage(id: video, title: lot.title) }
                    }
                    if photos.isEmpty, let spin = listing.spin { SpinPage(spin: spin, title: lot.title) }
                    if photos.isEmpty, let video = listing.video { VideoPage(id: video, title: lot.title) }
                }
                .tabViewStyle(.page(indexDisplayMode: photos.count + (listing.spin == nil ? 0 : 1) + (listing.video == nil ? 0 : 1) > 1 ? .always : .never))
            }
        }
        .aspectRatio(4 / 3, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
    }

    private struct Fact: Identifiable {
        let label: String
        let value: String
        var id: String { label }
    }

    private var facts: [Fact] {
        // parts and gear by their condition and type, then what they suit, or their own brand, model and size (migration 155)
        if let c = app.shared.category(lot.category), c.parts {
            return Words.partFacts(lot, variant: listing.facts.variant, c).map { Fact(label: $0.0, value: $0.1) }
        }
        let candidates: [(String, String?)] = [
            ("Year", lot.year.map(String.init)), ("Make", lot.make), ("Model", lot.model), ("Kilometres", Words.km(lot.odometer)),
            ("Body", listing.facts.body), ("Engine", listing.facts.engine), ("Transmission", lot.transmission), ("Fuel", lot.fuel),
            ("Kind", app.shared.kindLabel(lot.category, lot.kind)), ("Colour", listing.facts.colour),
        ]
        return candidates.compactMap { pair in pair.1.map { Fact(label: pair.0, value: $0) } }
    }

    @ViewBuilder
    private var details: some View {
        let facts = self.facts
        if !facts.isEmpty {
            section(buy?.lot["details"] ?? "") {
                ForEach(facts) { fact in FactRow(label: fact.label, value: fact.value) }
            }
        }
    }

    /// How it gets to the buyer, as the listing says it (and, unregistered, that it can't be driven home).
    private var shipping: some View {
        let parts = app.shared.category(lot.category)?.parts ?? false
        return section(buy?.lot["shipping"] ?? "") {
            Bullets(lines: Words.deliveryLines(pickup: listing.trade.pickup, shipping: listing.trade.shipping, shipArrange: listing.trade.shipArrange,
                                               shipFree: listing.trade.shipFree, shipPer: listing.trade.shipPer, method: lot.method,
                                               quantity: Double(lot.quantity), suburb: lot.suburb, state: lot.state, shipCombine: listing.trade.shipCombine,
                            shipHandling: listing.trade.shipHandling, shipCutoff: listing.trade.shipCutoff, shipTimes: listing.trade.shipTimes,
                            zone: app.shared.zone(lot.state).name))
            if !parts && lot.registration == "unregistered" {
                Text(buy?.lot["unregistered"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
    }

    /// How the buyer pays the seller, no buyer fees, and their rights for this kind of seller.
    private var payment: some View {
        let words = buy?.lot ?? WordSet()
        let fees = words[lot.isAsking ? "noFeesAsking" : "noFees"]
        let pay = listing.trade.gstStatus == "inc" ? "\(fees) \(words["gstInc"])" : fees
        return section(words["payment"]) {
            Text(words["accepts"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Bullets(lines: Words.paymentLines(listing.trade.payMethods, note: listing.trade.payNote, labels: app.words.pay))
            Text(pay).font(Txt.muted).foregroundStyle(Palette.muted)
            Text(app.linked([(buy?.rights(listing.trade.sellerType) ?? "") + " ", "Your rights ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
                .environment(\.openURL, nav.readsInApp)
        }
    }

    /// A business's services' "Ask about …" (migration 107): the email to it, on an asking price that's live, to a member
    /// who isn't its seller (its trade-in form for trade-ins, when it takes them); nothing to press anywhere else.
    private var askService: ((ServiceTile) -> Void)? {
        guard lot.isAsking, lot.status == "live", bid.me?.isSeller != true else { return nil }
        let words = app.words.stores?.services
        return { t in ask = AskRequest(kind: t.key == "trade_ins" ? "trade_in" : "general", text: words?.askText(t.about) ?? "") }
    }

    private func sellerBox(_ seller: SellerCard) -> some View {
        section(buy?.lot[seller.store?.branded == true ? "dealer" : "seller"] ?? "") {
            if let store = seller.store, store.branded {
                // a dealer's branded listing (migration 85): the reference site's "about the dealer" section
                DealerBox(store: store, summary: Words.feedbackLine(seller.summary), now: app.now(), onAsk: askService)
            } else if let store = seller.store {
                // a business that sells through its store: its page
                let fill = Words.rgb(store.colour).map { Color(red: $0.0, green: $0.1, blue: $0.2) } ?? Palette.ink
                let ink = Words.textOn(store.colour) == "#FFFFFF" ? Color.white : Palette.ink
                NavigationLink(value: Route.store(slug: store.slug, cat: nil, q: nil)) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Sold by \(store.name)").font(Txt.strong)
                        Text(Words.feedbackLine(seller.summary)).font(Txt.muted)
                        if let licence = store.licence, !licence.isEmpty { Text(licence).font(Txt.small) }
                        Text(buy?.lot["sellerOther"] ?? "").font(Txt.strong)
                    }
                    .foregroundStyle(ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(18)
                    .background(fill, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
                .buttonStyle(.plain)
            } else {
                if let name = seller.name {
                    NavigationLink(value: Route.member(name: name)) {
                        (Text("Sold by ") + Text(name).font(Txt.jakarta("ExtraBold", 16, .body)).foregroundColor(Palette.blue)
                            + Text(" (\(seller.business ? "business" : "private seller"))").foregroundColor(Palette.muted))
                            .font(Txt.strong).foregroundStyle(Palette.ink)
                    }
                    .buttonStyle(.plain)
                } else {
                    Text(seller.business ? "Sold by a business seller" : "Sold by a private seller").font(Txt.strong).foregroundStyle(Palette.ink)
                }
                Text(Words.feedbackLine(seller.summary)).font(Txt.muted).foregroundStyle(Palette.muted)
                if seller.idVerified { Text("ID verified").font(Txt.small).foregroundStyle(Palette.muted) }
                let since = Words.sinceLine(seller.since)
                if !since.isEmpty { Text(since).font(Txt.small).foregroundStyle(Palette.muted) }
                if let name = seller.name {
                    NavigationLink(value: Route.member(name: name)) {
                        Text(buy?.lot["sellerOther"] ?? "").font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(.plain)
                }
            }
            if let name = seller.name { FavouriteSellerButton(name: name, hint: true) }
        }
    }

    /// More of a business's listings (migration 85), as the reference site's dealer's other listings: every one it has a tap away.
    private func more(_ store: SellerStore) -> some View {
        let words = buy?.lot ?? WordSet()
        return VStack(alignment: .leading, spacing: 12) {
            Text(Words.moreFromLine(store.name, lot: words)).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(listing.more) { other in
                        NavigationLink(value: Route.listing(id: other.id)) { MiniCardView(lot: other) }
                            .buttonStyle(.plain)
                    }
                }
            }
            NavigationLink(value: Route.store(slug: store.slug, cat: nil, q: nil)) {
                Text(store.listings > 0 ? Words.seeAllLine(Double(store.listings), lot: words) : words["sellerOther"]).font(Txt.strong).foregroundStyle(Palette.blue)
            }
            .buttonStyle(.plain)
        }
    }

    private var similar: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(buy?.lot["similar"] ?? "").font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(listing.similar) { other in
                        NavigationLink(value: Route.listing(id: other.id)) { MiniCardView(lot: other) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A short list, each line with a dot.
struct Bullets: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("•").foregroundStyle(Palette.muted)
                    Text(line).foregroundStyle(Palette.ink)
                }
                .font(Txt.body)
            }
        }
    }
}

private struct FactRow: View {
    let label: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(Txt.muted).foregroundStyle(Palette.muted)
            Spacer(minLength: 12)
            Text(value).font(Txt.jakarta("Bold", 15, .subheadline)).foregroundStyle(Palette.ink).multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
