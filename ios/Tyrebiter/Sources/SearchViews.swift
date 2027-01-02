import SwiftUI
import TyrebiterKit

/// Search: type what you're after and pick from the suggestions as you go (the website's search bar: a search, a make
/// or model, a category, a state or a store, with what's live in each), or start from one of the tries.
struct SearchView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @State private var text = ""
    @State private var suggestions: [Suggestion] = []
    @State private var photo = false
    @FocusState private var focused: Bool
    @Environment(\.bigWords) private var big

    var body: some View {
        List {
            Section {
                HStack(spacing: 10) {
                    Glyph(ico: .search).foregroundStyle(Palette.muted)
                    TextField(big ? "Search" : app.words.search?["placeholder"] ?? "Search", text: $text)
                        .font(Txt.body)
                        .focused($focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .onSubmit(submit)
                    // search with a photo, while the API says it's set up (register section 82)
                    PhotoSearchButton { focused = false; photo = true }
                }
            }
            .listRowBackground(Palette.card)
            if !suggestions.isEmpty {
                Section {
                    ForEach(suggestions) { s in
                        Button { nav.open(link: s.href) } label: { SuggestionRow(suggestion: s) }
                    }
                }
                .listRowBackground(Palette.card)
            } else {
                Section {
                    ForEach(TrySearch.all) { item in
                        NavigationLink(value: item.route) { WholeWords(item.label, .strong).foregroundStyle(Palette.blue) }
                    }
                } header: {
                    Text("Try").font(Txt.eyebrow)
                }
                .listRowBackground(Palette.card)
            }
        }
        .listStyle(.insetGrouped)
        // the list in our own greys, day and night
        .scrollContentBackground(.hidden)
        .background { Palette.panel.ignoresSafeArea() }
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { focused = true }
        .photoSearch(isPresented: $photo)
        .task(id: text) {
            // a moment's pause while they type, then what matches (the edge keeps each answer 30 seconds)
            let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard typed.count >= 2 else { suggestions = []; return }
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled, let found = try? await app.api.suggest(String(typed.prefix(80))) else { return }
            if !Task.isCancelled { suggestions = found }
        }
    }

    private func submit() {
        let words = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        guard !words.isEmpty else { return }
        nav.go(.results(query: "q=\(TyrebiterAPI.enc(words))", title: words))
    }
}

/// A suggestion: what it is, its kind ("Make", "Store"), and what's live.
struct SuggestionRow: View {
    let suggestion: Suggestion

