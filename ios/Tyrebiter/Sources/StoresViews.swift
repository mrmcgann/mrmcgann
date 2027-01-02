import SwiftUI
import TyrebiterKit

/// A store's colour as SwiftUI draws it (the dark one when it hasn't chosen), and the words that read on it (white or dark:
/// the website's textOn()): a business's own colours, the same day and night.
func storeFill(_ hex: String?) -> Color { Words.rgb(hex).map { Color(red: $0.0, green: $0.1, blue: $0.2) } ?? Palette.night }
func storeInk(_ hex: String?) -> Color { Words.textOn(hex) == "#FFFFFF" ? .white : Palette.brightInk }

/// A store's picture at the size it's drawn (RemotePhoto), or its colour while it loads (or when there isn't one).
struct Picture: View {
    let url: String?
    var colour: Color = Palette.panel

    var body: some View {
        ZStack {
            colour
            if let url, URL(string: url) != nil {
                RemotePhoto(url: url)
            }
        }
        .clipped()
    }
}

/// the reference site's "about the dealer" section on a dealer's listing (migration 85): with an Enhanced, Premium or Ultimate dealer
/// package, its store's banner, logo, name and tagline, its words, where it is, its hours today on its own clock, its
/// licence and feedback, its dealer services (migration 107), and links to its store and its own website. Its phone stays
/// in the asking box (calls counted).
struct DealerBox: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let store: SellerStore
    /// its feedback in words ("98% positive feedback (52)")
    let summary: String
    let now: Date
    /// its services' "Ask about …" fill in the listing's email to the business (migration 107); nil where there's none
    var onAsk: ((ServiceTile) -> Void)?

    var body: some View {
        let lot = app.words.buy?.lot ?? WordSet()
        let ink = storeInk(store.colour)
        let today = Words.todayLine(store.hours, zone: app.shared.zone(store.state), now: now, lot: lot)
        let site = store.website ?? ""
        let services = app.words.stores?.services
        let tiles = services?.tiles(store.services) ?? []
        VStack(alignment: .leading, spacing: 0) {
            if store.bannerURL != nil {
                Picture(url: store.bannerURL, colour: storeFill(store.colour)).frame(height: 64).frame(maxWidth: .infinity)
                    .accessibilityHidden(true)
            }
            HStack(spacing: 14) {
                if store.logoURL != nil {
                    Picture(url: store.logoURL, colour: .white).frame(width: 56, height: 56)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .accessibilityLabel(store.name + " logo")
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.name).font(Txt.strong).foregroundStyle(ink)
                    if let tagline = store.tagline, !tagline.isEmpty { Text(tagline).font(Txt.small).foregroundStyle(ink.opacity(0.9)) }
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .background(storeFill(store.colour))
            VStack(alignment: .leading, spacing: 10) {
                if let about = store.about, !about.isEmpty { Text(about).font(Txt.body).foregroundStyle(Palette.ink) }
                VStack(alignment: .leading, spacing: 4) {
                    if !store.place.isEmpty { Text(store.place) }
                    if !today.isEmpty { Text(today) }
                    if let licence = store.licence, !licence.isEmpty { Text(licence) }
                    Text(summary)
                }
                .font(Txt.muted).foregroundStyle(Palette.ink2)
                // its dealer services (migration 107): the reference site's Dealer Services
                if let services, !tiles.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(services.title).font(Txt.strong).foregroundStyle(Palette.ink)
                        DealerServicesView(tiles: tiles, words: services, onAsk: onAsk)
                    }
                    .padding(.top, 4)
                }
                NavigationLink(value: Route.store(slug: store.slug, cat: nil, q: nil)) {
                    Text(lot["dealerOther"]).font(Txt.strong).foregroundStyle(Palette.blue)
                }
                .buttonStyle(PressStyle())
                if site.hasPrefix("https://"), let url = URL(string: site) {
                    Button { openURL(url) } label: { Text(lot["website"]).font(Txt.strong).foregroundStyle(Palette.blue) }
                        .buttonStyle(PressStyle())
                }
            }
            .padding(16)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.bg)
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }
}

