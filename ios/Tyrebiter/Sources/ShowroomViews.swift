import SwiftUI
import TyrebiterKit

// The New Car Showroom (migration 168; register section 122): new and demonstrator cars by make, then by model, with who's
// authorised to sell them and what there is to read; and, once a data company sends them, each model's versions and
// drive-away prices. The words are the website's (shared.json "words.showroom").

/// Discover's band: what the showroom is, and the way in: ours, or a partner's own website in the browser.
struct ShowroomBand: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let showroom: AppConfig.Showroom

    var body: some View {
        if let w = app.words.showroom {
            Button {
                switch showroom {
                case .ours: nav.go(.showroom)
                case let .partner(_, url): openURL(url)
                }
            } label: {
                VStack(alignment: .leading, spacing: 6) {
                    WholeWords("\(w["title"]).", .h).foregroundStyle(Palette.ink)
                    Text(lede(w)).font(Txt.body).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                    WholeWords("\(go(w)) ›", .strong).foregroundStyle(Palette.brightLink).multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(22)
                .filled(Palette.sky, radius: Metrics.card)
            }
            .buttonStyle(PressStyle())
            .accessibilityIdentifier("showroom-band")
        }
    }

    private func lede(_ w: ShowroomWords) -> String {
        if case let .partner(name, _) = showroom { w.fill("partnerLede", ["name": name]) } else { w["lede"] }
    }
    private func go(_ w: ShowroomWords) -> String {
        if case let .partner(name, _) = showroom { w.fill("partnerGo", ["name": name]) } else { w["missingBack"] }
    }
}

/// The showroom's front page: the makes there are new cars and demonstrators of, new ones by type, and what's just been
/// listed. While our team sends people to a partner's showroom instead, it says whose and opens it.
struct ShowroomView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.appWindow) private var window
    @Environment(\.openURL) private var openURL
    @State private var home: Asked<ShowroomHome> = .loading

    var body: some View {
        ShowroomPage(title: app.words.showroom?["title"] ?? "") {
            if let w = app.words.showroom {
                top(w)
                switch home {
                case .loading: LoadingView()
                case .failed, .missing: CantReach { Task { await load() } }
                case let .ready(d):
                    if d.makes.isEmpty {
                        EmptyBox(title: w["none"], sub: w["noneLine"]) { PillButton(title: w["save"]) { nav.go(.results(query: "cat=cars&cond=new", title: w["title"])) } }
                    } else {
                        makes(w, d)
                        if d.kinds.count > 1 { kinds(w, d) }
                    }
                    if !d.latest.isEmpty { latest(w, d) }
                }
            }
        }
        .refreshing { await load() }
        .task { if home.value == nil { await load() } }
    }

    private func load() async { home = await .by(home) { try await app.api.showroom() } }

    private func top(_ w: ShowroomWords) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if case let .partner(name, url)? = app.config?.showroom {
                ScreenHead(title: "\(w["title"]).", sub: w.fill("partnerLede", ["name": name]))
                PillButton(title: w.fill("partnerGo", ["name": name]), kind: .dark) { openURL(url) }
            } else {
                ScreenHead(title: "\(w["title"]).", sub: w["lede"])
            }
            Button("\(w["about"]) ›") { nav.open(link: w["aboutHref"]) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 40)
        }
    }

    private func makes(_ w: ShowroomWords, _ d: ShowroomHome) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                ShowroomTitle(text: w["makes"])
                if d.new + d.demo > 0 { WholeWords(w.here(new: d.new, demo: d.demo), .strong).foregroundStyle(Palette.ink) }
            }
            CardGrid(min: window.side ? 200 : 150, gap: 12, even: true) {
                ForEach(d.makes) { m in
                    NavigationLink(value: Route.showroomMake(slug: m.slug)) {
                        VStack(alignment: .leading, spacing: 3) {
                            WholeWords(m.make, .title).foregroundStyle(Palette.ink)
                            Text(w.models(m.models)).font(Txt.small).foregroundStyle(Palette.muted)
                            Text(w.here(new: m.new, demo: m.demo)).font(Txt.small).foregroundStyle(Palette.muted)
                        }
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .padding(16)
                        .filled(Palette.panel, radius: Metrics.soft)
                        .accessibilityElement(children: .combine)
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityIdentifier("showroom-make-\(m.slug)")
                }
            }
        }
    }

    private func kinds(_ w: ShowroomWords, _ d: ShowroomHome) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            WholeWords("\(w["kinds"]).", .h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            FlowLayout(spacing: 8) {
                ForEach(d.kinds) { k in
                    let name = app.shared.kindLabel("cars", k.kind) ?? k.kind
                    PillButton(title: "\(name) (\(Words.count(k.n)))", kind: .soft, height: 44) {
                        nav.go(.results(query: "cat=cars&type=\(TyrebiterAPI.enc(k.kind))&cond=new", title: name))
                    }
                }
            }
        }
    }

    private func latest(_ w: ShowroomWords, _ d: ShowroomHome) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            ShowroomLots(title: w["latest"], lots: Array(d.latest.prefix(window.side ? 8 : 4)))
            FlowLayout(spacing: 10) {
                if d.new > 0 { PillButton(title: w["allNew"], kind: .dark) { nav.go(.results(query: "cat=cars&cond=new", title: w["title"])) } }
                if d.demo > 0 { PillButton(title: w["allDemo"], kind: .soft) { nav.go(.results(query: "cat=cars&cond=demo", title: w["title"])) } }
            }
        }
    }
}

