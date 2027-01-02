import SwiftUI
import TyrebiterKit

// Reviews & advice, the reference site's way (migration 168; register section 122): car reviews, news and features, and
// advice on buying and selling. The words are the website's (shared.json "words.reading"); a piece is drawn from its blocks,
// never as markup, so nothing in one can run.

/// What a page asked the API for: still on its way, here, gone, or not to be had just now.
enum Asked<Value> {
    case loading, ready(Value), missing, failed

    var value: Value? { if case let .ready(v) = self { v } else { nil } }

    /// Asks for it; what's on screen stays when asking again fails.
    @MainActor
    static func by(_ now: Asked, _ ask: @MainActor () async throws -> Value) async -> Asked {
        do { return .ready(try await ask()) } catch APIError.notFound { return .missing } catch { return now.value == nil ? .failed : now }
    }
}

/// The newest pieces for Discover's row, asked for once there's something to read; none when they can't be had.
@MainActor
@Observable
final class LatestReading {
    private(set) var items: [ArticleCard] = []

    func load(_ api: TyrebiterAPI, on: Bool) async {
        guard on else { items = []; return }
        if let home = try? await api.articles() { items = home.latest() }
    }
}

/// A piece's picture, or one of our own drawings on one of our colours when it has none (`small`: in the middle of it).
private struct ReadingPicture: View {
    @Environment(AppModel.self) private var app
    let card: ArticleCard
    var small = false

    var body: some View {
        if let p = card.picture {
            RemotePhoto(url: p.url, placeholder: Palette.panel).clipped()
        } else {
            let art = app.words.reading?.art(card.id)
            Palette.backdrop(art?.colour).overlay {
                GeometryReader { geo in
                    CarArt(type: art?.drawing)
                        .frame(width: geo.size.width * (small ? 0.82 : 0.76))
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: small ? .center : .bottom)
                        .padding(.bottom, small ? 0 : 10)
                }
            }
        }
    }
}