    var body: some View {
        HStack(spacing: 12) {
            Glyph(ico: suggestion.kind == "store" ? .tag : .search, size: 18).foregroundStyle(Palette.muted)
            VStack(alignment: .leading, spacing: 2) {
                WholeWords(suggestion.label, .strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                if let sub = suggestion.sub, !sub.isEmpty { Text(sub).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            Spacer(minLength: 8)
            if let n = suggestion.count { Text(Words.count(n)).font(Txt.small).foregroundStyle(Palette.muted).monospacedDigit() }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// Search results, a page at a time (48 a page, like the website), with the search the way the website shows it: its
/// heading, the categories with what's in each, the filters chosen as chips, the order, the filters, and saving it.
@MainActor
@Observable
final class ResultsModel {
    enum State { case loading, ready, failed }
    var state: State = .loading
    var lots: [CardLot] = []
    var hasMore = false
    /// The search: the filters as the API read them (cleaned), the counts beside every filter, the heading and chips.
    var filters: [String: String] = [:]
    var facets: Facets?
    var heading: String?
    var chips: [FilterOption] = []
    /// Saving it: busy, saved (this search), or what went wrong.
    var saving = false
    var savedFor: [String: String]?
    var saveError: String?
    private var page = 0
    private var busy = false
    private var asked = 0
    /// One of the member's saved searches, opened (migration 153): when they looked before, how many are new since, and what
    /// it searches for. In another order it's the same search; changed, it isn't any more.
    private var seen: SavedSeen?
    private var seenOf: [String: String] = [:]
    var saved: SavedSeen? { seen != nil && seenOf == Self.unordered(filters) ? seen : nil }

    private static func unordered(_ f: [String: String]) -> [String: String] { f.filter { $0.key != "sort" } }

    /// Its results are here, so they've looked at it: once, however often this screen comes back.
    func look(_ api: TyrebiterAPI, _ id: String) async {
        guard seen == nil, state == .ready else { return }
        let of = Self.unordered(filters)
        // one deleted since, or that couldn't be reached: the results are the same without it
        guard let look = try? await api.savedSearchSeen(id) else { return }
        seen = look
        seenOf = of
    }

    /// A new search from its first page (a filter changed, or the order).
    func start(_ api: TyrebiterAPI, _ f: [String: String], keys: [String]) async {
        asked += 1
        let mine = asked
        filters = f
        if lots.isEmpty { state = .loading }
        do {
            let next = try await api.search(SearchQuery.write(f, keys: keys), page: 1)
            guard mine == asked else { return }
            take(next, replacing: true)
        } catch {
            guard mine == asked else { return }
            if lots.isEmpty { state = .failed }
        }
    }

    func more(_ api: TyrebiterAPI, keys: [String]) async {
        guard !busy, hasMore else { return }
        busy = true
        defer { busy = false }
        let mine = asked
        if let next = try? await api.search(SearchQuery.write(filters, keys: keys), page: page + 1), mine == asked {
            take(next, replacing: false)
        }
    }

    private func take(_ next: SearchPage, replacing: Bool) {
        if replacing {
            lots = next.lots
        } else {
            let seen = Set(lots.map(\.id))
            lots += next.lots.filter { !seen.contains($0.id) }
        }
        page = next.page
        hasMore = next.hasMore
        filters = next.filters
        facets = next.facets ?? facets
        heading = next.heading
        chips = next.chips
        state = .ready
    }

    /// Saved for an alert when something new matches.
    func save(_ api: TyrebiterAPI, label: String) async {
        saving = true
        saveError = nil
        defer { saving = false }
        do {
            try await api.saveSearch(filters, label: label)
            savedFor = filters
            TyrebiterShortcuts.updateAppShortcutParameters()   // Siri knows them by name
        } catch {
            saveError = (error as? APIFailure)?.message ?? APIFailure.offline.message
        }
    }
}

struct ResultsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member
    @Environment(\.appWindow) private var window
    let query: String
    let title: String
    @State private var model = ResultsModel()
    @State private var filtering = false
    /// how wide the results are, for how many cards a row holds (where the ads go among them)
    @State private var width: CGFloat = 0
    /// which of the ads each spot shows, so a search doesn't always show the same one (the website's roll)
    @State private var adRoll = Int.random(in: 0..<1000)
    /// searching with another photo
    @State private var photo = false

    private var words: SearchWords? { app.words.search }
    private var keys: [String] { words?.keys ?? [] }
    /// With room for two columns the filters stay down the left, and each change shows in the results beside them.
    private var beside: Bool { window.two && words != nil }
    /// The narrowest a card gets: one across a phone, or as many as fit.
    private var card: CGFloat { window.side ? Layouts.card : 300 }

    /// The photo search these results came from, while they're still its search (a change in Refine and it's gone).
    private var photoNote: PhotoNote? {
        guard let note = app.photoNote, note.query == query, note.found.f == model.filters else { return nil }
        return note
    }

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            if beside, let words { filterColumn(words) }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    head
                    switch model.state {
                    case .loading:
                        LoadingView()
                    case .failed:
                        CantReach { Task { await model.start(app.api, model.filters, keys: keys) } }.padding(.horizontal, Metrics.gutter)
                    case .ready:
                        if model.lots.isEmpty {
                            EmptyBox(title: words?["none"] ?? "", sub: words?["noneLine"] ?? "").padding(.horizontal, Metrics.gutter)
                        } else {
                            results
                        }
                    }
                }
                .padding(.vertical, 8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background {
                GeometryReader { geo in
                    Color.clear.onChange(of: geo.size.width, initial: true) { _, w in width = w }
                }
            }
            .refreshing { await model.start(app.api, model.filters, keys: keys) }
        }
        .task(id: member.signedIn) { await app.loadAds(); await app.loadAdsMine(signedIn: member.signedIn) }
        .background(Palette.bg)
        .navigationTitle(model.heading ?? title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if model.lots.isEmpty, model.state != .ready { await model.start(app.api, SearchQuery.read(query, keys: keys), keys: keys) }
        }
        // one of their saved searches (migration 153): once its results are here, they've looked at it
        .task(id: member.signedIn && model.state == .ready) {
            if member.signedIn, model.state == .ready, let id = SavedSearch.id(in: query) { await model.look(app.api, id) }
        }
        .sheet(isPresented: $filtering) {
            if let words {
                FilterSheet(words: words, categories: app.shared.categories, kinds: app.words.sell?.kinds ?? [:], filters: model.filters, facets: model.facets,
                            total: model.facets?.total) { f in
                    Task { await model.start(app.api, f, keys: keys) }
                } close: { filtering = false }
            }
        }
        .photoSearch(isPresented: $photo)
    }

    private func search(_ f: [String: String]) { Task { await model.start(app.api, f, keys: keys) } }

    /// The filters beside the results: the sheet's own groups, scrolled on their own, with nothing to open or close.
    private func filterColumn(_ words: SearchWords) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Ends {
                    WholeWords(words["title"], .h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                } second: {
                    if model.filters.keys.contains(where: { $0 != "sort" }) {
                        Button(words["clear"]) { search(model.filters["sort"].map { ["sort": $0] } ?? [:]) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    }
                }
                .frame(minHeight: 40)
                FilterGroups(words: words, categories: app.shared.categories, kinds: app.words.sell?.kinds ?? [:], filters: model.filters, facets: model.facets) { f in search(f) }
            }
            .padding(.leading, Metrics.gutter)
            .padding(.trailing, Layouts.between - Metrics.gutter)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .frame(width: Layouts.filters + Metrics.gutter)
    }

    /// A run of the listings, or an ad among them.
    private struct Piece: Identifiable {
        enum Kind { case lots(Range<Int>), ad(FeedAdSlot, AdBanner) }
        let id: String
        let kind: Kind
        let last: Bool
    }

    /// The listings in runs, with the ads among them where the website puts them (AdLines.feedSlots: the search spot's
    /// banner after the 4th and the 10th, a native ad after the 7th; on whole rows on an iPad), each only when there's one
    /// to show (ads in the apps, migration 121).
    private var pieces: [Piece] {
        let count = model.lots.count
        let cols = AppWindow.across(width - 2 * Metrics.gutter, min: card)
        var ads: [(FeedAdSlot, AdBanner)] = []
        if let words = app.shared.words.ads, let data = app.ads {
            let ctx = AdLines.searchContext(model.filters)
            for slot in AdLines.feedSlots(count: count, cols: cols) {
                if let banner = AdLines.pick(slot.spot, data: data, words: words, now: app.now(), n: slot.n + adRoll, ctx: ctx, mine: app.adsMine) { ads.append((slot, banner)) }
            }
        }
        var out: [Piece] = []
        var from = 0
        for (slot, banner) in ads {
            out.append(Piece(id: "lots-\(from)", kind: .lots(from..<slot.after), last: false))
            out.append(Piece(id: "ad-\(slot.spot)-\(slot.n)", kind: .ad(slot, banner), last: false))
            from = slot.after
        }
        out.append(Piece(id: "lots-\(from)", kind: .lots(from..<count), last: true))
        return out
    }

    @ViewBuilder
    private var results: some View {
        let ctx = AdLines.searchContext(model.filters)
        ForEach(pieces) { piece in
            switch piece.kind {
            case let .lots(range):
                LazyVGrid(columns: [GridItem(.adaptive(minimum: card), spacing: 18, alignment: .top)], spacing: 28) {
                    ForEach(model.lots[range]) { lot in
                        NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot, mark: mark(lot)) }
                            .buttonStyle(PressStyle())
                    }
                    if piece.last && model.hasMore {
                        LoadingView().task { await model.more(app.api, keys: keys) }
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            case let .ad(slot, banner):
                if let words = app.shared.words.ads {
                    Group {
                        if slot.spot == "native" {
                            NativeAdCard(banner: banner, ctx: ctx, words: words)
                        } else {
                            BannerAd(banner: banner, spot: slot.spot, ctx: ctx, words: words)
                        }
                    }
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.vertical, 6)
                }
            }
        }
    }

    /// "New listing" on what went live since they last looked at this saved search.
    private func mark(_ lot: CardLot) -> String? {
        guard let seen = model.saved, SavedSearch.isNew(lot.publishedAt, since: seen.since) else { return nil }
        return app.words.saved?["tag"]
    }

    /// The heading, the categories, the count, the filters and the order, and the chips with saving.
    @ViewBuilder
    private var head: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !beside { categories }
            Beside {
                if beside {
                    count
                    Spacer(minLength: 8)
                } else {
                    Button { filtering = true } label: {
                        HStack(spacing: 6) {
                            Glyph(ico: .filter, size: 18)
                            Text((words?["title"] ?? "Refine") + (model.chips.isEmpty ? "" : " (\(model.chips.count))")).font(Txt.label).lines(1)
                        }
                        .foregroundStyle(Palette.onInk)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 40)
                        .background(Palette.ink, in: Capsule())
                        .fixedSize()
                    }
                    .buttonStyle(PressStyle())
                }
                sortMenu
            }
            .padding(.horizontal, Metrics.gutter)
            if !model.chips.isEmpty || canSave { along(spacing: 8) { chipsRow } }
            if !beside { count.padding(.horizontal, Metrics.gutter) }
            alsoRow
            if let error = model.saveError { NoticeBox(text: error).padding(.horizontal, Metrics.gutter) }
            if let note = photoNote { PhotoNoteBox(note: note) { photo = true } }
            if let seen = model.saved { SavedNoteBox(seen: seen) }
            paidLine
        }
    }

    /// The default order is the only one sellers can pay to be higher in, so its results say so, with how they're ordered in Help
    /// (register section 119): there's nothing to hover on here.
    @ViewBuilder
    private var paidLine: some View {
        if let words, words.paidOrder(model.filters), !model.lots.isEmpty {
            NavigationLink(value: Route.help(anchor: "h-buying")) {
                Text(paidText(words["paid"], how: words["paidHow"])).font(Txt.small).multilineTextAlignment(.leading)
            }
            .buttonStyle(LinkStyle())
            .padding(.horizontal, Metrics.gutter)
        }
    }

    private func paidText(_ line: String, how: String) -> AttributedString {
        var s = AttributedString(line + " ")
        s.foregroundColor = Palette.muted
        var link = AttributedString(how + " ›")
        link.foregroundColor = Palette.blue
        s += link
        return s
    }

    /// "Showing 1,234 results".
    private var count: some View {
        WholeWords(model.facets?.total.map { words?.count($0) ?? "" } ?? (words?["searching"] ?? ""), .strong).foregroundStyle(Palette.ink).monospacedDigit()
    }

    /// Things in a line: swiped along on a phone, or on as many lines as they need in a wide window (a mouse can't swipe).
    @ViewBuilder
    private func along(spacing: CGFloat, @ViewBuilder _ things: () -> some View) -> some View {
        if window.side || big {
            FlowLayout(spacing: spacing) { things() }.padding(.horizontal, Metrics.gutter)
        } else {
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: spacing) { things() }.padding(.horizontal, Metrics.gutter) }
        }
    }

    /// A category to pick at the top of the results: "All" has no key.
    private struct Pill: Identifiable {
        let id: String
        let label: String
        let count: Int?
    }

    /// Every category with what's in it ("All" first), the way the website's results start.
    private var categories: some View {
        let all = [Pill(id: "", label: words?["all"] ?? "All", count: model.facets?.cats.values.reduce(0, +))]
            + app.shared.categories.map { c in Pill(id: c.key, label: c.short.isEmpty ? c.label : c.short, count: model.facets.map { $0.cats[c.key] ?? 0 }) }
        return Shelf(all, gap: 8, each: 130, arrows: -3) { p in
            pill(p.label, count: p.count, on: (model.filters["cat"] ?? "") == p.id) { change(cat: p.id.isEmpty ? nil : p.id) }
        }
    }

    private func pill(_ label: String, count: Int?, on: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 6) {
                Text(label).font(Txt.label)
                if let count { Text(Words.count(count)).font(Txt.small).opacity(0.75).monospacedDigit() }
            }
            .foregroundStyle(on ? Palette.onInk : Palette.ink)
            .padding(.horizontal, 14)
            .frame(minHeight: 38)
            .soft(on ? Palette.ink : nil, in: PillShape())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var sortMenu: some View {
        // "Nearest first" only while the search is near a place (migration 123)
        let sorts = words?.sorts(model.filters["cat"], near: model.filters["near"] != nil) ?? []
        let current = model.filters["sort"] ?? "featured"
        return Menu {
            Picker(words?["sort"] ?? "Order", selection: Binding(get: { current }, set: { v in
                var f = model.filters
                f["sort"] = v == "featured" ? nil : v
                Task { await model.start(app.api, f, keys: keys) }
            })) {
                ForEach(sorts) { Text($0.label).tag($0.value) }
            }
        } label: {
            Text((words?["sort"] ?? "Sort") + ": " + (sorts.first(where: { $0.value == current })?.label ?? "")).font(Txt.label).foregroundStyle(Palette.ink).lines(1).multilineTextAlignment(.leading)
                .padding(.horizontal, 14).padding(.vertical, 6).frame(minHeight: 40)
                .soft(in: PillShape(corner: 20))
        }
        .accessibilityLabel(words?["sort"] ?? "Order")
    }

    /// What goes with the category (migration 155): a motorbike's parts and gear, a boat's parts, a car's parts and stereos.
    @ViewBuilder
    private var alsoRow: some View {
        if let words, case let also = words.alsoSee(model.filters), !also.isEmpty {
            along(spacing: 16) {
                Text(words.also).font(Txt.label).foregroundStyle(Palette.muted).frame(minHeight: 36)
                ForEach(also) { a in
                    NavigationLink(value: Route.results(query: SearchQuery.write(a.filters, keys: keys), title: a.label)) {
                        Text(a.label).font(Txt.label).foregroundStyle(Palette.blue).frame(minHeight: 36)
                    }
                    .buttonStyle(PressStyle())
                }
            }
        }
    }

    /// The filters chosen, each with its ×, and saving the search.
    @ViewBuilder
    private var chipsRow: some View {
        ForEach(model.chips) { chip in
            Button { remove(chip.value) } label: {
                HStack(spacing: 6) {
                    Text(chip.label).font(Txt.label)
                    Glyph(ico: .close, size: 14)
                }
                .foregroundStyle(Palette.ink)
                .padding(.horizontal, 14).frame(minHeight: 36)
                .background(Palette.panel2, in: PillShape())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel("\(words?["remove"] ?? "Remove") \(chip.label)")
        }
        if canSave { saveButton }
    }

    /// Anything to save: a category, words or a filter (never just the order).
    private var canSave: Bool { model.filters.keys.contains { $0 != "sort" && $0 != "view" } }

    private var saveButton: some View {
        let save = words?.save ?? [:]
        let saved = model.savedFor == model.filters || model.saved != nil
        return Button {
            guard member.signedIn else { nav.signIn(then: .results(query: SearchQuery.write(model.filters, keys: keys), title: model.heading ?? title)); return }
            Task { await model.save(app.api, label: model.heading ?? title) }
        } label: {
            Text(saved ? save["saved"] ?? "" : model.saving ? save["saving"] ?? "" : (words?.saveLabel(model.filters) ?? save["save"] ?? ""))
                .font(Txt.label).foregroundStyle(saved ? Palette.muted : .white)
                .padding(.horizontal, 16).frame(minHeight: 36)
                .background(saved ? Palette.panel2 : Palette.blueFill, in: PillShape())
        }
        .buttonStyle(PressStyle())
        .disabled(saved || model.saving)
    }

    private func change(cat: String?) {
        var f = model.filters
        for k in words?.categoryClears ?? [] { f[k] = nil }
        f["cat"] = cat
        search(f)
    }

    private func remove(_ key: String) {
        var f = model.filters
        for k in words?.takes(key) ?? [key] { f[k] = nil }
        search(f)
    }
}