/// One make in the showroom: its models, each with what's here and what it starts from, what's just been listed, and what's
/// beside it.
struct ShowroomMakeView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.appWindow) private var window
    let slug: String
    @State private var make: Asked<ShowroomMakePage> = .loading

    var body: some View {
        ShowroomPage(title: make.value?.make ?? app.words.showroom?["title"] ?? "") {
            if let w = app.words.showroom {
                if let d = make.value {
                    ShowroomHead(title: w.fill("makeTitle", ["make": d.make]), lede: w.fill("makeLede", ["make": d.make]), here: w.here(new: d.new, demo: d.demo))
                    VStack(alignment: .leading, spacing: 14) {
                        ShowroomTitle(text: w["models"])
                        CardGrid(min: 150, gap: 16, rows: 24, most: 5) {
                            ForEach(Array(d.models.enumerated()), id: \.element.id) { i, m in
                                NavigationLink(value: Route.showroomModel(make: d.slug, slug: m.slug)) { ModelTile(model: m, at: i, words: w) }
                                    .buttonStyle(PressStyle())
                                    .accessibilityIdentifier("showroom-model-\(m.slug)")
                            }
                        }
                    }
                    if !d.latest.isEmpty { ShowroomLots(title: w["latest"], lots: Array(d.latest.prefix(window.side ? 8 : 4))) }
                    BesideView(make: d.make, slug: d.slug, model: nil, beside: d.beside, words: w)
                } else {
                    ShowroomWait(asked: make, words: w) { await load() }
                }
            }
        }
        .refreshing { await load() }
        .task { if make.value == nil { await load() } }
    }

    private func load() async { make = await .by(make) { try await app.api.showroomMake(slug) } }
}

/// One model in the showroom: every one for sale here, cheapest first, then its versions and prices when a data company has
/// them.
struct ShowroomModelView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let make: String
    let slug: String
    @State private var model: Asked<ShowroomModelPage> = .loading

    var body: some View {
        ShowroomPage(title: model.value?.name ?? app.words.showroom?["title"] ?? "") {
            if let w = app.words.showroom {
                if let d = model.value {
                    ShowroomHead(title: w.fill("modelTitle", ["name": d.name]), lede: w.fill("modelLede", ["name": d.name]), here: w.here(new: d.new, demo: d.demo))
                    if d.items.isEmpty {
                        EmptyBox(title: w["none"], sub: w["noneLine"]) {
                            PillButton(title: w["save"]) { nav.go(.results(query: "cat=cars&make=\(TyrebiterAPI.enc(d.make))&model=\(TyrebiterAPI.enc(d.model))&cond=new", title: d.name)) }
                        }
                    } else {
                        ShowroomLots(title: w["forSale"], lots: d.items)
                    }
                    if let v = d.versions { VersionsTable(versions: v, words: w) }
                    BesideView(make: d.make, slug: d.makeSlug, model: d.model, beside: d.beside, words: w)
                } else {
                    ShowroomWait(asked: model, words: w) { await load() }
                }
            }
        }
        .refreshing { await load() }
        .task { if model.value == nil { await load() } }
    }

    private func load() async { model = await .by(model) { try await app.api.showroomModel(make, slug) } }
}