/// A piece on a card: its picture, its title, what it's about, and who wrote it or how long it takes to read. One somebody
/// paid for says so over its title.
struct ReadingCard: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    let card: ArticleCard

    var body: some View {
        let line = (app.words.reading?.line(card) ?? "").loose(big)
        VStack(alignment: .leading, spacing: 12) {
            Color.clear.aspectRatio(1.6, contentMode: .fit)
                .overlay { ReadingPicture(card: card) }
                .clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                if card.paidBy != nil { TagView(label: line, colour: Palette.sun) }
                Text(card.title).font(Txt.jakarta("ExtraBold", 19, .headline)).foregroundStyle(Palette.ink).lines(3)
                if let s = card.standfirst, !s.isEmpty { Text(s).font(Txt.muted).foregroundStyle(Palette.ink2).lines(3) }
                if card.paidBy == nil { Text(line).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            .multilineTextAlignment(.leading)
            // (as tall as its words: sharing the card's height with the picture, the words were what gave way)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("article-\(card.id)")
    }
}

/// A piece on a line: a small picture beside its title, for guides and what to read next.
struct ReadingRow: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    let card: ArticleCard

    var body: some View {
        let line = (app.words.reading?.line(card) ?? "").loose(big)
        Beside(gap: 16) {
            Color.clear.frame(width: 112, height: 83)
                .overlay { ReadingPicture(card: card, small: true) }
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                if card.paidBy != nil { TagView(label: line, colour: Palette.sun) }
                Text(card.title).font(Txt.jakarta("Bold", 17, .body)).foregroundStyle(Palette.ink).lines(3)
                if card.paidBy == nil { Text(line).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("article-\(card.id)")
    }
}

/// Pieces on lines, each opened with a tap.
struct ReadingRows: View {
    let cards: [ArticleCard]
    var most = Int.max

    var body: some View {
        CardGrid(min: 330, gap: 28, rows: 18, most: most) {
            ForEach(cards) { c in NavigationLink(value: c.route) { ReadingRow(card: c) }.buttonStyle(PressStyle()) }
        }
    }
}

/// The search over every Reviews & advice page.
private struct ReadingSearch: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @State private var text: String

    init(_ start: String = "") { _text = State(initialValue: start) }

    var body: some View {
        let label = app.words.reading?.page["search"] ?? ""
        HStack(spacing: 10) {
            Glyph(ico: .search).foregroundStyle(Palette.muted)
            TextField(label, text: $text).font(Txt.body).submitLabel(.search).autocorrectionDisabled()
                .onSubmit {
                    let q = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
                    if !q.isEmpty { nav.go(.readingList(section: nil, q: q)) }
                }
                .accessibilityLabel(label)
                .accessibilityIdentifier("reading-search")
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 52)
        .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .fieldEdge()
        .frame(maxWidth: Spread.form.rawValue, alignment: .leading)
    }
}

/// Reviews & advice's front page: each section there's something in, its newest, and the rest a tap away.
struct ReadingView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.appWindow) private var window
    @State private var home: Asked<ArticlesHome> = .loading

    var body: some View {
        ScrollView {
            if let w = app.words.reading {
                VStack(alignment: .leading, spacing: 34) {
                    VStack(alignment: .leading, spacing: 16) {
                        ScreenHead(title: "\(w.page["title"]).", sub: w.page["lede"])
                        ReadingSearch()
                    }
                    .padding(.horizontal, Metrics.gutter)
                    switch home {
                    case .loading: LoadingView()
                    case .failed, .missing: CantReach { Task { await load() } }.padding(.horizontal, Metrics.gutter)
                    case let .ready(h):
                        if h.sections.isEmpty { EmptyBox(title: w.page["empty"], sub: "").padding(.horizontal, Metrics.gutter) }
                        ForEach(h.sections) { part($0, w) }
                    }
                }
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(app.words.reading?.page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task { if home.value == nil { await load() } }
    }

    private func load() async { home = await .by(home) { try await app.api.articles() } }

    @ViewBuilder
    private func part(_ s: ArticlesHome.Section, _ w: ReadingWords) -> some View {
        if let section = w.section(s.section) {
            VStack(alignment: .leading, spacing: 14) {
                SectionHead(title: "\(section.title).", more: s.count > s.items.count ? "\(w.all(s.count)) ›" : nil, to: .readingList(section: s.section))
                    .padding(.horizontal, Metrics.gutter)
                // guides are read one after another; the rest go along the page with their pictures
                if section.advice {
                    ReadingRows(cards: s.items, most: 2).padding(.horizontal, Metrics.gutter)
                } else if s.items.count == 1, !window.side, let only = s.items.first {
                    // one on its own has the width of a phone to itself
                    NavigationLink(value: only.route) { ReadingCard(card: only) }.buttonStyle(PressStyle()).padding(.horizontal, Metrics.gutter)
                } else {
                    ReadingShelf(cards: s.items)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("reading-\(s.section)")
        }
    }
}

/// Pieces along the page, with their pictures.
struct ReadingShelf: View {
    let cards: [ArticleCard]

    var body: some View {
        Shelf(cards, gap: 16, each: 280, arrows: 66) { c in
            NavigationLink(value: c.route) { ReadingCard(card: c).frame(width: 280) }.buttonStyle(PressStyle())
        }
    }
}

/// A section of Reviews & advice, or what a search found across all of it: reviews, news and features newest first, narrowed
/// by the make and model they're about; advice gathered under what people are up to.
struct ReadingListView: View {
    @Environment(AppModel.self) private var app
    let section: String?
    let q: String?
    @State private var make: String
    @State private var model: String
    @State private var page = 1
    @State private var list: Asked<ArticleListing> = .loading
    /// The makes stay to choose from while the next answer's on its way.
    @State private var makes: [ArticleListing.Make] = []

    init(section: String?, q: String?, make: String?, model: String?) {
        self.section = section
        self.q = q
        _make = State(initialValue: make ?? "")
        _model = State(initialValue: model ?? "")
    }

    private struct Ask: Equatable {
        var make: String
        var model: String
        var page: Int
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                if let w = app.words.reading {
                    let s = w.section(section)
                    VStack(alignment: .leading, spacing: 24) {
                        ScreenHead(title: "\(title(w, s)).", sub: s?.lede).id("top")
                        ReadingSearch(q ?? "")
                        if !makes.isEmpty, s?.advice != true { filter(w) }
                        found(w, s)
                    }
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.vertical, 20)
                }
            }
            // the next page starts at its top
            .onChange(of: page) { reader.scrollTo("top", anchor: .top) }
        }
        .background(Palette.bg)
        .navigationTitle(app.words.reading.map { $0.section(section)?.title ?? $0.page["title"] } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task(id: Ask(make: make, model: model, page: page)) { await load() }
    }

    private func title(_ w: ReadingWords, _ s: ReadingWords.Section?) -> String {
        if let s { return s.title }
        guard let q, !q.isEmpty else { return w.page["search"] }
        return Words.fill(w.page["searchFor"], ["q": q])
    }

    private func load() async {
        let got = await Asked.by(list) { try await app.api.articleList(section: section, q: q, make: make.isEmpty ? nil : make, model: model.isEmpty ? nil : model, page: page) }
        if Task.isCancelled { return }
        list = got
        if let m = got.value?.makes, !m.isEmpty { makes = m }
    }

    private func filter(_ w: ReadingWords) -> some View {
        let models = makes.first { $0.slug == make }?.models ?? []
        let every = [FilterOption(value: "", label: w.page["allMakes"])] + makes.map { FilterOption(value: $0.slug, label: "\($0.make) (\($0.n))") }
        let all = [FilterOption(value: "", label: w.page["allModels"])] + models.map { FilterOption(value: $0.slug, label: "\($0.model) (\($0.n))") }
        return VStack(alignment: .leading, spacing: 10) {
            Beside(gap: 12) {
                SelectBox(label: w.page["make"], options: every, selected: make) { v in
                    make = v
                    model = ""
                    page = 1
                }
                .accessibilityIdentifier("reading-make")
                // a make first
                SelectBox(label: w.page["model"], options: all, selected: model) { v in
                    model = v
                    page = 1
                }
                .disabled(models.isEmpty)
                .accessibilityIdentifier("reading-model")
            }
            if !make.isEmpty {
                Button(w.page["clear"]) {
                    make = ""
                    model = ""
                    page = 1
                }
                .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 40)
            }
        }
        .frame(maxWidth: Spread.form.rawValue, alignment: .leading)
    }

    @ViewBuilder
    private func found(_ w: ReadingWords, _ s: ReadingWords.Section?) -> some View {
        switch list {
        case .loading: LoadingView()
        case .failed: CantReach { Task { await load() } }
        case .missing: EmptyBox(title: w.page["empty"], sub: "")
        case let .ready(l):
            let narrowed = !(q ?? "").isEmpty || !make.isEmpty
            if narrowed { Text(w.count(l.total)).font(Txt.muted).foregroundStyle(Palette.muted).accessibilityIdentifier("reading-count") }
            if l.items.isEmpty {
                EmptyBox(title: narrowed ? w.page["none"] : w.page["empty"], sub: narrowed ? w.page["noneLine"] : "")
            } else if let s, s.advice {
                let groups = l.groups(w, section: s.key)
                ForEach(groups.indices, id: \.self) { i in
                    VStack(alignment: .leading, spacing: 14) {
                        if let name = groups[i].name { WholeWords("\(name).", .h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader) }
                        ReadingRows(cards: groups[i].items)
                    }
                }
            } else {
                CardGrid(min: 270, gap: 24, rows: 30) {
                    ForEach(l.items) { c in NavigationLink(value: c.route) { ReadingCard(card: c) }.buttonStyle(PressStyle()) }
                }
            }
            if l.pages > 1 { turn(w, l) }
        }
    }

    private func turn(_ w: ReadingWords, _ l: ArticleListing) -> some View {
        Beside(gap: 12) {
            if l.page > 1 { PillButton(title: w.page["previous"], kind: .soft) { page = l.page - 1 } }
            Text(Words.fill(w.page["pageOf"], ["page": "\(l.page)", "pages": "\(l.pages)"])).font(Txt.muted).foregroundStyle(Palette.muted)
            if l.page < l.pages { PillButton(title: w.page["next"], kind: .soft) { page = l.page + 1 } }
        }
        .frame(maxWidth: .infinity)
    }
}

/// One piece: who wrote it and when, whose it is when a publisher gave it to us, and, before anything it says, whether somebody
/// paid for it or lent us what it's about. Then the piece, what's for sale here of the car it's about, and what to read next.
struct ArticleView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let section: String
    let slug: String
    @State private var article: Asked<Article> = .loading

    var body: some View {
        let w = app.words.reading
        ScrollView {
            switch article {
            case .loading: LoadingView()
            case .failed: CantReach { Task { await load() } }.padding(Metrics.gutter)
            case .missing:
                EmptyBox(title: w?.article["gone"] ?? "", sub: "") { PillButton(title: w?.page["title"] ?? "") { nav.go(.reading) } }.padding(Metrics.gutter)
            case let .ready(a):
                if let w { ArticleBody(article: a, words: w).padding(.horizontal, Metrics.gutter).padding(.vertical, 20) }
            }
        }
        .background(Palette.bg)
        .navigationTitle(w.map { $0.section(article.value?.card.section ?? section)?.title ?? $0.page["title"] } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        // a link to one of our own pages opens here; any other in the browser
        .environment(\.openURL, nav.opensInApp)
        .refreshing { await load() }
        .task { if article.value == nil { await load() } }
    }

    private func load() async { article = await .by(article) { try await app.api.article(slug) } }
}

/// A piece as it's drawn.
private struct ArticleBody: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let article: Article
    let words: ReadingWords

    var body: some View {
        let card = article.card, advice = words.section(card.section)?.advice == true
        VStack(alignment: .leading, spacing: 18) {
            WholeWords(card.title, .d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let s = card.standfirst, !s.isEmpty { Text(s).font(Txt.jakarta("Medium", 18, .body)).lineSpacing(4).foregroundStyle(Palette.ink2) }
            VStack(alignment: .leading, spacing: 2) {
                let by = words.byline(article)
                if !by.isEmpty { WholeWords(by, .strong).foregroundStyle(Palette.ink) }
                Text(words.under(card)).font(Txt.small).foregroundStyle(Palette.muted)
            }
            says(card)
            if let p = card.picture { PictureBlock(picture: p, caption: words.caption(p)) }
            ForEach(article.body.indices, id: \.self) { i in BlockView(block: article.body[i], words: words) }
            if advice { Text(words.article["general"]).font(Txt.small).foregroundStyle(Palette.muted) }
            if let car = card.car { about(card, car) }
            if !article.related.isEmpty {
                VStack(alignment: .leading, spacing: 16) {
                    WholeWords("\(words.article["more"]).", .d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    ForEach(article.related) { c in NavigationLink(value: c.route) { ReadingRow(card: c) }.buttonStyle(PressStyle()) }
                }
                .padding(.top, 18)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// What has to be known before reading it: who paid, who lent us what it's about, and whose it is.
    @ViewBuilder
    private func says(_ card: ArticleCard) -> some View {
        if let by = card.paidBy { sun(Words.fill(words.article["paid"], ["by": by])) }
        if let by = article.lentBy { sun(Words.fill(words.article["lent"], ["by": by])) }
        if let publisher = card.publisher {
            VStack(alignment: .leading, spacing: 6) {
                Text(Words.fill(words.article["published"], ["publisher": publisher])).font(Txt.body).foregroundStyle(Palette.ink)
                if let url = article.theirs {
                    Button("\(words.article["readThere"]) ›") { openURL(url) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 36)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .filled(Palette.panel, radius: 18)
        }
    }

    private func sun(_ text: String) -> some View {
        WholeWords(text, .strong).foregroundStyle(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .filled(Palette.sun, radius: 18)
    }

    /// What's for sale here of the car it's about, and its page in the showroom.
    private func about(_ card: ArticleCard, _ name: String) -> some View {
        FlowLayout(spacing: 10) {
            let query = SearchQuery.write(["cat": "cars", "make": card.make ?? "", "model": card.model ?? ""], keys: ["cat", "make", "model"])
            PillButton(title: Words.fill(words.article["forSale"], ["name": name]), kind: .soft) { nav.go(.results(query: query, title: name)) }
            if let link = article.showroom {
                PillButton(title: Words.fill(words.article["showroom"], ["name": name]), kind: .soft) { nav.open(link: link) }
            }
        }
    }
}

private struct PictureBlock: View {
    let picture: ArticlePicture
    let caption: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Color.clear.aspectRatio(min(max(picture.shape, 0.6), 3), contentMode: .fit)
                .overlay { RemotePhoto(url: picture.url, placeholder: Palette.panel) }
                .clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
                .accessibilityElement()
                .accessibilityAddTraits(.isImage)
                .accessibilityLabel(picture.alt)
                .accessibilityHidden(picture.alt.isEmpty)
            if !caption.isEmpty { Text(caption).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }
}

/// One block of a piece.
private struct BlockView: View {
    @Environment(AppModel.self) private var app
    let block: ArticleBlock
    let words: ReadingWords

    var body: some View {
        switch block {
        case let .heading(text, level):
            Text(text).font(level == 2 ? Txt.jakarta("ExtraBold", 26, .title) : Txt.jakarta("ExtraBold", 20, .title3)).tracking(level == 2 ? -0.8 : -0.3)
                .foregroundStyle(Palette.ink).padding(.top, level == 2 ? 14 : 6).accessibilityAddTraits(.isHeader)
        case let .paragraph(runs):
            said(runs)
        case let .note(runs):
            said(runs, link: Palette.brightLink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.vertical, 16)
                .filled(Palette.mint, radius: Metrics.soft)
        case let .quote(runs):
            said(runs, size: 19, weight: "SemiBold")
                .padding(.leading, 21)
                .overlay(alignment: .leading) { RoundedRectangle(cornerRadius: 3).fill(Palette.sun).frame(width: 5) }
        case let .list(items, numbered):
            VStack(alignment: .leading, spacing: 8) {
                ForEach(items.indices, id: \.self) { i in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(numbered ? "\(i + 1)." : "•").font(Txt.jakarta("Bold", 17, .body)).foregroundStyle(Palette.ink)
                        said(items[i])
                    }
                }
            }
        case let .picture(p):
            PictureBlock(picture: p, caption: words.caption(p))
        case let .table(head, rows):
            TableBlock(head: head, rows: rows)
        case let .video(id, title):
            if let id = app.words.video?.id(id) {
                VideoPage(id: id, title: title).aspectRatio(16 / 9, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
            }
        case .unknown:
            EmptyView()
        }
    }

    /// Words with their bold, their leaning and their links (one to our own pages made a full address, which opens here).
    private func said(_ runs: [ArticleRun], link: Color = Palette.blue, size: CGFloat = 17, weight: String = "Medium") -> some View {
        var out = AttributedString()
        for r in runs {
            var a = AttributedString(r.text)
            var font = Txt.jakarta(r.bold ? "Bold" : r.href == nil ? weight : "SemiBold", size, .body)
            if r.italic { font = font.italic() }
            a.font = font
            if let href = r.href {
                a.link = href.hasPrefix("/") ? app.web(href) : URL(string: href)
                a.underlineStyle = Text.LineStyle.single
            }
            out += a
        }
        return Text(out).lineSpacing(6).foregroundStyle(Palette.ink).tint(link).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
    }
}

/// A table, its columns sharing the page's width, or going on past its edge when there isn't room.
private struct TableBlock: View {
    @Environment(\.appWindow) private var window
    @Environment(\.dynamicTypeSize) private var size
    let head: [String]
    let rows: [[String]]

    var body: some View {
        let room = window.pane - (window.margin(.page) + Metrics.gutter) * 2
        // (going on past the edge, so there's room for a column to grow as much as its words do)
        let one = max(132 * min(max(size.times, 1), 2.4), floor(room / CGFloat(max(1, head.count))))
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                line(head, one, .tile).background(Palette.panel)
                ForEach(rows.indices, id: \.self) { i in
                    Divider()
                    line(rows[i], one, .muted)
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    private func line(_ cells: [String], _ one: CGFloat, _ face: Txt.Face) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(cells.indices, id: \.self) { i in
                WholeWords(cells[i], face).foregroundStyle(Palette.ink).padding(.horizontal, 14).padding(.vertical, 12).frame(width: one, alignment: .leading)
            }
        }
    }
}
