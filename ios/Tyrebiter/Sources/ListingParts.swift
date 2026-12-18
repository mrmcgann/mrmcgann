import SwiftUI
import TyrebiterKit

/// Ask the seller a question: the member's own questions and their answers, and the form. The answer shows on the
/// listing for everyone.
struct QuestionBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let lotId: Int64
    let open: Bool
    let mine: [LotMe.Question]
    let asked: () async -> Void
    @State private var text = ""
    @State private var busy = false
    @State private var msg: Say?

    var body: some View {
        let w = app.words.buy?.question ?? WordSet()
        VStack(alignment: .leading, spacing: 12) {
            if !mine.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(w["mine"]).font(Txt.strong).foregroundStyle(Palette.ink)
                    ForEach(Array(mine.enumerated()), id: \.offset) { _, q in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(q.question).font(Txt.body).foregroundStyle(Palette.ink)
                            Text(q.answer ?? w["waiting"]).font(Txt.muted).foregroundStyle(Palette.muted)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(18)
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
            }
            if open {
                Text(w["label"]).font(Txt.label).foregroundStyle(Palette.ink)
                TextEditor(text: $text)
                    .font(Txt.body)
                    .frame(minHeight: 96)
                    .padding(8)
                    .scrollContentBackground(.hidden)
                    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text(w["placeholder"]).font(Txt.body).foregroundStyle(Palette.muted).padding(16).allowsHitTesting(false)
                        }
                    }
                    .onChange(of: text) { _, now in if now.count > 600 { text = String(now.prefix(600)) } }
                    .accessibilityLabel(w["label"])
                Text(w["hint"]).font(Txt.small).foregroundStyle(Palette.muted)
                if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
                let short = text.trimmingCharacters(in: .whitespacesAndNewlines).count < 8
                PillButton(title: busy ? "Sending…" : "Send question", height: 48) { Task { await ask() } }
                    .disabled(busy || short)
                    .opacity(busy || short ? 0.5 : 1)
            } else {
                Text(w["closed"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
        }
    }

    private func ask() async {
        guard member.signedIn else {
            nav.signIn(then: .listing(id: lotId))
            return
        }
        busy = true
        defer { busy = false }
        msg = nil
        do {
            try await app.api.ask(lotId, question: text)
            msg = Say(ok: true, text: app.words.buy?.question["sent"] ?? "")
            text = ""
            await asked()
        } catch {
            msg = Say(ok: false, text: member.words(error))
        }
    }
}

/// "Add to favourite sellers": the member hears when this seller lists something new. Not shown on their own listings
/// or page.
struct FavouriteSellerButton: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let name: String
    var hint = false
    @State private var state: FavouriteState?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !member.signedIn {
                button(on: false) { nav.signIn() }
            } else if let s = state, !s.isSelf {
                button(on: s.on) { Task { await flip(s) } }
                    .disabled(busy)
                if let error {
                    Text(error).font(Txt.small).foregroundStyle(Palette.badInk)
                } else if s.on {
                    Text("We'll tell you when \(name) lists something new. Tap again to remove them.").font(Txt.small).foregroundStyle(Palette.muted)
                } else if hint {
                    Text(app.words.remind?.favouriteHint ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
        }
        .task(id: "\(name) \(member.signedIn)") {
            guard member.signedIn else {
                state = nil
                return
            }
            do {
                state = try await app.api.favouriteState(name) ?? FavouriteState()
            } catch {
                state = nil
            }
        }
    }

    private func button(on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Glyph(ico: on ? .heartOn : .heart, size: 18)
                Text(on ? "In your favourite sellers" : "Add to favourite sellers").font(Txt.strong)
            }
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(on ? Palette.berry.opacity(0.18) : Palette.panel, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func flip(_ s: FavouriteState) async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            try await app.api.favourite(name, on: !s.on)
            state = FavouriteState(on: !s.on, isSelf: s.isSelf)
        } catch {
            self.error = member.words(error)
        }
    }
}

/// Report a concern about a listing to our team: signed-in members only.
struct ReportButton: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let lotId: Int64
    @State private var open = false
    @State private var sent = false

    var body: some View {
        let w = app.words.buy?.report ?? WordSet()
        Group {
            if sent {
                Text(w["sent"]).font(Txt.small).foregroundStyle(Palette.okInk)
            } else {
                Button(w["link"]) {
                    if member.signedIn { open = true } else { nav.signIn(then: .listing(id: lotId)) }
                }
                .font(Txt.label)
                .foregroundStyle(Palette.muted)
            }
        }
        .sheet(isPresented: $open) {
            ReportSheet(lotId: lotId) {
                open = false
                sent = true
            } close: { open = false }
        }
    }
}

struct ReportSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let lotId: Int64
    let done: () -> Void
    let close: () -> Void
    @State private var kind = ""
    @State private var details = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let w = app.words.buy?.report ?? WordSet()
        let kinds = w.list("kinds")
        SheetPage(title: w["title"], close: close) {
            Text(w["line"]).font(Txt.body).foregroundStyle(Palette.ink2)
            Text("What's the concern?").font(Txt.label).foregroundStyle(Palette.ink)
            Picker("What's the concern?", selection: $kind) {
                ForEach(kinds, id: \.self) { Text($0).tag($0) }
            }
            .pickerStyle(.menu)
            .tint(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8)
            .frame(minHeight: 52)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            Text("Details").font(Txt.label).foregroundStyle(Palette.ink)
            TextEditor(text: $details)
                .font(Txt.body)
                .frame(minHeight: 120)
                .padding(8)
                .scrollContentBackground(.hidden)
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityLabel("Details")
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? "Sending…" : "Send report", wide: true) { Task { await send(kinds) } }
                .disabled(busy)
            PillButton(title: "Cancel", kind: .soft, wide: true, action: close)
        }
        .onAppear { if kind.isEmpty { kind = kinds.first ?? "" } }
    }

    private func send(_ kinds: [String]) async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            try await app.api.report(lotId, kind: kind.isEmpty ? (kinds.first ?? "") : kind, details: details)
            done()
        } catch {
            self.error = member.words(error)
        }
    }
}