// MARK: its parts

/// A showroom page: its title bar, then its parts down the page.
private struct ShowroomPage<Parts: View>: View {
    let title: String
    @ViewBuilder let parts: () -> Parts

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 34) { parts() }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// A make or model on its way, or one there's nothing of.
private struct ShowroomWait<Value>: View {
    @Environment(Navigator.self) private var nav
    let asked: Asked<Value>
    let words: ShowroomWords
    let retry: () async -> Void

    var body: some View {
        switch asked {
        case .missing: EmptyBox(title: words["missing"], sub: "") { PillButton(title: words["missingBack"]) { nav.go(.showroom) } }
        case .failed: CantReach { Task { await retry() } }
        case .loading, .ready: LoadingView()
        }
    }
}

private struct ShowroomTitle: View {
    let text: String
    var body: some View { WholeWords("\(text).", .d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader) }
}

private struct ShowroomHead: View {
    let title: String
    let lede: String
    let here: String

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ScreenHead(title: "\(title).", sub: lede)
            WholeWords(here, .title).foregroundStyle(Palette.ink).accessibilityIdentifier("showroom-count")
        }
    }
}

/// Listings under a heading, as they are in any search.
private struct ShowroomLots: View {
    let title: String
    let lots: [CardLot]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ShowroomTitle(text: title)
            CardGrid(rows: 26) {
                ForEach(lots) { lot in NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot) }.buttonStyle(PressStyle()) }
            }
        }
    }
}

/// A model on its make's page: a picture of one here (or our own drawing), what's here, and what it starts from.
private struct ModelTile: View {
    @Environment(AppModel.self) private var app
    let model: ShowroomModel
    let at: Int
    let words: ShowroomWords

    private static let colours = ["tangerine", "sky", "lime", "sun", "mint", "coral", "lilac", "berry"]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Color.clear.aspectRatio(1.5, contentMode: .fit)
                .overlay {
                    if model.pictureURL != nil {
                        RemotePhoto(url: model.pictureURL, placeholder: Palette.panel)
                    } else {
                        Palette.backdrop(Self.colours[at % Self.colours.count]).overlay(alignment: .bottom) {
                            CarArt(type: app.words.sell?.kindArt[model.kind ?? ""] ?? "car").padding(.horizontal, 14).padding(.bottom, 10)
                        }
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                WholeWords(model.model, .title).foregroundStyle(Palette.ink)
                Text(words.here(new: model.new, demo: model.demo)).font(Txt.small).foregroundStyle(Palette.muted)
                if let from = words.from(hereFrom: model.hereFrom, from: model.from, state: model.state) { Text(from).font(Txt.label).foregroundStyle(Palette.ink) }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A model's versions side by side: what each costs to drive away, then what a data company says about it. In a table where it
/// fits; on a phone each fact's name is over its line and stays in sight, and the lines go on past the edge together.
private struct VersionsTable: View {
    @Environment(AppModel.self) private var app
    @Environment(\.appWindow) private var window
    @Environment(\.dynamicTypeSize) private var size
    let versions: NewCarVersions
    let words: ShowroomWords

    /// How wide a column is at least: what each line is, or a version.
    private var least: CGFloat { 150 * size.reach }

    var body: some View {
        let rows = words.rows(versions)
        if !rows.isEmpty {
            let n = CGFloat(versions.rows.count)
            let room = window.pane - (window.margin(.full) + Metrics.gutter) * 2
            let beside = room >= least + least * n
            let one = beside ? min(300, floor((room - least) / n)) : least
            VStack(alignment: .leading, spacing: 14) {
                ShowroomTitle(text: words["versions"])
                ScrollView(.horizontal, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 0) {
                        names(beside, one).background(Palette.panel)
                        ForEach(rows) { r in
                            Divider()
                            row(r, beside, one)
                        }
                    }
                }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Palette.line, lineWidth: 1))
                Text(words.note(versions, place: versions.state.flatMap { app.words.search?.stateNames[$0] })).font(Txt.small).foregroundStyle(Palette.muted)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("showroom-versions")
        }
    }

    private func names(_ beside: Bool, _ one: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 0) {
            if beside { Text(words["version"]).font(Txt.label).foregroundStyle(Palette.ink).padding(.horizontal, 14).frame(width: least, alignment: .leading) }
            ForEach(versions.rows.indices, id: \.self) { i in
                WholeWords(versions.rows[i].name, .strong).foregroundStyle(Palette.ink).padding(.horizontal, 14).frame(width: one, alignment: .leading)
            }
        }
        .padding(.vertical, 14)
    }

