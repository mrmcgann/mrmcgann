import SwiftUI
import TyrebiterKit

/// What's kept for the member (GET and POST /api/recently-viewed), and what's being asked on the screen.
@MainActor
@Observable
final class RecentModel {
    var kept: RecentlyViewed?
    var failed = false
    var busy = false
    var error: String?
    /// what's being asked first: turning the switch off, or clearing them all
    var asking: Ask?

    enum Ask { case off, clear }

    func load(_ api: TyrebiterAPI, _ member: MemberSession) async {
        do {
            kept = try await api.recentlyViewed()
            failed = false
        } catch {
            if kept == nil { failed = true }
            _ = member.words(error)
        }
    }

    func change(_ member: MemberSession, _ call: () async throws -> RecentlyViewed) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            kept = try await call()
            asking = nil
        } catch {
            self.error = member.words(error)
        }
    }
}

/// Recently viewed (migration 122), the way the reference site's app has it in its account pages: the listings the member looked at while
/// logged in (on the website or in an app), newest first, with the reference site's switch, "Remember my recent listings", and
/// clearing them all. Turning it off forgets them, so both are asked on the screen first. Below it, the switch for
/// Listings you might like (migration 134), which changes at once: nothing's kept for them either way; and (migration 149)
/// the switch for ads based on what they look at.
struct RecentlyViewedView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.appWindow) private var window
    @State private var model = RecentModel()

    private var w: RecentWords? { app.words.recent }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ScreenHead(title: (w?.word("title") ?? "") + ".", sub: w?.word("lede"))
                if let kept = model.kept {
                    // the switches, side by side where they fit
                    CardGrid(min: 320, gap: 16, packed: true) {
                        VStack(alignment: .leading, spacing: 16) {
                            remember(kept)
                            if model.asking == .off { ask(w?.word("offAsk"), yes: w?.word("offYes"), no: w?.word("offNo")) { await change { try await app.api.rememberViewed(false) } } }
                        }
                        suggest(kept)
                        personalAds(kept)
                    }
                    if let error = model.error { NoticeBox(text: error) }
                    if kept.remember { list(kept) }
                } else if model.failed {
                    CantReach { Task { await model.load(app.api, member) } }
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.word("title") ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api, member) }
        .task { await model.load(app.api, member) }
    }

    private func change(_ call: () async throws -> RecentlyViewed) async { await model.change(member, call) }

    /// the reference site's switch: on at once; off forgets them all, so it's asked first while there's anything to forget.
    private func remember(_ kept: RecentlyViewed) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: Binding(
                // asked before it goes off, so it stays on until they say yes
                get: { kept.remember },
                set: { on in
                    if on { Task { await change { try await app.api.rememberViewed(true) } } }
                    else if kept.items.isEmpty { Task { await change { try await app.api.rememberViewed(false) } } }
                    else { model.asking = .off }
                })) {
                Text(w?.word("remember") ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            }
            .tint(Palette.blueFill)
            .disabled(model.busy)
            Text(kept.remember ? (w?.keepLine(max: kept.max, days: kept.days) ?? "") + " " + (w?.word("rememberHint") ?? "") : w?.word("off") ?? "")
                .font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    /// Listings you might like's switch (migration 134): either way at once. While it's on, getting them by email each week
    /// (migration 135): off until they turn it on (the Spam Act's express consent), the same as the alert settings' row.
    private func suggest(_ kept: RecentlyViewed) -> some View {
        let s = app.words.suggest?.switch
        return VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: Binding(
                get: { kept.suggest },
                set: { on in Task { await change { try await app.api.suggestListings(on) } } })) {
                Text(s?["title"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            }
            .tint(Palette.blueFill)
            .disabled(model.busy)
            Text((kept.suggest ? s?["hint"] : s?["off"]) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            if kept.suggest {
                Divider().padding(.vertical, 6)
                Toggle(isOn: Binding(
                    get: { kept.suggestEmail },
                    set: { on in Task { await change { try await app.api.suggestEmails(on) } } })) {
                    Text(s?["email"] ?? "").font(Txt.body).foregroundStyle(Palette.ink)
                }
                .tint(Palette.blueFill)
                .disabled(model.busy)
                Text(s?["emailHint"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    /// "Show me ads based on what I look at" (migration 149): on until they turn it off, either way at once, and the ads in
    /// the app ask which are theirs again.
    private func personalAds(_ kept: RecentlyViewed) -> some View {
        let s = app.words.ads?.switch
        return VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: Binding(
                get: { kept.ads },
                set: { on in
                    Task {
                        await change { try await app.api.adsPersonal(on) }
                        await app.loadAdsMine(signedIn: member.signedIn, again: true)
                    }
                })) {
                Text(s?["title"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            }
            .tint(Palette.blueFill)
            .disabled(model.busy)
            Text((kept.ads ? s?["hint"] : s?["off"]) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    @ViewBuilder
    private func list(_ kept: RecentlyViewed) -> some View {
        if kept.items.isEmpty {
            EmptyBox(title: "Nothing yet.", sub: w?.word("empty") ?? "") {
                NavigationLink(value: Route.results(query: "", title: "All listings")) {
                    Text((w?.word("browse") ?? "") + " ›").font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
        } else {
            HStack {
                Text(w?.countLine(kept.items.count) ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                Spacer()
                Button { model.asking = .clear } label: { Text(w?.word("clear") ?? "").font(Txt.strong).foregroundStyle(Palette.blue) }
                    .buttonStyle(PressStyle())
            }
            if model.asking == .clear { ask(w?.word("clearAsk"), yes: w?.word("clearYes"), no: w?.word("clearNo")) { await change { try await app.api.clearRecentlyViewed() } } }
            CardGrid(rows: window.side ? 26 : 16) {
                ForEach(kept.items) { lot in
                    NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot) }
                        .buttonStyle(PressStyle())
                }
            }
        }
    }

    /// Asked on the screen, never in a pop-up: what happens, then yes or keep things as they are.
    private func ask(_ question: String?, yes: String?, no: String?, _ go: @escaping () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(question ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            HStack(spacing: 10) {
                PillButton(title: yes ?? "", kind: .dark, height: 44) { Task { await go() } }
                    .disabled(model.busy)
                PillButton(title: no ?? "", kind: .soft, height: 44) { model.asking = nil }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.panel, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
    }
}

/// Discover's Look again (migration 122), as the reference site's home page has it: the latest a member's looked at that are still
/// for sale, asked each time Discover's shown (they may have looked at more since).
@MainActor
@Observable
final class LookAgainModel {
    var lots: [CardLot] = []

    func load(_ api: TyrebiterAPI, signedIn: Bool, limit: Int) async {
        guard signedIn else { lots = []; return }
        guard let kept = try? await api.recentlyViewed(open: true, limit: limit) else { return }
        lots = kept.remember ? Array(kept.items.prefix(limit)) : []
    }
}

/// Discover's Listings you might like (migration 134), as the reference site's home page has "Recommended for You": the API works
/// them out for the member alone, asked each time Discover's shown; nothing for someone not logged in, or with them off.
@MainActor
@Observable
final class SuggestModel {
    var lots: [CardLot] = []

    func load(_ api: TyrebiterAPI, signedIn: Bool, limit: Int) async {
        guard signedIn else { lots = []; return }
        guard let found = try? await api.suggestions(limit: limit) else { return }
        lots = found.on ? Array(found.items.prefix(limit)) : []
    }
}
