import SwiftUI
import TyrebiterKit

/// Loads the home screen's data once, and again on pull to refresh (keeping what's shown if a refresh fails).
@MainActor
@Observable
final class HomeModel {
    enum State { case loading, ready(Home), failed }
    var state: State = .loading

    var home: Home? {
        if case let .ready(home) = state { return home }
        return nil
    }

    func load(_ api: TyrebiterAPI) async {
        do {
            state = .ready(try await api.home())
        } catch {
            if home == nil { state = .failed }
        }
    }
}

/// A search to start from, given as the website's own query.
struct TrySearch: Identifiable, Sendable {
    let label: String
    let query: String
    var id: String { label }
    var route: Route { .results(query: query, title: label) }

    /// A few searches to start from, as on the first app's Discover.
    static let all: [TrySearch] = [
        TrySearch(label: "HiLux under 30k", query: "q=hilux+under+30k"), TrySearch(label: "LAMS bikes", query: "cat=motorbikes&lams=1"),
        TrySearch(label: "Tinnies", query: "cat=boats&q=tinny"), TrySearch(label: "Caravans that sleep 4", query: "cat=caravans&berths=4"),
        TrySearch(label: "Bull bars", query: "cat=car-parts&q=bull+bar"), TrySearch(label: "No reserve", query: "nores=1"),
        TrySearch(label: "Closing today", query: "ending=today"),
    ]
}

