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
    /// What an alert's button asked for (migration 174): its next bid ready to check, or an offer's answer asked.
    var step: AlertStep?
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
                ListingBody(listing: listing, now: app.now(), step: step) { await model.load(app.api, id) }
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
        .refreshing { await model.load(app.api, id) }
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
    @Environment(\.appWindow) private var window
    let listing: Listing
    /// It closed or changed state: the listing read again.
    var reload: () async -> Void = {}
    @State private var bid: BidModel
    /// a business's service tile asking about it (migration 107), for the asking box
    @State private var ask: AskRequest?
    /// the short line of its background check was tapped: down to the check itself
    @State private var toCheck = 0
    /// the photo (or spin, or video) that's showing, and the one opened over everything
    @State private var slide: Slide?
    @State private var full: PhotoNumber?

    init(listing: Listing, now: Date, step: AlertStep? = nil, reload: @escaping () async -> Void = {}) {
        self.listing = listing
        self.reload = reload
        _bid = State(initialValue: BidModel(listing, now: now, step: step?.press))
    }

    private var lot: CardLot { listing.lot }
    private var photos: [URL] { listing.photos.compactMap { $0.url.flatMap(URL.init(string:)) } }
    private var buy: BuyWords? { app.words.buy }
    /// Still open to questions: live, or with the seller (referred, or taking offers).
    private var open: Bool { ["live", "scheduled", "referred", "offers"].contains(lot.status) }
    /// The records say it's stolen (migration 157), while it's still for sale: nobody bids on it, buys it or reaches its seller.
    private var stolen: Bool { open && listing.background?.isStolen == true }
    /// Its business's special offer and finance offer (migration 163), while it's for sale.
    private var offers: DealerOffers? { open && !stolen ? listing.offers : nil }
    /// Whether its business can be emailed from here: an asking price that's live, to a member who isn't its seller.
    private var canAsk: Bool { lot.isAsking && lot.status == "live" && !stolen && bid.me?.isSeller != true }
    /// The email to it about its special offer, started for them.
    private var askOffer: ((String) -> Void)? {
        guard canAsk else { return nil }
        return { text in ask = AskRequest(kind: "general", text: text) }
    }
    /// The email to it about its finance.
    private var askFinance: (() -> Void)? {
        guard canAsk else { return nil }
        return { ask = AskRequest(kind: "finance", text: "") }
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                // the photos, the price and what to do about it, then the rest: down the page on a phone, or the price down the
                // right of a wide window, in sight all the way down
                TwoColumns(window) {
                    gallery
                    VStack(alignment: .leading, spacing: 20) { price }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .staysInSight(window.paired)
                    VStack(alignment: .leading, spacing: 20) { rest }
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .coordinateSpace(.named(TwoColumns.page))
                .padding(.horizontal, Metrics.gutter)
                .padding(.top, window.paired ? 8 : 0)
                .padding(.bottom, 32)
            }
            .coordinateSpace(.named(TwoColumns.screen))
            // a business's service tile asking about it (migration 107): up to the asking box, its email ready to write
            .onChange(of: ask) { _, next in
                if next != nil && !window.paired { withAnimation { reader.scrollTo("asking", anchor: .top) } }
            }
            .onChange(of: toCheck) { withAnimation { reader.scrollTo("background", anchor: .top) } }
            // an offer's answer, asked for from its alert: where it's asked
            .onChange(of: bid.asked) { _, step in
                if let step, step != .bid, !window.paired { withAnimation { reader.scrollTo("offer", anchor: .top) } }
            }
        }
        // each bid as it's made, while it's looked at (nobody bids on an asking price)
        .task(id: phase == .active) { if phase == .active, !lot.isAsking { await bid.run(app.prices, app.api, clock: app.now) } }
        .onAppear {
            let words = app.words.buy?.bid ?? WordSet(), bidding = app.bidding
            bid.spoken = { [weak model = bid] v in
                model.map { Words.bidSaid(words["current"], bid: v.currentBid, bids: v.bidCount, tag: bidding.tag($0.side)) } ?? ""
            }
        }
        .task { await app.loadAds() }
        .task(id: member.state) {
            await bid.loadMe(app.api, signedIn: member.signedIn)
            if member.state != .unknown { await bid.ask(app.api) }
        }
        .onChange(of: listing.lot) { _, _ in bid.seed(listing, now: app.now()) }
        .onChange(of: bid.box.live.status) { before, now in
            guard before != now else { return }
            // closed, or sold: the listing again, and their side of it (what they've bought)
            Task {
                await reload()
                await bid.loadMe(app.api, signedIn: member.signedIn)
            }
        }
    }

    /// What it is, what it costs, and what to do about it.
    @ViewBuilder
    private var price: some View {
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
        if !lot.isAsking { FixedOfferBox(listing: listing, model: bid) { await reload() }.id(open ? "fixed" : "offer") }
        // what its background check says, where they're about to bid or buy (the check itself is further down)
        if open && !stolen, let check = listing.background, check.state == "done" { BackgroundLine(check: check) { toCheck += 1 } }
        if stolen {
            StolenBox(text: app.words.background?["stolenHelp"] ?? "")
        } else if lot.isAsking {
            // an asking price (migration 64): contacted, not bid on
            AskingBox(listing: listing, me: bid.me, now: app.now(), ask: ask).id("asking")
        } else if lot.isBuyOnly {
            // Buy Now only (migration 89): bought at its price, as many as are left
            BuyBox(listing: listing, model: bid)
        } else {
            BidPanel(listing: listing, model: bid)
        }
        // something extra from its business for whoever buys it while it's on (migration 163), under its price
        if let special = offers?.special { SpecialOfferBox(offer: special, ask: askOffer) }
        // making an offer on a private seller's listing that takes them, and where theirs is up to (migration 150)
        if !stolen && bid.me?.isSeller != true && (lot.takesOffers || bid.me?.priceOffer != nil) { OfferBox(listing: listing, model: bid) { await reload() }.id("offer") }
    }

    /// Everything else about it.
    @ViewBuilder
    private var rest: some View {
        // the bids, live chat with the business while the listing's live and it has it on (migration 137), and finance and
        // insurance while it's for sale (parts aren't financed): side by side where they fit
        let bids = !lot.isAsking && !lot.isBuyOnly
        let store = lot.status == "live" && !stolen && listing.seller?.store?.chat != nil ? listing.seller?.store : nil
        let finance = open && !stolen && app.shared.category(lot.category)?.parts != true
        if bids || store != nil || finance {
            CardGrid(min: 340, gap: 20, packed: true) {
                if bids { BidHistoryView(rows: bid.history) }
                if let store, let chat = store.chat { ChatCard(lot: lot.id, store: store, chat: chat) }
                if finance { FinanceBox(listing: listing, ask: askFinance) }
            }
        }
        // its background check, above its details, as the reference site shows one (migration 157)
        if let check = listing.background, let words = app.words.background {
            // recorded as stolen: what that means is said where they'd bid or buy
            section(words["title"]) {
                BackgroundCheckView(check: check, notes: stolen ? ["stolen": ""] : [:])
                // then booking an inspection and buying its history report (migration 160), as the reference site has them
                if open && !stolen { BeforeYouBuyRows(listing: listing) }
            }
            .id("background")
        } else if open && (listing.inspect || listing.report != nil) {
            section(app.words.beforeYouBuy?.rows["title"] ?? "") { BeforeYouBuyRows(listing: listing) }
        }
        details
        // a car's safety stars and what it uses (migration 158)
        if let ratings = app.words.carRatings?.view(listing.ratings) { section(ratings.title) { CarRatingsView(view: ratings) } }
        if let take = listing.facts.take, !take.isEmpty {
            section(buy?.lot["description"] ?? "") {
                Group {
                    Text(take).font(Txt.body).foregroundStyle(Palette.ink)
                    // its business's standard text at the end of every listing's description (migration 86)
                    if let standard = listing.seller?.store?.standardText, !standard.isEmpty {
                        Divider().padding(.vertical, 4)
                        Text(standard).font(Txt.body).foregroundStyle(Palette.ink)
                    }
                }
                .frame(maxWidth: Spread.page.rawValue, alignment: .leading)
            }
        }
        shipping
        payment
        if let seller = listing.seller { sellerBox(seller) }
        section(buy?.lot["questions"] ?? "") {
            if listing.questions.isEmpty { Text(buy?.question[lot.isAsking ? "noneAsking" : "none"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted) }
            ForEach(Array(listing.questions.enumerated()), id: \.offset) { _, q in
                VStack(alignment: .leading, spacing: 4) {
                    Text(q.question).font(Txt.strong).foregroundStyle(Palette.ink)
                    Text(q.answer ?? "").font(Txt.body).foregroundStyle(Palette.ink2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 6)
                .overlay(alignment: .bottom) { Divider() }
            }
            QuestionBox(lotId: lot.id, open: open, mine: bid.me?.questions ?? []) {
                await bid.loadMe(app.api, signedIn: member.signedIn)
            }
        }
        // the listing spot, under the questions and well away from bidding, as the website has it (migration 121); never on
        // a dealer's branded listing, which shows the dealer's own
        if listing.seller?.store?.branded != true {
            AdSpotView(spot: "lot", ctx: AdLines.listingContext(category: lot.category, state: lot.state, currentBid: lot.currentBid, startPrice: lot.startPrice))
        }
        if lot.isAsking && !stolen {
            AskingSafe(lotId: lot.id)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                if !stolen { Text(buy?.safe ?? "").font(Txt.small).foregroundStyle(Palette.muted) }
                NavigationLink(value: Route.help(anchor: "h-scams")) {
                    Text(buy?.lot["safe"] ?? "").font(Txt.strong).foregroundStyle(Palette.blue)
                }
                .buttonStyle(PressStyle())
                ReportButton(lotId: lot.id)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .filled(Palette.panel, radius: Metrics.soft)
        }
        if let store = listing.seller?.store, !listing.more.isEmpty { more(store) }
        if !listing.similar.isEmpty { similar }
    }

    /// A page of its photos: a photo by its number, its 360° spin or its video.
    private enum Slide: Hashable { case photo(Int), spin, video }

    /// Its 360° spin second, pushing the second photo to third, as the reference site places it (migration 88), and its YouTube
    /// video after it (migration 124).
    private var slides: [Slide] {
        var out = photos.indices.map { Slide.photo($0) }
        let extras = (listing.spin == nil ? [] : [Slide.spin]) + (listing.video == nil ? [] : [Slide.video])
        out.insert(contentsOf: extras, at: min(1, out.count))
        return out
    }

    private var gallery: some View {
        let slides = self.slides
        let at = slides.firstIndex(of: slide ?? slides.first ?? .spin) ?? 0
        return PhotoBox(most: window.height * 0.72) {
            ZStack(alignment: .bottom) {
                Palette.backdrop(lot.backdrop)
                if slides.isEmpty {
                    GeometryReader { geo in
                        CarArt(type: lot.vehicleType ?? app.shared.category(lot.category)?.silhouette)
                            .frame(width: geo.size.width * (window.side ? 0.56 : 0.89))
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                            .padding(.bottom, 24)
                    }
                } else {
                    TabView(selection: Binding(get: { slides[at] }, set: { slide = $0 })) {
                        ForEach(slides, id: \.self) { s in page(s).tag(s) }
                    }
                    .tabViewStyle(.page(indexDisplayMode: slides.count > 1 ? .always : .never))
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
        // a mouse can't swipe
        .overlay(alignment: .leading) { if window.side && at > 0 { ArrowButton("Previous photo", back: true) { withAnimation { slide = slides[at - 1] } }.padding(12) } }
        .overlay(alignment: .trailing) { if window.side && at < slides.count - 1 { ArrowButton("Next photo", back: false) { withAnimation { slide = slides[at + 1] } }.padding(12) } }
        // a photo over everything; back from it, the listing's on the photo they were looking at
        .fullScreenCover(item: $full) { start in
            PhotoViewer(photos: photos.map(\.absoluteString), at: start.id) { slide = .photo($0) }
        }
    }

    @ViewBuilder
    private func page(_ s: Slide) -> some View {
        switch s {
        case let .photo(n):
            Button { full = PhotoNumber(id: n) } label: { RemotePhoto(url: photos[n].absoluteString).contentShape(Rectangle()) }
                .buttonStyle(PressStyle())
                .accessibilityLabel("Photo \(n + 1) of \(photos.count)")
                .accessibilityHint("See it full screen")
        case .spin:
            if let spin = listing.spin { SpinPage(spin: spin, title: lot.title) }
        case .video:
            if let video = listing.video { VideoPage(id: video, title: lot.title) }
        }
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
            ("Year", lot.year.map(String.init)), ("Make", lot.make), ("Model", lot.model),
            // new, a demonstrator or used (migration 168), once its seller has said
            (app.words.condition?.label ?? "", app.words.condition?.word(lot.condition)), ("Kilometres", Words.km(lot.odometer)),
            ("Body", listing.facts.body), ("Engine", listing.facts.engine), ("Transmission", lot.transmission), ("Fuel", lot.fuel),
            ("Kind", app.shared.kindLabel(lot.category, lot.kind)), ("Colour", listing.facts.colour),
            ("Registration", Words.registrationLine(lot.registration, state: listing.facts.regoState, until: listing.facts.regoExpiry)),
            ("Number plate", lot.registration == "registered" ? listing.facts.regoPlate : nil), ("VIN", listing.facts.vin),
        ]
        return candidates.compactMap { pair in pair.1.map { Fact(label: pair.0, value: $0) } }
    }

    @ViewBuilder
    private var details: some View {
        let facts = self.facts
        if !facts.isEmpty {
            section(buy?.lot["details"] ?? "") {
                // one under the other, or in columns where they'd be too far from their names
                CardGrid(min: 260, gap: 40, rows: 8) { ForEach(facts) { fact in FactRow(label: fact.label, value: fact.value) } }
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
        let fees = words[lot.isAsking ? "noFeesAsking" : lot.isBuyOnly ? "noFeesBuy" : "noFees"]
        let gst = PriceWays.gst(listing.trade.gstStatus, way: lot.priceType, buy: buy)
        return section(words["payment"]) {
            Text(words["accepts"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Bullets(lines: Words.paymentLines(listing.trade.payMethods, note: listing.trade.payNote, labels: app.words.pay))
            Text(gst.isEmpty ? fees : "\(fees) \(gst)").font(Txt.muted).foregroundStyle(Palette.muted)
            Text(app.linked([(buy?.rights(listing.trade.sellerType) ?? "") + " ", "Your rights ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
                .environment(\.openURL, nav.readsInApp)
        }
    }

    /// A business's services' "Ask about …" (migration 107): the email to it, on an asking price that's live, to a member
    /// who isn't its seller (its trade-in form for trade-ins, when it takes them); nothing to press anywhere else.
    private var askService: ((ServiceTile) -> Void)? {
        guard canAsk else { return nil }
        let words = app.words.stores?.services
        let finance = offers?.finance != nil
        return { t in ask = AskRequest(kind: t.key == "trade_ins" ? "trade_in" : t.key == "finance" && finance ? "finance" : "general", text: words?.askText(t.about) ?? "") }
    }

    private func sellerBox(_ seller: SellerCard) -> some View {
        section(buy?.lot[seller.store?.branded == true ? "dealer" : "seller"] ?? "") {
            if let store = seller.store, store.branded {
                // a dealer's branded listing (migration 85): the reference site's "about the dealer" section
                DealerBox(store: store, summary: Words.feedbackLine(seller.summary), now: app.now(), onAsk: askService)
            } else if let store = seller.store {
                // a business that sells through its store: its page
                NavigationLink(value: Route.store(slug: store.slug, cat: nil, q: nil)) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Sold by \(store.name)").font(Txt.strong)
                        Text(Words.feedbackLine(seller.summary)).font(Txt.muted)
                        if let licence = store.licence, !licence.isEmpty { Text(licence).font(Txt.small) }
                        Text(buy?.lot["sellerOther"] ?? "").font(Txt.strong)
                    }
                    .foregroundStyle(storeInk(store.colour))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(18)
                    .filled(storeFill(store.colour), radius: 22)
                    .nightEdge(radius: 22)
                }
                .buttonStyle(PressStyle())
            } else {
                if let name = seller.name {
                    NavigationLink(value: Route.member(name: name)) {
                        (Text("Sold by ") + Text(name).font(Txt.jakarta("ExtraBold", 16, .body)).foregroundColor(Palette.blue)
                            + Text(" (\(seller.business ? "business" : "private seller"))").foregroundColor(Palette.muted))
                            .font(Txt.strong).foregroundStyle(Palette.ink)
                    }
                    .buttonStyle(PressStyle())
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
                    .buttonStyle(PressStyle())
                }
            }
            // where the business is on our own map (migration 166), with directions; and that this one's kept somewhere else, when it is
            if let store = seller.store, let map = store.map {
                StoreMapView(map: map, name: store.name, address: store.pin?.address ?? "",
                             elsewhere: app.words.map?.elsewhere(suburb: listing.lot.suburb, state: listing.lot.state, pin: store.pin) ?? "")
            }
            if let name = seller.name { FavouriteSellerButton(name: name, hint: true) }
        }
    }

    /// More of a business's listings (migration 85), as the reference site's dealer's other listings: every one it has a tap away.
    private func more(_ store: SellerStore) -> some View {
        let words = buy?.lot ?? WordSet()
        return VStack(alignment: .leading, spacing: 12) {
            Text(Words.moreFromLine(store.name, lot: words)).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            cards(listing.more)
            NavigationLink(value: Route.store(slug: store.slug, cat: nil, q: nil)) {
                Text(store.listings > 0 ? Words.seeAllLine(Double(store.listings), lot: words) : words["sellerOther"]).font(Txt.strong).foregroundStyle(Palette.blue)
            }
            .buttonStyle(PressStyle())
        }
    }

    private var similar: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(buy?.lot["similar"] ?? "").font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            cards(listing.similar)
        }
    }

    /// Other listings side by side, up to the price down the right of a wide window.
    private func cards(_ lots: [CardLot]) -> some View {
        Shelf(lots, margin: 0, stops: window.paired) { other in
            NavigationLink(value: Route.listing(id: other.id)) { MiniCardView(lot: other) }
                .buttonStyle(PressStyle())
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