    private func row(_ r: ShowroomWords.Row, _ beside: Bool, _ one: CGFloat) -> some View {
        let price = r.key == "price"
        return VStack(alignment: .leading, spacing: 3) {
            // its name stays where it is while the line under it goes along
            if !beside {
                Text(r.label).font(Txt.jakarta("SemiBold", 13, .footnote)).foregroundStyle(Palette.muted).padding(.horizontal, 14)
                    .visualEffect { text, geo in text.offset(x: geo.bounds(of: .scrollView(axis: .horizontal))?.minX ?? 0) }
            }
            HStack(alignment: .top, spacing: 0) {
                if beside { Text(r.label).font(Txt.label).foregroundStyle(Palette.ink2).padding(.horizontal, 14).frame(width: least, alignment: .leading) }
                ForEach(r.cells.indices, id: \.self) { i in
                    Text(r.cells[i] ?? "–").font(price ? Txt.title : Txt.muted).foregroundStyle(Palette.ink).padding(.horizontal, 14).frame(width: one, alignment: .leading)
                }
            }
        }
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }
}

/// Beside a make's or model's new cars: who our team has checked is authorised to sell it, what there is to read about it, and
/// used ones.
private struct BesideView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let make: String
    let slug: String
    let model: String?
    let beside: ShowroomBeside
    let words: ShowroomWords

    var body: some View {
        if !beside.dealers.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                ShowroomTitle(text: words.fill("dealers", ["make": make]))
                Text(words.fill("dealersNote", ["make": make])).font(Txt.muted).foregroundStyle(Palette.muted)
                CardGrid(min: 280, gap: 12) { ForEach(beside.dealers) { d in NavigationLink(value: Route.store(slug: d.slug, cat: nil, q: nil)) { DealerRow(dealer: d) }.buttonStyle(PressStyle()) } }
                // every one of them is in the website's dealer directory
                if beside.dealersTotal > beside.dealers.count {
                    link("\(words.fill("dealersAll", ["make": make])) ›") { openURL(app.web("/dealers/make/\(slug)")) }
                }
            }
        }
        if !beside.articles.isEmpty, let about = app.words.reading?.about {
            VStack(alignment: .leading, spacing: 14) {
                SectionHead(title: "\(about["title"]).", more: "\(about["all"]) ›", to: .readingList(section: "reviews", make: slug))
                ReadingRows(cards: beside.articles)
            }
        }
        if beside.used > 0 {
            let name = [make, model].compactMap { $0 }.joined(separator: " ")
            let query = SearchQuery.write(["cat": "cars", "make": make, "model": model ?? "", "cond": "used"], keys: ["cat", "make", "model", "cond"])
            link("\(words.fill("used", ["name": name])) (\(Words.count(beside.used))) ›") { nav.go(.results(query: query, title: name)) }
                .accessibilityIdentifier("showroom-used")
        }
    }

    private func link(_ title: String, open: @escaping () -> Void) -> some View {
        Button(title, action: open).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).multilineTextAlignment(.leading).frame(minHeight: 40)
    }
}

/// A business authorised to sell the make: its logo, or its first letter in its own colour, its name and where it is.
private struct DealerRow: View {
    let dealer: ShowroomDealer

    var body: some View {
        HStack(spacing: 14) {
            logo
            VStack(alignment: .leading, spacing: 2) {
                WholeWords(dealer.name, .strong).foregroundStyle(Palette.ink)
                if !dealer.place.isEmpty { Text(dealer.place).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }
        .padding(14)
        .filled(Palette.panel, radius: Metrics.soft)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("showroom-dealer-\(dealer.slug)")
    }

    private var logo: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        return Group {
            if dealer.logoURL != nil {
                Picture(url: dealer.logoURL, colour: .white).clipShape(shape)
            } else {
                Text(String(dealer.name.prefix(1)).uppercased()).font(Txt.h).foregroundStyle(storeInk(dealer.colour))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .filled(storeFill(dealer.colour), radius: 14)
                    .nightEdge(radius: 14)
            }
        }
        .frame(width: 48, height: 48)
        .accessibilityHidden(true)
    }
}