@MainActor
@Observable
final class StoresModel {
    enum State { case loading, ready([StoreCard]), failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI) async {
        do {
            state = .ready(try await api.stores())
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// Every store on show (the website's /stores), newest first: each in its own colours, opening its page.
struct StoresView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var model = StoresModel()

    var body: some View {
        let w = app.words.stores
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    ScreenHead(title: w?.list["heading"] ?? "", sub: w?.list["lede"])
                    Button { openURL(app.web("/account/store")) } label: {
                        Text(w?.list["open"] ?? "").font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(PressStyle())
                    // the dealer directory (migration 110), on the website: every store on show by state and suburb
                    Button { openURL(app.web("/dealers")) } label: {
                        Text(w?.list["directory"] ?? "").font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(PressStyle())
                }
                switch model.state {
                case .loading:
                    LoadingView()
                case .failed:
                    CantReach { Task { await model.load(app.api) } }
                case let .ready(stores):
                    if stores.isEmpty {
                        EmptyBox(title: w?.list["empty"] ?? "", sub: "") {
                            PillButton(title: w?.list["openFirst"] ?? "") { openURL(app.web("/account/store")) }
                        }
                    }
                    CardGrid(min: 300, gap: 16, even: true) {
                        ForEach(stores) { s in
                            NavigationLink(value: Route.store(slug: s.slug, cat: nil, q: nil)) { tile(s) }
                                .buttonStyle(PressStyle())
                        }
                    }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.list["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api) }
        .task { await model.load(app.api) }
    }

    private func tile(_ s: StoreCard) -> some View {
        let ink = storeInk(s.colour)
        let place = StoreLines.place(suburb: s.suburb, state: s.state, licence: s.licence)
        return VStack(alignment: .leading, spacing: 10) {
            if s.logoURL != nil {
                Picture(url: s.logoURL, colour: .white).frame(width: 64, height: 64)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .accessibilityHidden(true)
            }
            Text(s.name).font(Txt.h).foregroundStyle(ink)
            if let tagline = s.tagline, !tagline.isEmpty { Text(tagline).font(Txt.body).foregroundStyle(ink.opacity(0.9)) }
            if !place.isEmpty { Text(place).font(Txt.small).foregroundStyle(ink.opacity(0.8)) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(20)
        .filled(storeFill(s.colour), radius: Metrics.soft)
        .nightEdge(radius: Metrics.soft)
        .contentShape(Rectangle())
    }
}

@MainActor
@Observable
final class StoreModel {
    enum State { case loading, ready(StorePage), missing, failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI, _ slug: String) async {
        do {
            state = .ready(try await api.store(slug))
        } catch APIError.notFound {
            state = .missing
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// A store's own page (the website's /stores/[slug]): its banner, logo and colours, what it says about itself, how to
/// reach it, its own pages and its record, then its banners taking turns, its top picks (migration 108), its other
/// locations (migration 109) and every listing it has live, with a search box and its categories once it has more than 6 (or a banner's search). "That store isn't
/// open." when it isn't on show.
struct StoreView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    @Environment(\.appWindow) private var window
    let slug: String
    let cat: String?
    let q: String?
    @State private var model = StoreModel()
    @State private var text = ""
    @State private var category: String?
    @State private var started = false

    var body: some View {
        let w = app.words.stores
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .failed:
                CantReach { Task { await model.load(app.api, slug) } }.padding(Metrics.gutter)
            case .missing:
                EmptyBox(title: w?["missing"] ?? "", sub: w?["missingSub"] ?? "") {
                    PillButton(title: w?["allStores"] ?? "") { nav.go(.stores) }
                }
                .padding(Metrics.gutter)
            case let .ready(page):
                content(page, w)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api, slug) }
        .task {
            if !started {
                // the search the page starts with: a banner's category or words, from its link
                let start = StoreLines.start(cat: cat, q: q, sold: app.shared.categories.map(\.key))
                category = start.cat
                text = start.q
                started = true
            }
            await model.load(app.api, slug)
        }
    }

    private func content(_ page: StorePage, _ w: StoreWords?) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    head(page.store)
                    VStack(alignment: .leading, spacing: 20) {
                        // side by side where they fit
                        CardGrid(min: 320, gap: 20, packed: true) {
                            about(page, w)
                            contact(page, w)
                            // its dealer services, while its package includes them (migration 107; the API sends none otherwise)
                            if let services = w?.services, !services.tiles(page.store.services).isEmpty {
                                Panel(fill: Palette.panel) {
                                    Text(services.title).font(Txt.strong).foregroundStyle(Palette.ink)
                                    DealerServicesView(tiles: services.tiles(page.store.services), words: services)
                                }
                            }
                        }
                        if let map = page.store.map { place(page.store, map) }
                        if !page.store.promos.isEmpty, let w {
                            StorePromosView(promos: page.store.promos, words: w) { p in
                                narrow(p)
                                withAnimation { reader.scrollTo("listings", anchor: .top) }
                            }
                            .frame(maxWidth: 960)
                        }
                        // its top picks (migration 108): the listings it chose to show first, in its own order
                        if !page.picks.isEmpty { picks(page, w) }
                        // its other locations (migration 109): the business's other stores, each a tap away
                        if !page.locations.isEmpty { locations(page, w) }
                        listings(page, w)
                    }
                    .padding(.horizontal, Metrics.gutter)
                }
                .padding(.bottom, 32)
            }
        }
        .navigationTitle(page.store.name)
    }

    /// The head card, over the foot of the banner as on the website: the logo, name, tagline and where it is.
    private func head(_ s: StorePage.Store) -> some View {
        let ink = storeInk(s.colour)
        let meta = StoreLines.meta(suburb: s.suburb, state: s.state, licence: s.licence, abn: s.abn)
        let tagline = s.tagline ?? ""
        return ZStack(alignment: .top) {
            // right across the page, past its margin
            Picture(url: s.bannerURL, colour: storeFill(s.colour)).frame(height: 140).frame(maxWidth: .infinity)
                .padding(.horizontal, -window.margin(.full))
                .accessibilityHidden(true)
            Beside(gap: 16, under: 12) {
                if s.logoURL != nil {
                    Picture(url: s.logoURL, colour: .white).frame(width: 72, height: 72)
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .accessibilityLabel(s.name + " logo")
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(s.name).font(Txt.d3).tracking(-1).foregroundStyle(ink).accessibilityAddTraits(.isHeader)
                    if !tagline.isEmpty { Text(tagline).font(Txt.strong).foregroundStyle(ink) }
                    if !meta.isEmpty { Text(meta).font(Txt.small).foregroundStyle(ink.opacity(0.85)) }
                }
                Spacer(minLength: 0)
            }
            .padding(20)
            .filled(storeFill(s.colour), radius: Metrics.soft)
            .nightEdge(radius: Metrics.soft)
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, 92)
        }
    }

    /// What the store says about itself (or that it sells here), and the makes our team has checked it's an authorised
    /// dealer for (migration 111).
    private func about(_ page: StorePage, _ w: StoreWords?) -> some View {
        let s = page.store
        let own = s.about ?? ""
        let text: String = own.isEmpty ? (w?.aboutDefault(s.name) ?? "") : own
        let makes = w?.authorised(page.makes) ?? ""
        return Panel(fill: Palette.panel) {
            Text(w?["about"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            Text(text).font(Txt.body).foregroundStyle(Palette.ink)
            if !makes.isEmpty { Text(makes).font(Txt.strong).foregroundStyle(Palette.ink) }
        }
    }

    /// How to reach it (a tap rings it), its feedback and record, its own pages, and that the page is the business's own.
    private func contact(_ page: StorePage, _ w: StoreWords?) -> some View {
        let s = page.store
        let phone = s.phone ?? ""
        let site = s.website ?? ""
        let siteLabel = site.hasPrefix("https://") ? String(site.dropFirst(8)) : site
        let record: String = w.map { StoreLines.record(idVerified: page.idVerified, since: page.since, words: $0) } ?? ""
        // its address (migration 110): the street address and postcode the business gives, with its suburb and state
        let address = StoreLines.address(street: s.street, suburb: s.suburb, state: s.state, postcode: s.postcode)
        return Panel(fill: Palette.panel) {
            Text(w?["contact"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            if !address.isEmpty {
                Text(address).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled)
            }
            if !phone.isEmpty {
                Beside(gap: 4, under: 0) {
                    Text(w?["phone"] ?? "").font(Txt.body).foregroundStyle(Palette.ink)
                    Button { call(phone) } label: { Text(phone).font(Txt.strong).foregroundStyle(Palette.blue) }
                        .buttonStyle(PressStyle())
                }
            }
            if let url = URL(string: site), !site.isEmpty {
                Button { openURL(url) } label: { Text(siteLabel).font(Txt.strong).foregroundStyle(Palette.blue) }
                    .buttonStyle(PressStyle())
            }
            Beside(gap: 4, under: 2) {
                Text(Words.feedbackLine(page.summary)).font(Txt.body).foregroundStyle(Palette.ink)
                if let member = page.member {
                    if !big { Text("·").font(Txt.body).foregroundStyle(Palette.ink) }
                    NavigationLink(value: Route.member(name: member)) {
                        Text(w?["feedback"] ?? "").font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(PressStyle())
                }
            }
            if !record.isEmpty { Text(record).font(Txt.small).foregroundStyle(Palette.muted) }
            // that it takes trade-ins, and its opening hours on its own clock (migration 79)
            if s.tradeIns { Text(w?["tradeIns"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink) }
            if !s.hours.isEmpty, let w {
                VStack(alignment: .leading, spacing: 4) {
                    (Text(w["hours"]).font(Txt.strong).foregroundColor(Palette.ink)
                        + Text(" · \(w["hoursZone"].replacingOccurrences(of: "{city}", with: app.shared.zone(s.state).name))").font(Txt.body).foregroundColor(Palette.muted))
                    ForEach(w.days, id: \.value) { d in
                        Beside(.firstTextBaseline, gap: 12, under: 0) {
                            Text(d.label).font(Txt.label).foregroundStyle(Palette.ink).wide(110)
                            Text(StoreLines.hoursLine(s.hours, day: d.value)).font(Txt.body).foregroundStyle(Palette.ink)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
            }
            ForEach(s.pages) { p in InfoPageRow(page: p) }
            Text(w?["own"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
    }

    /// Its pin on our own map (migration 166), put there by its owner, with its address and directions.
    private func place(_ s: StorePage.Store, _ map: StoreMap) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(app.words.map?["title"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            StoreMapView(map: map, name: s.name, address: StoreLines.address(street: s.street, suburb: s.suburb, state: s.state, postcode: s.postcode))
        }
        .frame(maxWidth: 960, alignment: .leading)
    }

    /// Its top picks (migration 108; the "Top picks" on a reference-site dealer's store page), side by side in its own
    /// order, each a tap away (and still under Selling now).
    private func picks(_ page: StorePage, _ w: StoreWords?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(w?["topPicks"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            Shelf(page.picks, margin: 0) { lot in
                NavigationLink(value: Route.listing(id: lot.id)) { MiniCardView(lot: lot) }
                    .buttonStyle(PressStyle())
            }
        }
    }

    /// Its other locations (migration 109; "Explore our ranges at other locations" on a reference-site dealer's
    /// store page): each of the business's other stores on show, in its own colours, with where it is and how many it has
    /// live, opening its page.
    private func locations(_ page: StorePage, _ w: StoreWords?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(w?["locations"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            CardGrid(min: 320, gap: 12, even: true) {
                ForEach(page.locations) { l in
                    NavigationLink(value: Route.store(slug: l.slug, cat: nil, q: nil)) { location(l, w) }
                        .buttonStyle(PressStyle())
                }
            }
        }
    }

    private func location(_ l: StorePage.Location, _ w: StoreWords?) -> some View {
        let ink = storeInk(l.colour)
        let line = w?.locationLine(l) ?? ""
        return HStack(spacing: 14) {
            if l.logoURL != nil {
                Picture(url: l.logoURL, colour: .white).frame(width: 52, height: 52)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(l.name).font(Txt.strong).foregroundStyle(ink)
                if !line.isEmpty { Text(line).font(Txt.small).foregroundStyle(ink.opacity(0.85)) }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(16)
        .filled(storeFill(l.colour), radius: Metrics.soft)
        .nightEdge(radius: Metrics.soft)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Every listing it has live, best placed first, with the search box and its categories from 7 live.
    private func listings(_ page: StorePage, _ w: StoreWords?) -> some View {
        let shown = StoreLines.search(page.lots, text: text, category: category) { $0.storeFields }
        let cats = StoreLines.categories(page.lots) { $0.storeFields }
        let searching = page.lots.count >= (w?.searchFrom ?? 7) || !text.isEmpty || category != nil
        // the store's categories, each with how many it has live, after "All"
        var chips: [(value: String?, label: String)] = [(value: nil, label: w?.all(page.lots.count) ?? "")]
        for (key, n) in cats {
            let name = app.shared.category(key)?.short ?? key
            chips.append((value: key, label: w?.category(name, n) ?? ""))
        }
        return VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 12) {
                Text(w?.selling(page.lots.count) ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
                if searching {
                    HStack(spacing: 10) {
                        Glyph(ico: .search).foregroundStyle(Palette.muted)
                        TextField(w?["search"] ?? "", text: $text)
                            .font(Txt.body)
                            .submitLabel(.search)
                            .onChange(of: text) { _, now in if now.count > 80 { text = String(now.prefix(80)) } }
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: 52)
                    .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .fieldEdge()
                    .frame(maxWidth: Spread.page.rawValue)
                    if cats.count > 1 {
                        ChipRow(choices: chips, selected: category, edges: true) { k in category = k == category ? nil : k }
                    }
                }
            }
            .id("listings")
            if page.lots.isEmpty {
                EmptyBox(title: w?["nothing"] ?? "", sub: w?["later"] ?? "")
            } else if shown.isEmpty {
                EmptyBox(title: w?["noMatch"] ?? "", sub: "") {
                    PillButton(title: w?["showAll"] ?? "", kind: .soft) { text = ""; category = nil }
                }
            }
            CardGrid(rows: window.side ? 26 : 20) {
                ForEach(shown) { lot in
                    NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot, brand: false) }
                        .buttonStyle(PressStyle())
                }
            }
        }
    }

    /// A banner's category (one the marketplace sells) or search narrows the listings to it.
    private func narrow(_ p: StorePage.Promo) {
        let sold = app.shared.categories.map(\.key)
        if let c = p.cat, sold.contains(c) { category = c } else { category = nil }
        text = p.q ?? ""
    }
}

extension StoreView {
    /// Rings the store (the phone's own dialler; on an iPad, nothing).
    fileprivate func call(_ phone: String) {
        let digits = phone.filter { $0.isNumber || $0 == "+" }
        if let url = URL(string: "tel:" + digits) { openURL(url) }
    }
}

/// One of the store's own pages, opened in place (the website's details and summary).
private struct InfoPageRow: View {
    let page: StorePage.InfoPage
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.easeOut(duration: 0.2)) { open.toggle() } } label: {
                HStack {
                    Text(page.title).font(Txt.strong).foregroundStyle(Palette.ink)
                    Spacer()
                    Glyph(ico: .chevron, size: 14).foregroundStyle(Palette.muted).rotationEffect(.degrees(open ? 270 : 90))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityAddTraits(open ? .isSelected : [])
            if open { Text(page.body).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled) }
        }
        .padding(14)
        .filled(Palette.card, radius: 14)
    }
}

/// The store's banners taking turns (the reference site's carousel, the website's StorePromos): each for its few seconds,
/// held while it's touched, paused when asked and still for anyone who's asked for less motion; a banner with a category
/// or a search narrows the store's listings to it.
struct StorePromosView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let promos: [StorePage.Promo]
    let words: StoreWords
    let pick: (StorePage.Promo) -> Void
    @State private var index = 0
    @State private var paused = false
    @GestureState private var touching = false

    private var turning: Bool { !reduceMotion && !paused && promos.count > 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(words["banners"]).font(Txt.eyebrow).foregroundStyle(Palette.muted)
                Spacer()
                if !reduceMotion && promos.count > 1 {
                    Button { paused.toggle() } label: {
                        Text(paused ? words["play"] : words["pause"]).font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(PressStyle())
                }
            }
            TabView(selection: $index) {
                ForEach(promos.indices, id: \.self) { i in
                    let p = promos[i]
                    Button { if p.cat != nil || p.q != nil { pick(p) } } label: {
                        Picture(url: p.url)
                    }
                    .buttonStyle(PressStyle())
                    .disabled(p.cat == nil && p.q == nil)
                    .accessibilityLabel("\(p.alt), \(words.bannerOf(i + 1, promos.count))")
                    .tag(i)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .aspectRatio(4, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .simultaneousGesture(DragGesture(minimumDistance: 0).updating($touching) { _, state, _ in state = true })
            if promos.count > 1 {
                HStack(spacing: 6) {
                    ForEach(promos.indices, id: \.self) { i in
                        Button { withAnimation { index = i } } label: {
                            Circle().fill(index == i ? Palette.ink : Palette.line).frame(width: index == i ? 10 : 8, height: index == i ? 10 : 8)
                                .frame(width: 28, height: 28)
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityLabel(words.showBanner(i + 1, promos.count))
                    }
                }
                .frame(maxWidth: .infinity)
            }
            if promos.indices.contains(index) { Text(promos[index].alt).font(Txt.small).foregroundStyle(Palette.muted) }
        }
        .task(id: "\(index) \(turning) \(touching)") {
            guard turning, !touching else { return }
            try? await Task.sleep(for: .seconds(words.promoSeconds))
            guard !Task.isCancelled else { return }
            withAnimation { index = (index + 1) % promos.count }
        }
    }
}
