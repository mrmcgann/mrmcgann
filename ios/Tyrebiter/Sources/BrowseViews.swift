import SwiftUI
import TyrebiterKit

/// All 13 categories, in Trade Me Motors' order, with what's live in each.
struct CategoriesView: View {
    @Environment(AppModel.self) private var app
    @State private var model = HomeModel()

    var body: some View {
        List(app.shared.categories) { category in
            NavigationLink(value: Route.results(query: "cat=\(category.key)", title: category.label)) {
                HStack(spacing: 14) {
                    CarArt(type: category.silhouette)
                        .padding(6)
                        .frame(width: 64, height: 44)
                        .background(Palette.backdrop(category.backdrop), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    Text(category.label).font(Txt.strong).foregroundStyle(Palette.ink)
                    Spacer()
                    if let home = model.home {
                        Text("\(Words.count(home.cats[category.key] ?? 0)) live").font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle("All categories")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load(app.api) }
    }
}

/// Search: type what you're after, or start from one of the suggestions.
struct SearchView: View {
    @Environment(Navigator.self) private var nav
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        List {
            Section {
                HStack(spacing: 10) {
                    Glyph(ico: .search).foregroundStyle(Palette.muted)
                    TextField("Search cars, boats, bikes, parts…", text: $text)
                        .font(Txt.body)
                        .focused($focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .onSubmit(submit)
                }
            }
            Section {
                ForEach(TrySearch.all) { item in
                    NavigationLink(value: item.route) { Text(item.label).font(Txt.strong).foregroundStyle(Palette.blue) }
                }
            } header: {
                Text("Try").font(Txt.eyebrow)
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { focused = true }
    }

    private func submit() {
        let words = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        guard !words.isEmpty else { return }
        nav.go(.results(query: "q=\(TyrebiterAPI.enc(words))", title: words))
    }
}

/// Search results, a page at a time (48 a page, like the website).
@MainActor
@Observable
final class ResultsModel {
    enum State { case loading, ready, failed }
    var state: State = .loading
    var lots: [CardLot] = []
    var hasMore = false
    private var page = 0
    private var busy = false

    func more(_ api: TyrebiterAPI, _ query: String) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let next = try await api.search(query, page: page + 1)
            let seen = Set(lots.map(\.id))
            lots += next.lots.filter { !seen.contains($0.id) }
            page = next.page
            hasMore = next.hasMore
            state = .ready
        } catch {
            if lots.isEmpty { state = .failed }
        }
    }

    func retry(_ api: TyrebiterAPI, _ query: String) async {
        state = .loading
        await more(api, query)
    }
}

struct ResultsView: View {
    @Environment(AppModel.self) private var app
    let query: String
    let title: String
    @State private var model = ResultsModel()

    var body: some View {
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .failed:
                CantReach { Task { await model.retry(app.api, query) } }.padding(Metrics.gutter)
            case .ready:
                if model.lots.isEmpty {
                    EmptyBox(title: "Nothing matches yet.", sub: "Try fewer words, or another category. New listings go up every day.")
                        .padding(Metrics.gutter)
                } else {
                    ScrollView {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 300), spacing: 18)], spacing: 28) {
                            ForEach(model.lots) { lot in
                                NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot) }
                                    .buttonStyle(.plain)
                            }
                            if model.hasMore {
                                LoadingView().task { await model.more(app.api, query) }
                            }
                        }
                        .padding(.horizontal, Metrics.gutter)
                        .padding(.vertical, 8)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task { if model.lots.isEmpty { await model.more(app.api, query) } }
    }
}
