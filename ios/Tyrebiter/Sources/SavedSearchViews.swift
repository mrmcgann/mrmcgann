import SwiftUI
import TyrebiterKit

/// The member's saved searches with how many listings are new on each since they last opened it (migration 153), as the reference
/// site's app counts them: asked each time Discover's shown and each time they come back to the app (they may have opened one,
/// and more may have been listed); nothing for someone not logged in.
@MainActor
@Observable
final class SavedSearchesModel {
    var items: [SavedSearch] = []

    func load(_ api: TyrebiterAPI, signedIn: Bool) async {
        guard signedIn else { items = []; return }
        guard let mine = try? await api.savedSearches() else { return }
        items = mine
    }
}

/// How many are new on a saved search ("3 new"), or that nothing is; nothing said when they couldn't be counted just now.
struct SavedCount: View {
    @Environment(AppModel.self) private var app
    let count: Int?

    var body: some View {
        if let new = app.words.saved?.count(count) {
            TagView(label: new, colour: Palette.blueFill, ink: .white)
        } else if count == 0 {
            Text(app.words.saved?["nothing"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
    }
}

/// Discover's "Your saved searches", as the website's home page has them: a row to swipe, those with something new first,
/// each opening newest first with the new ones marked.
struct SavedSearchesRow: View {
    @Environment(AppModel.self) private var app
    let items: [SavedSearch]

    var body: some View {
        let w = app.words.saved
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                SectionHead(title: (w?["title"] ?? "") + ".")
                Text(w?["lede"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                NavigationLink(value: Route.savedSearches) {
                    Text((w?["all"] ?? "") + " ›").font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(w?.first(items) ?? []) { s in
                        NavigationLink(value: Route.results(query: s.openQuery, title: s.label)) {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(s.label).font(Txt.strong).foregroundStyle(Palette.ink).lineLimit(3).multilineTextAlignment(.leading)
                                Spacer(minLength: 0)
                                SavedCount(count: s.newCount)
                            }
                            .frame(width: 200, alignment: .leading)
                            .frame(minHeight: 84, maxHeight: .infinity, alignment: .topLeading)
                            .padding(16)
                            .filled(Palette.panel, radius: 20)
                            .accessibilityElement(children: .combine)
                        }
                        .buttonStyle(PressStyle())
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Metrics.gutter)
            }
        }
    }
}

/// The saved searches as a list, on Watchlists and on their own screen: how many are new on each, opened newest first while
/// something is, and deleted.
struct SavedSearchList: View {
    @Environment(AppModel.self) private var app
    let list: [SavedSearch]
    let delete: (SavedSearch) -> Void

    var body: some View {
        if list.isEmpty {
            EmptyBox(title: "No saved searches.", sub: app.words.watch?.searchesEmpty ?? "")
        } else {
            Text(app.words.saved?["lede"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            VStack(spacing: 0) {
                ForEach(list) { s in
                    HStack(spacing: 12) {
                        NavigationLink(value: Route.results(query: s.openQuery, title: s.label)) {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(s.label).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                                    Text("Saved \(Words.day(s.createdAt))").font(Txt.small).foregroundStyle(Palette.muted)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                SavedCount(count: s.newCount)
                            }
                            .contentShape(Rectangle())
                            .accessibilityElement(children: .combine)
                        }
                        .buttonStyle(PressStyle())
                        Button { delete(s) } label: { Glyph(ico: .close, size: 18).foregroundStyle(Palette.muted).frame(width: 44, height: 44) }
                            .buttonStyle(PressStyle())
                            .accessibilityLabel("Delete the saved search \(s.label)")
                    }
                    .padding(.vertical, 12)
                    .overlay(alignment: .bottom) { Divider() }
                }
            }
        }
    }
}

/// Every saved search on a screen of its own (the website's /watchlist#searches): from Discover, a saved search's results
/// and an alert about new matches.
struct SavedSearchesView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @State private var items: [SavedSearch]?
    @State private var failed = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Saved searches.").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                if let error { NoticeBox(text: error) }
                if let items {
                    SavedSearchList(list: items) { s in Task { await delete(s) } }
                } else if failed {
                    CantReach { Task { await load() } }
                } else {
                    LoadingView()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle("Saved searches")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .onReturn { await load() }
    }

    private func load() async {
        do {
            items = try await app.api.savedSearches()
            failed = false
        } catch {
            if items == nil { failed = true }
            _ = member.words(error)
        }
    }

    private func delete(_ s: SavedSearch) async {
        do {
            try await app.api.deleteSearch(s.id)
            items?.removeAll { $0.id == s.id }
            error = nil
        } catch {
            self.error = member.words(error)
        }
    }
}

/// Over a saved search's results: how many are new since they last looked (each marked on its card), and the rest of them.
struct SavedNoteBox: View {
    @Environment(AppModel.self) private var app
    let seen: SavedSeen

    var body: some View {
        let w = app.words.saved
        VStack(alignment: .leading, spacing: 6) {
            (Text(w?["results"] ?? "").bold() + Text(w?.line(seen.newCount).map { " " + $0 } ?? "")).font(Txt.body).foregroundStyle(Palette.ink)
            NavigationLink(value: Route.savedSearches) {
                Text((w?["all"] ?? "") + " ›").font(Txt.strong).foregroundStyle(Palette.blue)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.panel, radius: 22)
        .padding(.horizontal, Metrics.gutter)
    }
}