/// Discover, the reference site's way: search, the 13 categories with what's live in each, a member's saved searches with what's
/// new on each and Look again, featured listings, their Listings you might like (after what sellers paid for), closing
/// soon, just listed, and List an item.
struct DiscoverView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @State private var model = HomeModel()
    @State private var saved = SavedSearchesModel()
    @State private var again = LookAgainModel()
    @State private var suggested = SuggestModel()
    @State private var photo = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26) {
                header
                if let notice = app.config?.notice {
                    // a notice for everyone, from the site's settings (as the first app shows it)
                    Text(notice).font(Txt.strong).foregroundStyle(Palette.ink)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .background(Palette.sunSoft, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .accessibilityAddTraits(.isStaticText)
                        .padding(.horizontal, Metrics.gutter)
                }
                categories
                // the home spot, under the search and the categories, as the website's home page has it (migration 121)
                AdSpotView(spot: "home", inset: Metrics.gutter)
                // a member's own saved searches with what's new on each (migration 153)
                if !saved.items.isEmpty, app.words.saved != nil { SavedSearchesRow(items: saved.items) }
                // a member's own Look again (migration 122): the latest they've looked at, still for sale
                if !again.lots.isEmpty, let w = app.words.recent {
                    row((w.lookAgain["title"] ?? "") + ".", more: .recentlyViewed, label: (w.lookAgain["all"] ?? "") + " ›", lots: again.lots, featured: false)
                }
                switch model.state {
                case .loading:
                    LoadingView()
                case .failed:
                    CantReach { Task { await model.load(app.api) } }.padding(.horizontal, Metrics.gutter)
                case let .ready(home):
                    listings(home)
                }
                storesBand.padding(.horizontal, Metrics.gutter)
                sellBand.padding(.horizontal, Metrics.gutter)
            }
            .padding(.top, 6)
            .padding(.bottom, 32)
        }
        .background(Palette.bg)
        .refreshable { await model.load(app.api); await saved.load(app.api, signedIn: member.signedIn) }
        // back in the app: what's for sale, and what's new on their saved searches, have moved on
        .onReturn { await model.load(app.api); await saved.load(app.api, signedIn: member.signedIn) }
        .task { if model.home == nil { await model.load(app.api) } }
        .task(id: member.signedIn) { await app.loadAds(); await app.loadAdsMine(signedIn: member.signedIn) }
        .task(id: member.state) {
            await saved.load(app.api, signedIn: member.signedIn)
            await again.load(app.api, signedIn: member.signedIn, limit: app.words.recent?.limits.home ?? 4)
            await suggested.load(app.api, signedIn: member.signedIn, limit: app.words.suggest?.limits.home ?? 8)
        }
        .toolbar(.hidden, for: .navigationBar)
        .photoSearch(isPresented: $photo)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Wordmark()
                Spacer()
                PillButton(title: app.words.header["list"] ?? "", icon: .plus, height: 40) { nav.go(.listItem(id: nil)) }
            }
            .padding(.horizontal, Metrics.gutter)
            NavigationLink(value: Route.search) {
                HStack(spacing: 10) {
                    Glyph(ico: .search)
                    Text(app.words.search?["placeholder"] ?? "Search").font(Txt.body).lineLimit(1)
                    Spacer()
                }
                .foregroundStyle(Palette.muted)
                .padding(.horizontal, 20)
                .frame(height: 56)
                .background(Palette.card, in: Capsule())
                .overlay(Capsule().stroke(Palette.line, lineWidth: 1))
                .shadow(color: .black.opacity(0.06), radius: 12, y: 4)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Search Tyrebiter")
            // the camera beside the search bar, as the reference site's app has it (search by photo, register section 82)
            .overlay(alignment: .trailing) { PhotoSearchButton(size: 22) { photo = true }.padding(.trailing, 8) }
            .padding(.horizontal, Metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(TrySearch.all) { item in
                        NavigationLink(value: item.route) {
                            Text(item.label).font(Txt.label).foregroundStyle(Palette.ink)
                                .padding(.horizontal, 14).padding(.vertical, 9)
                                .background(Palette.panel, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
        }
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                SectionHead(title: "Motors.", more: app.shared.words.allCategories + " ›", to: .categories)
                if let home = model.home {
                    Text("\(Words.count(home.cats.values.reduce(0, +))) listings live now").font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    // the reference site's six home tiles; every category is a tap away under "All categories"
                    ForEach(app.shared.tiles) { category in
                        NavigationLink(value: Route.results(query: "cat=\(category.key)", title: category.label)) {
                            CategoryTile(category: category, live: model.home.map { $0.cats[category.key] ?? 0 })
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
        }
    }

    @ViewBuilder
    private func listings(_ home: Home) -> some View {
        if !home.promoted.isEmpty {
            row("Featured.", more: .results(query: "sort=featured", title: "Featured"), lots: home.promoted, featured: true)
        }
        // a member's Listings you might like (migration 134), after what sellers paid for; About these goes to its switch
        if !suggested.lots.isEmpty, let w = app.words.suggest { suggestedRow(w) }
        if home.ending.isEmpty {
            EmptyBox(title: "Nothing's live yet.", sub: "Be the first: list something today, or save a search and we'll tell you when it's listed.")
                .padding(.horizontal, Metrics.gutter)
        } else {
            SectionHead(title: "Closing soon.", more: "See all ›", to: .results(query: "sort=ending", title: "Closing soon"))
                .padding(.horizontal, Metrics.gutter)
            ForEach(home.ending.prefix(4)) { lot in
                NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot) }
                    .buttonStyle(.plain)
                    .padding(.horizontal, Metrics.gutter)
            }
        }
        if !home.fresh.isEmpty {
            row("Just listed.", more: .results(query: "sort=newest", title: "Just listed"), lots: home.fresh, featured: false)
        }
    }

    private func row(_ title: String, more: Route, label: String = "See all ›", lots: [CardLot], featured: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHead(title: title, more: label, to: more).padding(.horizontal, Metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(lots) { lot in
                        NavigationLink(value: Route.listing(id: lot.id)) { MiniCardView(lot: lot, featured: featured) }
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
        }
    }

    /// Listings you might like (migration 134): what they're picked from, and About these (their switch on Recently
    /// viewed) under it, since the heading's long.
    private func suggestedRow(_ w: SuggestWords) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                SectionHead(title: (w.row["title"] ?? "") + ".")
                Text(w.row["lede"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                NavigationLink(value: Route.recentlyViewed) {
                    Text((w.row["about"] ?? "") + " ›").font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(suggested.lots) { lot in
                        NavigationLink(value: Route.listing(id: lot.id)) { MiniCardView(lot: lot, featured: false) }
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
        }
    }

    /// Stores: businesses selling on Tyrebiter, each with its own page (the website's words).
    private var storesBand: some View {
        let w = app.words.stores
        return NavigationLink(value: Route.stores) {
            VStack(alignment: .leading, spacing: 6) {
                Text(w?.list["heading"] ?? "").font(Txt.h).foregroundStyle(Palette.ink)
                Text(w?.list["lede"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted).multilineTextAlignment(.leading)
                Text("\(w?["allStores"] ?? "") ›").font(Txt.strong).foregroundStyle(Palette.blue)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(22)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    /// The dark band at the foot of Discover: List an item.
    private var sellBand: some View {
        VStack(alignment: .leading, spacing: 12) {
            (Text("Got something ").font(Txt.d3) + Text("to sell?").font(Txt.serif).foregroundColor(Palette.sun))
                .foregroundStyle(.white)
            Text("List it from your phone in a few minutes: photos, price, how long it runs. Buyers pay you directly, and there's nothing for buyers to pay us.")
                .font(Txt.body).foregroundStyle(.white.opacity(0.85))
            // white in both looks, on a band that's dark in both
            PillButton(title: app.words.header["list"] ?? "", kind: .white) { nav.go(.listItem(id: nil)) }.onBright()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .background(Palette.night, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
    }
}
