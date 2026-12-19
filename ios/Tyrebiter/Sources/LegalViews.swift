import SwiftUI
import TyrebiterKit

/// A paragraph of the legal copy as SwiftUI shows it: its bold and links the website's way (`LegalText.runs()`), a link
/// to one of our own pages made a full address on the website (the app opens the ones it has: `Navigator.reading`).
func legalText(_ html: String, site: URL) -> AttributedString {
    let base = site.absoluteString.hasSuffix("/") ? String(site.absoluteString.dropLast()) : site.absoluteString
    var out = AttributedString()
    for r in LegalText.runs(html) {
        var a = AttributedString(r.text)
        if r.bold { a.font = Txt.strong }
        if let href = r.href { a.link = URL(string: href.hasPrefix("/") ? base + href : href) }
        out += a
    }
    return out
}

/// The website's notice: a line on sun yellow.
private struct SunNotice: View {
    let text: String

    var body: some View {
        Text(text).font(Txt.strong).foregroundStyle(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Palette.sun, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityAddTraits(.isStaticText)
    }
}

/// A question, its answer opened in place (the website's details and summary).
struct FaqRow: View {
    let q: String
    let a: String
    var startOpen = false
    @State private var open: Bool? = nil

    var body: some View {
        let shown = open ?? startOpen
        VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation(.easeOut(duration: 0.2)) { open = !shown } } label: {
                HStack(alignment: .top, spacing: 12) {
                    Text(q).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Glyph(ico: .chevron, size: 14).foregroundStyle(Palette.muted).rotationEffect(.degrees(shown ? 270 : 90)).padding(.top, 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(shown ? "Open" : "Closed")
            if shown { Text(a).font(Txt.body).foregroundStyle(Palette.ink2).textSelection(.enabled) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

@MainActor
@Observable
final class LegalModel {
    enum State { case loading, ready(LegalDoc), failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI, _ doc: String) async {
        do {
            state = .ready(try await api.legal(doc))
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// A legal document (the website's /terms, /seller-agreement, /website-terms and /privacy): the copy is the API's (filled
/// with the live fees and the business's details), the page's own words the websites' (LEGAL_PAGES). A link in the copy
/// to a page the app has opens here; a link from elsewhere to a section (#m-rights) opens at it.
struct LegalView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let doc: String
    let anchor: String?
    @State private var model = LegalModel()
    @State private var arrived = false

    var body: some View {
        let page = app.words.legal?.pages[doc]
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .failed:
                CantReach { Task { await model.load(app.api, doc) } }.padding(Metrics.gutter)
            case let .ready(d):
                content(d, page)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationTitle(page?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .environment(\.openURL, nav.readsInApp)
        .refreshable { await model.load(app.api, doc) }
        .task { await model.load(app.api, doc) }
    }

    private func content(_ d: LegalDoc, _ page: LegalPageWords?) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    head(d, page)
                    // the terms' sections, each a tap away (the website's side menu)
                    if doc == "terms" { contents(d, reader) }
                    ForEach(Array(d.sections.enumerated()), id: \.offset) { i, s in
                        section(s, summary: doc == "terms" && i == 0, html: d.html).id(s.id)
                    }
                    links(page)
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
            .task {
                // to the section the link names, once it's drawn
                guard !arrived, let anchor, d.sections.contains(where: { $0.id == anchor }) else { return }
                arrived = true
                try? await Task.sleep(for: .milliseconds(200))
                withAnimation { reader.scrollTo(anchor, anchor: .top) }
            }
        }
    }

    private func head(_ d: LegalDoc, _ page: LegalPageWords?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let eyebrow = page?.eyebrow { Text(eyebrow).font(Txt.eyebrow).foregroundStyle(Palette.grape) }
            Text(page?.heading ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let lede = page?.lede(d.version), !lede.isEmpty { Text(lede).font(Txt.muted).foregroundStyle(Palette.muted) }
            if let notice = page?.notice?(d.version) { SunNotice(text: notice) }
        }
    }

    private func contents(_ d: LegalDoc, _ reader: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(d.sections) { s in
                Button { withAnimation { reader.scrollTo(s.id, anchor: .top) } } label: {
                    Text(s.title).font(Txt.label).foregroundStyle(Palette.blue).multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 8)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
    }

    @ViewBuilder
    private func section(_ s: LegalDoc.Section, summary: Bool, html: Bool) -> some View {
        if summary {
            // the terms' first section, the short version, as points in a panel
            VStack(alignment: .leading, spacing: 14) {
                Text(s.title).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                ForEach(Array(s.paras.enumerated()), id: \.offset) { _, p in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("•").font(Txt.body).foregroundStyle(Palette.ink)
                        para(p, html: html)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(24)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
        } else {
            VStack(alignment: .leading, spacing: 12) {
                Text(s.title).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                ForEach(Array(s.paras.enumerated()), id: \.offset) { _, p in para(p, html: html) }
            }
        }
    }

    /// A paragraph: the copy's bold and links when it has them (the privacy policy is plain text).
    private func para(_ p: String, html: Bool) -> some View {
        Text(html ? legalText(p, site: app.site) : AttributedString(p))
            .font(Txt.body).foregroundStyle(Palette.ink2).tint(Palette.blue).lineSpacing(3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
    }

    /// Where to go next: in the app when it has the page, else on the website.
    private func links(_ page: LegalPageWords?) -> some View {
        let all: [[String]] = (page?.links ?? []).filter { $0.count == 2 }
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(all.enumerated()), id: \.offset) { i, l in
                PillButton(title: l[0], kind: i == 0 ? .blue : .soft) { nav.open(link: l[1]) }
            }
        }
    }
}

@MainActor
@Observable
final class HelpModel {
    enum State { case loading, ready(HelpDoc), failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI) async {
        do {
            state = .ready(try await api.help())
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// Help (the website's /help): a search that finds answers as you type, a tile for each section, every answer by
/// section, and how to reach us. The questions and answers are the API's (filled with the live fees); the page's own
/// words are the websites' (HELP_PAGE). A link to a section (#h-feedback) opens at it.
struct HelpView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let anchor: String?
    @State private var model = HelpModel()
    @State private var query = ""
    @State private var arrived = false

    var body: some View {
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .failed:
                CantReach { Task { await model.load(app.api) } }.padding(Metrics.gutter)
            case let .ready(help):
                content(help)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationTitle(app.words.legal?.help?["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load(app.api) }
        .task { await model.load(app.api) }
    }

    private func content(_ help: HelpDoc) -> some View {
        let w = app.words.legal?.help
        let found = LegalText.search(help.items, query) { ($0.q, $0.a) }
        return ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(w?["eyebrow"] ?? "").font(Txt.eyebrow).foregroundStyle(Palette.blue)
                        Text(w?["heading"] ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        Text(w?["lede"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                        HStack(spacing: 10) {
                            Glyph(ico: .search).foregroundStyle(Palette.muted)
                            TextField(w?["search"] ?? "", text: $query).font(Txt.body).submitLabel(.search).autocorrectionDisabled()
                        }
                        .padding(.horizontal, 18)
                        .frame(minHeight: 56)
                        .background(.white, in: Capsule())
                        .overlay(Capsule().stroke(Palette.line, lineWidth: 1))
                        .accessibilityLabel(w?["searchLabel"] ?? "")
                    }
                    if !found.words.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            if found.hits.isEmpty { Text(w?["none"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted) }
                            ForEach(found.hits) { h in FaqRow(q: h.q, a: h.a, startOpen: found.hits.count <= 3).id("hit \(h.q) \(query)") }
                        }
                    }
                    tiles(help, w, reader)
                    ForEach(help.sections) { s in
                        VStack(alignment: .leading, spacing: 12) {
                            Text(s.title + ".").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                            ForEach(s.items) { it in FaqRow(q: it.q, a: it.a) }
                        }
                        .id(s.id)
                    }
                    still(w)
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
            .task {
                // to the section the link names, once it's drawn
                guard !arrived, let anchor, help.sections.contains(where: { $0.id == anchor }) else { return }
                arrived = true
                try? await Task.sleep(for: .milliseconds(200))
                withAnimation { reader.scrollTo(anchor, anchor: .top) }
            }
        }
    }

    /// A tile for each section, in the help centre's colours, each a tap away.
    private func tiles(_ help: HelpDoc, _ w: HelpWords?, _ reader: ScrollViewProxy) -> some View {
        let colours = w?.tiles ?? []
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(Array(help.sections.enumerated()), id: \.offset) { i, s in
                let colour = colours.isEmpty ? "sun" : colours[i % colours.count]
                Button { withAnimation { reader.scrollTo(s.id, anchor: .top) } } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(s.title).font(Txt.title).foregroundStyle(Palette.onBackdrop(colour)).multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                        Text(w?.answers(s.items.count) ?? "").font(Txt.label).foregroundStyle(Palette.onBackdrop(colour))
                    }
                    .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
                    .padding(16)
                    .background(Palette.backdrop(colour), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
    }

    /// How to reach us, and the terms.
    private func still(_ w: HelpWords?) -> some View {
        let email = app.config?.supportEmail
        return VStack(alignment: .leading, spacing: 12) {
            Text(w?["stillTitle"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink)
            if let email, let w { Text(w.still(phone: app.config?.phone, email: email)).font(Txt.muted).foregroundStyle(Palette.muted).textSelection(.enabled) }
            PillButton(title: w?["terms"] ?? "", kind: .soft) { nav.go(.legal(doc: "terms", anchor: nil)) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .background(.white, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }
}
