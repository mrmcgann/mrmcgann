import SwiftUI
import TyrebiterKit
@preconcurrency import StripePaymentSheet

/// The member's saved cards (GET and POST /api/cards), and what's being asked or done on the screen.
@MainActor
@Observable
final class SavedCardsModel {
    var mine: SavedCards?
    var failed = false
    var busy = false
    var error: String?
    /// what's just happened ("Your Visa ending 4242 is saved.")
    var said: String?
    /// whose removal is being asked on the screen
    var asking: Int64?

    func load(_ api: TyrebiterAPI) async {
        do {
            mine = try await api.savedCards()
            failed = false
        } catch {
            if mine == nil { failed = true }
        }
    }
}

/// Saved cards (migration 132), the way the reference site's app keeps a member's Payment methods: each card by its brand, last four
/// digits and expiry (Stripe keeps the card itself), adding one in Stripe's own card sheet, and removing one, asked on
/// the screen. Paying with one is the balance's top-up, Face ID, Touch ID or the phone's lock asked first.
struct SavedCardsView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @State private var model = SavedCardsModel()

    private var w: CardsWords? { app.words.cards }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ScreenHead(title: w?.word("title") ?? "", sub: w?.word("lede"))
                if let said = model.said { NoticeBox(text: said, ok: true) }
                if let error = model.error { NoticeBox(text: error) }
                if let mine = model.mine {
                    list(mine)
                    add(mine)
                    facts
                } else if model.failed {
                    CantReach { Task { await model.load(app.api) } }
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.word("menu") ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load(app.api) }
        .task { await model.load(app.api) }
    }

    @ViewBuilder
    private func list(_ mine: SavedCards) -> some View {
        if mine.cards.isEmpty {
            Text(w?.word("none") ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
        } else {
            ForEach(mine.cards) { c in row(c) }
        }
    }

    private func row(_ c: SavedCard) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 14) {
                CardFace(brand: c.brand, last4: c.last4, gone: c.expired)
                VStack(alignment: .leading, spacing: 3) {
                    Text(c.name).font(Txt.strong).foregroundStyle(Palette.ink)
                    let funding = w?.funding(c) ?? ""
                    Text((w?.line(c) ?? "") + (funding.isEmpty ? "" : " · " + funding))
                        .font(Txt.small)
                        .foregroundStyle(c.expired ? Palette.badInk : c.state == "expiring" ? Palette.urgent : Palette.muted)
                    if model.mine?.autobiller == c.id, let note = w?.word("autobiller"), !note.isEmpty {
                        Text(note).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                    if model.asking != c.id {
                        Button { model.asking = c.id } label: { Text(w?.word("remove") ?? "").font(Txt.strong).foregroundStyle(Palette.blue) }
                            .buttonStyle(.plain)
                            .padding(.top, 4)
                    }
                }
                Spacer(minLength: 0)
            }
            if model.asking == c.id {
                VStack(alignment: .leading, spacing: 10) {
                    Text(w?.word("removeAsk", ["card": c.name]) ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
                    Text((model.mine?.autobiller == c.id ? (w?.word("removeAutobiller") ?? "") + " " : "") + (w?.word("removeLead") ?? "")).font(Txt.small).foregroundStyle(Palette.muted)
                    HStack(spacing: 10) {
                        PillButton(title: model.busy ? w?.word("removing") ?? "" : w?.word("removeYes") ?? "", kind: .dark, height: 44) { Task { await remove(c) } }
                            .disabled(model.busy)
                        PillButton(title: w?.word("keepIt") ?? "", kind: .soft, height: 44) { model.asking = nil }
                    }
                }
                .accessibilityElement(children: .contain)
            }
        }
        .padding(16)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
    }

    @ViewBuilder
    private func add(_ mine: SavedCards) -> some View {
        if !mine.adding {
            NoticeBox(text: w?.word("off") ?? "")
        } else if mine.full {
            Text(w?.word("full", ["max": "\(mine.max)"]) ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                PillButton(title: model.busy ? w?.word("adding") ?? "" : w?.word("add") ?? "", icon: .plus, wide: true, height: 54) { Task { await addCard() } }
                    .disabled(model.busy)
                Text(w?.word("addApp") ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(["keep", "own", "reminder", "wallets"], id: \.self) { k in
                Text(w?.word(k) ?? "").font(Txt.small).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.top, 4)
    }

    /// Stripe's own card sheet saves it (or, in test mode without Stripe, a test card's saved at once), then it's kept.
    private func addCard() async {
        model.busy = true
        model.error = nil
        model.said = nil
        defer { model.busy = false }
        do {
            let setup = try await app.api.addCardSheet()
            if setup.added {
                if let c = setup.card { model.said = w?.word("added", ["card": c.name]) }
                await model.load(app.api)
                return
            }
            guard let secret = setup.clientSecret, let intent = setup.setupIntent, let key = member.me?.config?.stripeKey, !key.isEmpty else {
                model.error = w?.word("off")
                return
            }
            var config = PaymentSheet.Configuration()
            config.merchantDisplayName = "Tyrebiter"
            config.apiClient = STPAPIClient(publishableKey: key)
            config.allowsDelayedPaymentMethods = false
            switch await CardSheet.present(PaymentSheet(setupIntentClientSecret: secret, configuration: config)) {
            case .paid:
                if let c = try await app.api.cardAdded(setupIntent: intent) { model.said = w?.word("added", ["card": c.name]) }
                await model.load(app.api)
            case .cancelled:
                break
            case let .failed(message):
                model.error = message
            }
        } catch {
            model.error = member.words(error)
        }
    }

    private func remove(_ c: SavedCard) async {
        model.busy = true
        model.error = nil
        model.said = nil
        defer { model.busy = false }
        do {
            try await app.api.removeCard(id: c.id)
            model.asking = nil
            model.said = w?.word("removed", ["card": c.name])
            await model.load(app.api)
        } catch {
            model.error = member.words(error)
        }
    }
}

/// A card's face: its last four digits on a little card in its brand's colours (never its number).
struct CardFace: View {
    let brand: String
    let last4: String
    var gone = false

    private var colours: [Color] {
        if gone { return [Palette.line, Palette.line] }
        switch brand {
        case "mastercard": return [Palette.tangerine, Palette.coral]
        case "amex": return [Palette.sky, Palette.blue]
        default: return [Palette.blueberry, Palette.blue]
        }
    }

    var body: some View {
        Text(last4)
            .font(Txt.jakarta("ExtraBold", 12, .caption))
            .foregroundStyle(gone ? Palette.muted : .white)
            .padding(6)
            .frame(width: 64, height: 42, alignment: .bottomTrailing)
            .background(LinearGradient(colors: colours, startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityHidden(true)
    }
}
