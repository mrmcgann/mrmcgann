import SwiftUI
import TyrebiterKit

extension MemberSession {
    /// Cards are set up here: Stripe with the key its sheet needs, or test mode.
    var byCard: Bool {
        guard let c = me?.config else { return false }
        return c.testMode || (c.stripe && !(c.stripeKey ?? "").isEmpty)
    }

    /// What's left for Stripe to do with a payment the API's started: a new card in its sheet, or the bank's own check on a
    /// saved one (`authenticate`).
    func withStripe(_ secret: String, authenticate: Bool) async -> CardSheet.Outcome {
        guard let config = me?.config, let key = config.stripeKey, !key.isEmpty else { return .failed(APIFailure.offline.message) }
        return authenticate ? await CardSheet.authenticate(secret, key: key) : await CardSheet.pay(secret, key: key, applePay: config.applePay)
    }
}

/// A payment Stripe's just taken, asked of the API until it's in: now, or a moment later. Nil when it still isn't (Stripe's
/// own message records it then, so they're told it can take a minute). One that's been given straight back is thrown, in the
/// API's words.
@MainActor
func untilItsIn<Bought>(_ ask: @MainActor () async throws -> Bought?) async throws -> Bought? {
    for again in 0..<4 {
        if again > 0 { try? await Task.sleep(for: .milliseconds(1500)) }
        do {
            if let bought = try await ask() { return bought }
        } catch let f as APIFailure where f.code == "given_back" {
            throw f
        } catch {}
    }
    return nil
}

/// Beside paying by card while Stripe isn't answering us (`MeConfig.cardsDown`): said before anyone tries, with a way that still
/// works. `topUp`: topping up without a card is on another screen.
struct CardsDown: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    var topUp = true

    var body: some View {
        if let why = member.me?.config?.cardsDown {
            VStack(alignment: .leading, spacing: 8) {
                NoticeBox(text: why)
                if topUp { Button(app.words.steady?.topUp ?? "") { nav.push(.balance) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()) }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("cards-down")
        }
    }
}

/// Paying for something bought on its own (migration 159; the website's ServicePay): how, one of the ways there are, and the
/// button that pays it: on a business's monthly account, from the balance (and topping it up when it's short), with a saved
/// card, or with a new one. What's bought is asked for as soon as it's paid for, never before.
struct ServicePay: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let due: Double
    /// What's still to put right before it can be bought, asked as they pay it: nothing's charged, and the phone checks nobody,
    /// until there's nothing.
    var wrong: @MainActor () -> String? = { nil }
    /// Asks the API for it, the way they chose.
    let buy: @MainActor (PlanPay) async throws -> ServiceBought
    let done: @MainActor (ServiceBought) async -> Void

    @State private var ways: ServiceWays?
    @State private var loadProblem: String?
    /// How they've chosen to pay; nil is the usual way (`ServiceWays.way`).
    @State private var chosen: PlanPay?
    @State private var busy = false
    @State private var problem: String?
    /// Paid, or still being taken by the bank, and not here yet.
    @State private var note: String?

    var body: some View {
        Group {
            if let ways {
                paying(ways)
            } else if let loadProblem {
                NoticeBox(text: loadProblem)
            } else {
                LoadingView()
            }
        }
        // coming back from topping up picks up the new balance
        .onAppear { Task { await load() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("service-pay")
    }

    private func load() async {
        do {
            ways = try await app.api.serviceWays()
            loadProblem = nil
        } catch {
            if ways == nil { loadProblem = member.words(error) }
        }
    }

    private func able(_ way: PlanPay, _ v: ServiceWays) -> Bool { v.all(byCard: member.byCard).contains(way) && v.can(due, way) }

    private func paying(_ v: ServiceWays) -> some View {
        let w = app.words.services, cards = app.words.cards, account = app.words.invoicing
        let way = v.way(due, picked: chosen), ready = able(way, v)
        return VStack(alignment: .leading, spacing: 10) {
            Text(w?["how"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(v.all(byCard: member.byCard), id: \.self) { each in
                let can = able(each, v)
                RadioRow(label: title(each, v), on: way == each && can, under: savedCard(each, v).flatMap { cards?.line($0) }) {
                    chosen = each
                    problem = nil
                }
                .disabled(!can)
                .opacity(can ? 1 : 0.6)
            }
            if way.isCard { CardsDown() }
            if let a = v.account, let account, a.hold || !able(.account, v) {
                Text(a.hold ? account["held"] : account.full(a.room ?? 0)).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if !ready {
                Text(w?.short(max(v.balance, 0)) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                Button(w?["topUp"] ?? "") { nav.push(.balance) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            if let problem { NoticeBox(text: problem) }
            if let note { NoticeBox(text: note, ok: true) }
            PillButton(title: (busy ? w?["busy"] : w?.go(due, way)) ?? "", wide: true) { Task { await pay(v, way) } }
                .disabled(busy || !ready)
                .accessibilityIdentifier("service-go")
            Text(w?[way == .account ? "accountNote" : "gst"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
    }

    private func savedCard(_ way: PlanPay, _ v: ServiceWays) -> SavedCard? {
        guard case let .saved(card) = way else { return nil }
        return v.cards.first { $0.id == card }
    }

    private func title(_ way: PlanPay, _ v: ServiceWays) -> String {
        switch way {
        case .account: app.words.invoicing?["option"] ?? ""
        case .balance: app.words.services?.fromBalance(v.balance) ?? ""
        case .saved: savedCard(way, v)?.name ?? ""
        case .newCard: app.words.cards?.payWord(member.me?.config?.applePay == nil ? "newCard" : "newApple") ?? ""
        }
    }

    /// Pays for one the way they chose. A saved card has the phone's own check first, and the bank's in Stripe's screen when
    /// it wants one.
    private func pay(_ v: ServiceWays, _ way: PlanPay) async {
        guard !busy, able(way, v) else { return }
        problem = wrong()
        note = nil
        guard problem == nil else { return }
        busy = true
        defer { busy = false }
        do {
            if let card = savedCard(way, v) {
                guard await PhoneCheck.ask(app.words.cards?.payWord("reason", ["amount": Words.moneyAuto(due), "card": card.name]) ?? "") else { return }
            }
            let started = try await buy(way)
            if started.processing {
                note = started.said
                return
            }
            guard let secret = started.clientSecret, let intent = started.intentId else {
                await done(started)
                return
            }
            switch await member.withStripe(secret, authenticate: started.authenticate) {
            case .paid: break
            case .cancelled: return
            case let .failed(message):
                problem = message
                return
            }
            let bought = try await untilItsIn { () -> ServiceBought? in
                let answer = try await app.api.confirmService(intent)
                return answer.ok ? answer : nil
            }
            if let bought { await done(bought) } else { note = app.words.cards?.payWord("through") }
        } catch {
            problem = member.words(error)
            await load()
        }
    }
}