/// The filters, the website's panel as a sheet: what the category shows (filterGroups()), each change searched straight
/// away (the counts follow), then "Show 1,234 listings".
struct FilterSheet: View {
    let words: SearchWords
    /// The categories in Discover's order.
    let categories: [TyrebiterKit.Category]
    /// Each category's kinds, in order (List an item's own list).
    let kinds: [String: [Choice<String>]]
    let filters: [String: String]
    let facets: Facets?
    let total: Int?
    let apply: ([String: String]) -> Void
    let close: () -> Void
    @Environment(\.bigWords) private var big

    private var narrowed: Bool { filters.keys.contains { $0 != "sort" } }
    private var clear: some View { Button(words["clear"]) { apply(filters["sort"].map { ["sort": $0] } ?? [:]) } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if big && narrowed { clear.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()) }
                    FilterGroups(words: words, categories: categories, kinds: kinds, filters: filters, facets: facets, apply: apply)
                }
                .padding(Metrics.gutter)
            }
            .background(Palette.bg)
            .navigationTitle(words["title"])
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", action: close) }
                // (beside big words there's no room for what the sheet is: it's at the top of the filters then)
                if narrowed && !big { ToolbarItem(placement: .destructiveAction) { clear } }
            }
            .safeAreaInset(edge: .bottom) {
                PillButton(title: words.show(total), wide: true, action: close)
                    .padding(.horizontal, Metrics.gutter).padding(.vertical, 10)
                    .background(.bar)
            }
        }
        .sheetPage(.tall)
        .presentationDetents([.large])
    }
}

