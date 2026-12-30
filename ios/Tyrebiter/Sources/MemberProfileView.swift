import SwiftUI
import TyrebiterKit

@MainActor
@Observable
final class MemberProfileModel {
    enum State { case loading, ready(MemberProfile), missing, failed }
    var state: State = .loading
    var page = 1

    func load(_ api: TyrebiterAPI, _ name: String) async {
        let clean = name.trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty, clean.count <= 40 else {
            state = .missing
            return
        }
        do {
            state = .ready(try await api.member(clean, page: page))
        } catch {
            if case .ready = state { return }
            // (it only couldn't be reached, unless the API says there's nobody by that name)
            state = (error as? APIError) == .notFound ? .missing : .failed
        }
    }
}

/// A member's page: who they are on Tyrebiter (their member name), their feedback from the people they've traded with,
/// 20 at a time, and what they're selling now.
struct MemberProfileView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(Navigator.self) private var nav
    @Environment(\.appWindow) private var window
    let name: String
    @State private var model = MemberProfileModel()

    var body: some View {
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .missing:
                EmptyBox(title: "We can't find that member.", sub: "They may have changed their member name, or it's spelt differently.") {
                    PillButton(title: "Go back") { dismiss() }
                }
                .padding(Metrics.gutter)
            case .failed:
                CantReach { Task { await model.load(app.api, name) } }.padding(Metrics.gutter)
            case let .ready(m):
                page(m)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api, name) }
        .task(id: "\(name) \(model.page)") { await model.load(app.api, name) }
    }

    private func page(_ m: MemberProfile) -> some View {
        let words = app.words.feedback
        return ScrollView {
            // who they are, their feedback (down the right of a wide window), and what they're selling
            TwoColumns(window, spacing: 22) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Member").font(Txt.eyebrow).foregroundStyle(Palette.grapeInk)
                    Text(m.name).font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    let since = Words.sinceLine(m.since)
                    let facts = [since.isEmpty ? nil : since, m.business ? app.words.account?.membership?["label"] : nil, m.idVerified ? "ID verified" : nil,
                                 m.mobileVerified ? "Mobile verified" : nil].compactMap { $0 }
                    Text(facts.joined(separator: " · ")).font(Txt.muted).foregroundStyle(Palette.muted)
                    if m.suspended {
                        NoticeBox(text: "This member's account is suspended.")
                    } else {
                        FavouriteSellerButton(name: m.name, hint: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(Words.feedbackLine(m.summary)).font(Txt.h).foregroundStyle(Palette.ink)
                        FlowLayout(spacing: 8) {
                            ForEach(words?.ratings ?? [], id: \.key) { r in
                                TagView(label: "\(r.label) \(count(m.summary, r.key))", colour: Palette.tone(r.tone), ink: Palette.onTone(r.tone))
                            }
                        }
                        (Text("Feedback is left by the other person after a sale on Tyrebiter, and anyone can reply once. ")
                            + Text("How feedback works").foregroundColor(Palette.blue))
                            .font(Txt.small).foregroundStyle(Palette.muted)
                            .onTapGesture { nav.go(.help(anchor: "h-feedback")) }
                            .accessibilityAddTraits(.isLink)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(20)
                    .filled(Palette.panel, radius: Metrics.soft)
                    VStack(alignment: .leading, spacing: 12) {
                        if m.feedback.isEmpty {
                            Text(model.page > 1 ? "No feedback on this page." : "No feedback yet.").font(Txt.strong).foregroundStyle(Palette.ink)
                        }
                        ForEach(m.feedback) { f in row(f, m.name) }
                        HStack(spacing: 10) {
                            if model.page > 1 { PillButton(title: "Newer", kind: .soft, height: 44) { model.page -= 1 } }
                            if m.feedback.count == 20 { PillButton(title: "Older", kind: .soft, height: 44) { model.page += 1 } }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 14) {
                    if !m.lots.isEmpty {
                        Text("Selling now.").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        CardGrid(rows: window.side ? 26 : 14) {
                            ForEach(m.lots) { lot in
                                NavigationLink(value: Route.listing(id: lot.id)) { LotCardView(lot: lot, brand: false) }
                                    .buttonStyle(PressStyle())
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
    }

    private func count(_ s: FeedbackSummary, _ key: String) -> Int {
        switch key {
        case "positive": s.positive
        case "neutral": s.neutral
        case "negative": s.negative
        default: 0
        }
    }

    private func row(_ f: FeedbackRow, _ name: String) -> some View {
        let r = app.words.feedback?.rating(f.rating)
        let tone = r?.tone ?? "var(--panel2)"
        let from = f.fromRole == "buyer" ? "their buyer" : "their seller"
        let parts = ["From \(from) \(f.fromName ?? "")", f.lotTitle, Words.dateLong(f.createdAt)].compactMap { $0 }
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                TagView(label: r?.label ?? f.rating, colour: Palette.tone(tone), ink: Palette.onTone(tone))
                Text(f.comment).font(Txt.body).foregroundStyle(Palette.ink)
            }
            Text(parts.joined(separator: " · ") + (f.editedAt != nil ? " (changed)" : "")).font(Txt.small).foregroundStyle(Palette.muted)
            if let reply = f.reply {
                (Text("\(name) replied: ").font(Txt.label) + Text(reply)).font(Txt.muted).foregroundStyle(Palette.ink)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.bg, radius: Metrics.soft)
        .overlay(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }
}