/// The filters themselves, a group at a time: in the sheet, or down the side of a wide window's results.
struct FilterGroups: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(DeliverTo.self) private var deliverTo
    let words: SearchWords
    let categories: [TyrebiterKit.Category]
    let kinds: [String: [Choice<String>]]
    let filters: [String: String]
    let facets: Facets?
    let apply: ([String: String]) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            ForEach(words.groups(filters["cat"]), id: \.self) { group($0, filters) }
        }
    }

    /// Next year, then back the span the website offers.
    private var years: [FilterOption] {
        words.years(Calendar(identifier: .gregorian).component(.year, from: Date())).map { FilterOption(value: $0, label: $0) }
    }

    private func set(_ patch: [String: String?]) {
        var f = filters
        for (k, v) in patch { f[k] = (v?.isEmpty ?? true) ? nil : v }
        apply(f)
    }

    private func n(_ v: Int?) -> String { SearchWords.count(v) }

    @ViewBuilder
    private func group(_ g: String, _ f: [String: String]) -> some View {
        switch g {
        case "category":
            section(words["category"]) {
                SelectBox(label: words["category"], options: [FilterOption(value: "", label: words["everything"] + n(facets?.total))]
                    + categories.map { c in FilterOption(value: c.key, label: c.label + n(facets?.cats[c.key])) },
                    selected: f["cat"] ?? "") { v in
                    var patch: [String: String?] = ["cat": v]
                    for k in words.categoryClears { patch[k] = "" }
                    set(patch)
                }
            }
        case "type":
            if let cat = f["cat"], let rule = words.categories[cat], cat != "cheap" {
                section(words.typeTitle(cat)) {
                    SelectBox(label: words.typeTitle(cat), options: [FilterOption(value: "", label: words.anyType(rule.one))]
                        + (kinds[cat] ?? []).map { FilterOption(value: $0.value, label: $0.label + n(facets?.types[$0.value])) },
                        selected: f["type"] ?? "") { set(["type": $0]) }
                }
            }
        case "how":
            section(words["listingType"]) { chips(words.listingTypes, "how", f, counts: nil) }
        case "make":
            // a make, what a part suits, or a helmet's or an outboard's own brand (which has no list of models: migration 155)
            section(words.makeTitle(f["cat"])) {
                SelectBox(label: words.makeTitle(f["cat"]), options: [FilterOption(value: "", label: words.anyMake(f["cat"]))]
                    + words.makes(f, facets).map { m in FilterOption(value: m, label: m + n(facets.map { $0.makes[m] ?? 0 })) },
                    selected: f["make"] ?? "") { set(["make": $0, "model": ""]) }
                if let make = f["make"], !make.isEmpty, !words.models(f, facets).isEmpty {
                    SelectBox(label: "Model", options: [FilterOption(value: "", label: words["anyModel"])]
                        + words.models(f, facets).map { m in FilterOption(value: m, label: m + n(facets?.models[make + "|" + m])) },
                        selected: f["model"] ?? "") { set(["model": $0]) }
                }
            }
        case "price":
            section(words["price"]) {
                pair("Minimum price", words["noMin"], words.prices, "min", "Maximum price", words["noMax"], words.prices, "max", f)
            }
        case "year":
            section(words["year"]) { pair("Year from", words["from"], years, "ymin", "Year to", words["to"], years, "ymax", f) }
        case "kms":
            section(words["kms"]) { one("Maximum kilometres", words["anyKms"], words.kms(f["cat"]), "km", f) }
        case "hours":
            section(words["hours"]) { one("Maximum engine hours", words["anyHours"], words.hours, "hrs", f) }
        case "cc":
            section(words["engineSize"]) {
                pair("Engine size from", words["from"], words.ccs, "ccmin", "Engine size to", words["to"], words.ccs, "ccmax", f)
                tick(words["lams"], "lams", f)
            }
        case "lic":
            section(words["licence"]) {
                one("Licence", words["anyLicence"], words.licences, "lic", f)
                Text(words["licenceHint"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
        case "berths":
            section(words["sleeps"]) { one("Sleeps at least", words["any"], words.berths, "berths", f) }
        case "length":
            section(words["length"]) { pair("Length from", words["from"], words.lengths, "lenmin", "Length to", words["to"], words.lengths, "lenmax", f) }
        case "trans":
            section(words["trans"]) { chips(words.trans, "trans", f, counts: facets?.trans) }
        case "fuel":
            section(words["fuel"]) { chips(words.fuels, "fuel", f, counts: facets?.fuels) }
        case "drive":
            section(words["drive"]) { chips(words.drives, "drive", f, counts: facets?.drives) }
        case "state":
            section(words["location"]) {
                // a state (then one of its districts: migration 127), or within a distance of a suburb or postcode (migration
                // 123): choosing one leaves the other
                SelectBox(label: "State", options: [FilterOption(value: "", label: words["allAustralia"])]
                    + words.states.map { s in FilterOption(value: s, label: words.stateName(s) + n(facets.map { $0.states[s] ?? 0 })) },
                    selected: f["state"] ?? "") { s in set(s.isEmpty ? ["state": "", "district": ""] : ["state": s, "district": "", "near": "", "within": ""]) }
                let districts = words.districts(f)
                if !districts.isEmpty {
                    SelectBox(label: words["district"], options: [FilterOption(value: "", label: words["allDistricts"])]
                        + districts.map { d in FilterOption(value: d, label: d + n(facets.map { $0.districts[d] ?? 0 })) },
                        selected: f["district"] ?? "") { set(["district": $0]) }
                }
                if let near = words.near { NearField(words: near, near: f["near"], within: f["within"]) { set($0) } }
                // only what can be picked up (migration 125: the reference site's; Pick-up near me turns it on)
                tick(words["pickup"], "pickup", f)
            }
        case "safety":
            // a car's safety stars (migration 158): cars in the Used Car Safety Ratings only
            section(words["safety"]) {
                chips(words.safetyRatings, "safety", f, counts: nil)
                Text(words["safetyHint"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
        case "cond":
            // new, demonstrators or used (migration 168)
            section(words["condition"]) { chips(words.conditions, "cond", f, counts: nil) }
        case "seller":
            section(words["seller"]) { chips(words.sellers, "seller", f, counts: nil) }
        case "rego":
            section(words["rego"]) { chips(words.regos, "rego", f, counts: nil) }
        case "wo":
            section(words["writeOff"]) { chips(words.writeOffs, "wo", f, counts: nil) }
        case "shipping":
            // the reference site's Free shipping filter (migration 93), and where you're delivering to (migration 94: the reference site's
            // shipping location), kept on this phone: not a filter, so the results are the same
            section(words["shipping"]) {
                tick(words["free"], "free", f)
                let to = app.words.buy?.deliverTo ?? WordSet()
                SelectBox(label: to["label"], options: [FilterOption(value: "", label: to["choose"])] + words.states.map { FilterOption(value: $0, label: words.stateName($0)) },
                          selected: deliverTo.state(member) ?? "") { deliverTo.set($0.isEmpty ? nil : $0) }
                Text(to["lead"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
        case "auction":
            section(words["auction"]) {
                tick(words["nores"], "nores", f)
                tick(words["buynow"], "buynow", f)
                one("Closing", words["anyClose"], words.endings, "ending", f)
            }
        default:
            EmptyView()
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            WholeWords(title, .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func one(_ label: String, _ any: String, _ options: [FilterOption], _ key: String, _ f: [String: String]) -> some View {
        SelectBox(label: label, options: [FilterOption(value: "", label: any)] + options, selected: f[key] ?? "") { set([key: $0]) }
    }

    private func pair(_ l1: String, _ any1: String, _ o1: [FilterOption], _ k1: String, _ l2: String, _ any2: String, _ o2: [FilterOption], _ k2: String,
                      _ f: [String: String]) -> some View {
        Beside {
            one(l1, any1, o1, k1, f)
            one(l2, any2, o2, k2, f)
        }
    }

    private func chips(_ options: [FilterOption], _ key: String, _ f: [String: String], counts: [String: Int]?) -> some View {
        var choices: [(value: String, label: String)] = [(value: "", label: words["any"])]
        for o in options {
            let count = counts.map { " " + Words.count($0[o.value] ?? 0) } ?? ""
            choices.append((value: o.value, label: o.label + count))
        }
        let current = f[key]
        return ChipRow(choices: choices, selected: current ?? "", edges: true) { v in set([key: v == current ? "" : v]) }
    }

    private func tick(_ label: String, _ key: String, _ f: [String: String]) -> some View {
        Toggle(isOn: Binding(get: { f[key] == "1" }, set: { set([key: $0 ? "1" : ""]) })) {
            Text(label).font(Txt.body).foregroundStyle(Palette.ink)
        }
        .tint(Palette.blueFill)
    }
}

/// A labelled choice in a soft grey box (the website's select): tap for the list, a tick beside the one chosen.
struct SelectBox: View {
    let label: String
    let options: [FilterOption]
    let selected: String
    var wrong = false
    let pick: (String) -> Void

    var body: some View {
        Menu {
            Picker(label, selection: Binding(get: { selected }, set: pick)) {
                ForEach(options) { Text($0.label).tag($0.value) }
            }
        } label: {
            HStack(spacing: 8) {
                Text(options.first { $0.value == selected }?.label ?? selected)
                    .font(Txt.body).foregroundStyle(Palette.ink).lines(1).multilineTextAlignment(.leading)
                    // (nearly twice the size: past that "Comprehensive" has no room on a line of its own)
                    .noBigger(.accessibility2)
                Spacer(minLength: 4)
                Glyph(ico: .chevron, size: 14).foregroundStyle(Palette.muted).rotationEffect(.degrees(90))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: 52)
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .fieldEdge(wrong: wrong)
        }
        .accessibilityLabel(label)
        .accessibilityValue(options.first { $0.value == selected }?.label ?? selected)
    }
}
