import SwiftUI
import UIKit
import LocalAuthentication
import TyrebiterKit
@preconcurrency import StripePaymentSheet

private func signed(_ n: Double) -> String { n < 0 ? "−" + Words.moneyAuto(-n) : Words.moneyAuto(n) }

/// How to pay us by bank transfer or PayID: the exact amount, the reference that matches it to the member, our account,
/// each with a copy button, and the warning to check before paying (our details never change by email).
struct PayBox: View {
    @Environment(AppModel.self) private var app
    let amount: Double
    let reference: String
    let bank: Bank
    var note: String?

    private struct Row: Identifiable {
        let k: String
        let v: String
        let copy: String
        var highlight = false
        var id: String { k }
    }

    private var rows: [Row] {
        var rows = [
            Row(k: "Amount", v: Words.money(amount, cents: amount.rounded() != amount), copy: Words.plain(amount)),
            Row(k: "Reference", v: reference, copy: reference, highlight: true),
            Row(k: "Account name", v: bank.name, copy: bank.name),
            Row(k: "BSB", v: bank.bsb, copy: bank.bsb.filter(\.isNumber)),
            Row(k: "Account number", v: bank.account, copy: bank.account.filter(\.isNumber)),
        ]
        if let payId = bank.payId, !payId.isEmpty { rows.append(Row(k: "Or PayID", v: payId, copy: payId)) }
        return rows
    }

    var body: some View {
        let check = app.words.balance?.check ?? []
        VStack(alignment: .leading, spacing: 10) {
            ForEach(rows) { r in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.k).font(Txt.small).foregroundStyle(Palette.muted)
                        Text(r.v).font(r.highlight ? Txt.jakarta("ExtraBold", 20, .title3) : Txt.strong).foregroundStyle(Palette.ink).textSelection(.enabled)
                    }
                    Spacer(minLength: 8)
                    CopyButton(value: r.copy, label: r.k)
                }
                .padding(12)
                .background(r.highlight ? Palette.sun.opacity(0.35) : Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            (Text(check.first ?? "").font(Txt.label) + Text(check.count > 1 ? check[1] : "").font(Txt.small))
                .foregroundStyle(Palette.badInk)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.badBg, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            if let note, !note.isEmpty { Text(note).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }
}

/// Topping up the balance (migration 50): how much, how to pay, and the fee before paying. PayID or a bank transfer shows
/// our details and the reference that matches it; a card is paid in Stripe's own card sheet (we never see the card), or
/// at once in test mode without Stripe; or (migration 132) a saved card in a tap, Face ID, Touch ID or the phone's own
/// lock asked first, as the reference site's app asks. Joining's last step and the balance screen.
struct TopUpBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    var compact = false
    /// The balance's rules, when the screen has them (otherwise they're read here).
    var settings: [String: JSON]?
    /// The balance now: in debt, what's owed can be paid exactly, below the usual least (migration 133, as the reference site's).
    var balance: Double?
    /// paid: on the balance now; otherwise waiting for the transfer.
    let done: (Bool) -> Void
    @State private var amount = ""
    @State private var method: String?
    @State private var waiting: Topup?
    @State private var error: String?
    @State private var busy = false
    @State private var rules = BalanceRules()
    /// The member's saved cards in date (migration 132), the one used last first, and the one chosen: nil is the one
    /// used last, 0 a new card in Stripe's sheet.
    @State private var saved: [SavedCard] = []
    @State private var pick: Int64?
    /// what to tell them while their bank's still processing it
    @State private var note: String?

    private var bank: Bank? { member.me?.config?.bank.flatMap { $0.ready ? $0 : nil } }
    private var cw: CardsWords? { app.words.cards }
    /// The saved card it'll be paid with (nil: a new card in Stripe's sheet).
    private var savedCard: SavedCard? {
        if pick == 0 { return nil }
        return saved.first { $0.id == pick } ?? saved.first
    }

    /// A card (Stripe's card sheet, or test mode), PayID and a bank transfer, as they're set up.
    private var methods: [String] {
        var m: [String] = []
        let config = member.me?.config
        if config?.testMode == true || (config?.stripe == true && !(config?.stripeKey ?? "").isEmpty) { m.append("card") }
        if let bank, !(bank.payId ?? "").isEmpty { m.append("payid") }
        if bank != nil { m.append("bank") }
        return m
    }

    private var chosen: String? { method.flatMap { methods.contains($0) ? $0 : nil } ?? methods.first }
    private var n: Double { Words.round2(JSON.string(amount.filter { "0123456789.".contains($0) }).jsNumber) }
    /// The least that can go on: what's owed when that's less than the usual least.
    private var least: Double { rules.least(balance: balance) }
    /// What's owed, when the balance is below zero and it can be paid in one top-up.
    private var owed: Double? {
        guard let b = balance, b < 0 else { return nil }
        let o = Words.round2(-b)
        return o <= rules.maxTopup ? o : nil
    }
    private var ok: Bool { n >= least && n <= rules.maxTopup }
    private var fee: Double { ok ? rules.fee(n) : 0 }

    var body: some View {
        Group {
            if let w = waiting, let bank {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Send \(Words.moneyAuto(w.total)) with the reference \(w.reference).").font(Txt.strong).foregroundStyle(Palette.ink)
                    PayBox(amount: w.total, reference: w.reference, bank: bank, note: app.words.balance?.arrives)
                    Button("Top up a different way") { waiting = nil }.font(Txt.strong).foregroundStyle(Palette.blue)
                }
            } else {
                form
            }
        }
        .task {
            if let settings { rules = BalanceRules(settings) } else if let b = try? await app.api.balance() { rules = b.rules }
            member.minTopup = rules.minTopup
            if amount.isEmpty { amount = Words.plain(max(owed ?? rules.minTopup, least)) }
            if methods.contains("card"), let mine = try? await app.api.savedCards() { saved = mine.payable }
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("How much").font(Txt.label).foregroundStyle(Palette.ink)
            let chips = ((owed.map { [$0] } ?? []) + [rules.minTopup, 20, 50, 100]).reduce(into: [Double]()) { all, c in if c >= least && !all.contains(c) { all.append(c) } }
            ChipRow(choices: chips.map { (value: $0, label: Words.moneyAuto($0)) }, selected: n) { amount = Words.plain($0) }
            FieldBox(label: "Amount in dollars", text: $amount, kind: .decimal)
            if !methods.isEmpty {
                Text("Pay by").font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: methods.map { (value: $0, label: app.words.balance?.methods[$0] ?? $0) }, selected: chosen ?? "") { method = $0 }
            }
            if chosen == "card" { cardChoice }
            VStack(spacing: 8) {
                sumRow("Onto your balance", ok ? Words.moneyAuto(n) : "–")
                sumRow("Top-up fee", ok ? Words.moneyAuto(fee) : "–")
                Divider()
                sumRow("You pay", ok ? Words.moneyAuto(n + fee) : "–", strong: true)
                Text("\(rules.feeLine) Including GST.").font(Txt.small).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(16)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            if let error { NoticeBox(text: error) }
            if let note { NoticeBox(text: note, ok: true) }
            if methods.isEmpty { NoticeBox(text: "Topping up isn't available right now. Try again soon.") }
            PillButton(title: busy ? "One moment…" : ok ? "Top up \(Words.moneyAuto(n))" : "Top up", wide: true, height: compact ? 54 : 58) { Task { await go() } }
                .disabled(busy || !ok || chosen == nil)
                .opacity(busy || !ok || chosen == nil ? 0.5 : 1)
        }
    }

    private func sumRow(_ k: String, _ v: String, strong: Bool = false) -> some View {
        HStack {
            Text(k).font(strong ? Txt.strong : Txt.muted).foregroundStyle(strong ? Palette.ink : Palette.muted)
            Spacer()
            Text(v).font(strong ? Txt.price : Txt.strong).foregroundStyle(Palette.ink)
        }
    }

    private func go() async {
        guard ok else {
            error = n < least ? "Top up at least \(Words.moneyAuto(least))." : "Top up at most \(Words.moneyAuto(rules.maxTopup)) at a time."
            return
        }
        guard let chosen else { return }
        busy = true
        defer { busy = false }
        error = nil
        note = nil
        if chosen == "card" {
            if let c = savedCard { await pay(with: c) } else { await card() }
            return
        }
        do {
            let started = try await app.api.topUp(amount: n, method: chosen)
            if started.paid {
                done(true)
            } else {
                waiting = started.topup
                done(false)
            }
        } catch {
            self.error = member.words(error)
        }
    }
}

extension TopUpBox {
    /// Paying by card: each saved card in date (the one used last chosen first), a new card in Stripe's sheet (with
    /// Apple Pay when it's set up), and Saved cards a tap away.
    @ViewBuilder
    fileprivate var cardChoice: some View {
        if let cw {
            VStack(alignment: .leading, spacing: 8) {
                if !saved.isEmpty {
                    Text(cw.payWord("which")).font(Txt.label).foregroundStyle(Palette.ink)
                    ForEach(saved) { c in
                        CardChoiceRow(title: c.name, sub: cw.line(c), on: savedCard?.id == c.id) { pick = c.id }
                    }
                    CardChoiceRow(title: cw.payWord(member.me?.config?.applePay == nil ? "newCard" : "newApple"), sub: nil, on: savedCard == nil) { pick = 0 }
                }
                // joining's sheet has nowhere to go: Saved cards is on My Tyrebiter
                if !compact {
                    NavigationLink(value: Route.savedCards) {
                        Text((saved.isEmpty ? cw.payWord("save") : cw.payWord("manage")) + " ›").font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    /// A saved card: the phone's own check first (Face ID, Touch ID or its passcode), then charged; the bank's own check
    /// in Stripe's screen when it wants one, then recorded once Stripe says it's paid (its webhook records it too).
    fileprivate func pay(with c: SavedCard) async {
        let reason = cw?.payWord("reason", ["amount": Words.moneyAuto(n + fee), "card": c.name]) ?? ""
        guard await PhoneCheck.ask(reason) else { return }
        do {
            let r = try await app.api.savedCardTopUp(amount: n, card: c.id)
            if r.paid {
                done(true)
            } else if r.authenticate, let secret = r.clientSecret, let key = member.me?.config?.stripeKey, !key.isEmpty {
                switch await CardSheet.authenticate(secret, key: key) {
                case .paid:
                    if let intent = r.intentId, (try? await app.api.confirmCardTopUp(intent)) == true { done(true) } else { note = cw?.payWord("checking") }
                case .cancelled:
                    break
                case let .failed(message):
                    error = message
                }
            } else if r.processing {
                note = r.said
            } else {
                error = APIFailure.offline.message
            }
        } catch {
            self.error = member.words(error)
        }
    }

    /// A card top-up: Stripe's card sheet over the app, then the top-up is recorded once Stripe says it's paid (its
    /// webhook records it too, so it counts once either way). Paid at once in test mode without Stripe.
    fileprivate func card() async {
        do {
            let started = try await app.api.cardTopUp(amount: n)
            if started.paid {
                done(true)
                return
            }
            guard let secret = started.clientSecret, let key = member.me?.config?.stripeKey, !key.isEmpty else {
                error = "Card top-ups aren't available right now. Use PayID or a bank transfer."
                return
            }
            var config = PaymentSheet.Configuration()
            config.merchantDisplayName = "Tyrebiter"
            config.apiClient = STPAPIClient(publishableKey: key)
            config.allowsDelayedPaymentMethods = false
            // Apple Pay beside a new card (migration 132), once its merchant id is set up
            if let merchant = member.me?.config?.applePay { config.applePay = .init(merchantId: merchant, merchantCountryCode: "AU") }
            switch await CardSheet.present(PaymentSheet(paymentIntentClientSecret: secret, configuration: config)) {
            case .paid:
                if let intent = started.intentId { _ = try? await app.api.confirmCardTopUp(intent) }
                done(true)
            case .cancelled:
                break
            case let .failed(message):
                error = message
            }
        } catch {
            self.error = member.words(error)
        }
    }
}

/// A saved card's payment choice: its name and expiry, chosen like a radio button.
struct CardChoiceRow: View {
    let title: String
    let sub: String?
    let on: Bool
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            HStack(spacing: 12) {
                ZStack {
                    Circle().stroke(on ? Palette.ink : Palette.line, lineWidth: 2).frame(width: 22, height: 22)
                    if on { Circle().fill(Palette.ink).frame(width: 12, height: 12) }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(Txt.strong).foregroundStyle(Palette.ink)
                    if let sub, !sub.isEmpty { Text(sub).font(Txt.small).foregroundStyle(Palette.muted) }
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(on ? Palette.ink : Palette.line, lineWidth: 1.5))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

/// The phone's own check before a saved card is charged (migration 132), as the reference site's app uses Face ID or Touch ID to
/// pay: Face ID, Touch ID, or the phone's passcode when they can't be used. A phone with no passcode has nothing to ask.
/// The phone shows its own prompt, so this runs off the main actor with a context of its own.
enum PhoneCheck {
    /// Passed (or nothing to ask); false when they cancelled or it didn't recognise them.
    nonisolated static func ask(_ reason: String) async -> Bool {
        let context = LAContext()
        context.localizedCancelTitle = "Cancel"
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return true }
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        } catch {
            return false
        }
    }
}

/// What Stripe shows the bank's own check over (3D Secure): whatever's on top.
@MainActor
final class BankCheckContext: NSObject, STPAuthenticationContext {
    let from: UIViewController

    init(from: UIViewController) {
        self.from = from
        super.init()
    }

    func authenticationPresentingViewController() -> UIViewController { from }
}

/// Stripe's card sheet, shown over whatever's on screen (joining's sheet included).
@MainActor
enum CardSheet {
    enum Outcome: Sendable { case paid, cancelled, failed(String) }

    /// The screen on top, to show Stripe's over.
    static func top() -> UIViewController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        guard var top = (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController else { return nil }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    /// A saved card's payment the bank wants to check (3D Secure, migration 132): Stripe's own screen for it, then paid,
    /// cancelled, or why it failed.
    static func authenticate(_ secret: String, key: String) async -> Outcome {
        guard let from = top() else { return .failed(APIFailure.offline.message) }
        let handler = STPPaymentHandler.shared()
        handler.apiClient = STPAPIClient(publishableKey: key)
        let context = BankCheckContext(from: from)
        return await withCheckedContinuation { (done: CheckedContinuation<Outcome, Never>) in
            handler.handleNextAction(paymentIntentClientSecret: secret, authenticationContext: context, returnURL: nil) { @Sendable status, _, error in
                switch status {
                case .succeeded: done.resume(returning: .paid)
                case .canceled: done.resume(returning: .cancelled)
                default: done.resume(returning: .failed(error?.localizedDescription ?? APIFailure.offline.message))
                }
            }
        }
    }

    static func present(_ sheet: PaymentSheet) async -> Outcome {
        guard let from = top() else { return .failed(APIFailure.offline.message) }
        return await withCheckedContinuation { (done: CheckedContinuation<Outcome, Never>) in
            sheet.present(from: from) { result in
                switch result {
                case .completed: done.resume(returning: .paid)
                case .canceled: done.resume(returning: .cancelled)
                case let .failed(error): done.resume(returning: .failed(error.localizedDescription))
                }
            }
        }
    }
}

@MainActor
@Observable
final class BalanceModel {
    var balance: Balance?
    /// Refunds of our fees (migration 142), newest first.
    var refunds: [FeeRefund] = []
    var failed = false

    func load(_ api: TyrebiterAPI) async {
        do {
            balance = try await api.balance()
            failed = false
        } catch {
            if balance == nil { failed = true }
        }
        if let r = try? await api.refunds() { refunds = r }
    }
}

/// The member's Tyrebiter balance, the reference site's way: authentication by a top-up, what it's paid for, the top-ups waiting
/// for a transfer, and taking it back to their bank.
struct BalanceView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    @State private var model = BalanceModel()
    @State private var message: (text: String, ok: Bool)?
    @State private var busy = false
    @State private var wAmount = ""
    @State private var wName = ""
    @State private var wBsb = ""
    @State private var wAccount = ""

    var body: some View {
        Group {
            if let b = model.balance {
                content(b)
            } else if model.failed {
                CantReach { Task { await model.load(app.api) } }.padding(Metrics.gutter)
            } else {
                LoadingView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationTitle("Balance")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load(app.api) }
        .task {
            await model.load(app.api)
            if wName.isEmpty { wName = member.profile?.fullName ?? "" }
        }
    }

    private func content(_ b: Balance) -> some View {
        let rules = b.rules
        let authed = b.authenticatedAt != nil
        let name = member.profile?.firstName ?? ""
        return ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                ScreenHead(title: "Your balance.", sub: app.words.balance?.pays)
                if let message { NoticeBox(text: message.text, ok: message.ok) }
                VStack(alignment: .leading, spacing: 8) {
                    Text(name.isEmpty ? "Your balance" : "\(name)'s balance").font(Txt.label).foregroundStyle(.white.opacity(0.8))
                    Text(signed(b.balance)).font(Txt.jakarta("ExtraBold", 44, .largeTitle)).tracking(-2).foregroundStyle(.white)
                    Text(b.balance < 0 ? (owes(b) ?? "Top up to clear it before you list again.") : authed ? "Spend it on listing fees and promotions, or take it back."
                         : "Top up at least \(Words.moneyAuto(rules.minTopup)) to get authenticated.")
                        .font(Txt.small).foregroundStyle(.white.opacity(0.85))
                    TagView(label: authed ? "★ Authenticated since \(Words.day(b.authenticatedAt))" : "Not authenticated yet", colour: authed ? Palette.lime : .white)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(24)
                .background(Palette.ink, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
                VStack(alignment: .leading, spacing: 10) {
                    Text(authed ? "You're authenticated." : "Get authenticated to").font(Txt.title).foregroundStyle(Palette.ink)
                    Unlocks()
                    if !authed { Text("\(rules.authenticateLine) \(app.words.authFree)").font(Txt.small).foregroundStyle(Palette.muted) }
                }
                section(authed ? "Top up." : "Top up \(Words.moneyAuto(rules.minTopup)) or more.") {
                    TopUpBox(settings: b.settings, balance: b.balance) { paid in
                        Task {
                            await model.load(app.api)
                            await member.load()
                            if paid { message = ("Your top-up is on your balance.", true) }
                        }
                    }
                }
                if let w = app.words.autobiller {
                    // Autobiller (migration 133): what it does or which card it charges; it's managed on the website, as the reference site's is
                    section("\(w.word("manage")).") {
                        Text(AutobillerLines.balanceLine(b.autobiller, words: w)).font(Txt.muted).foregroundStyle(Palette.muted)
                        Button("\(b.autobiller?.on == true ? w.word("onWebsite") : w.word("setUp")) ›") { openURL(app.web("/account/autobiller")) }
                            .font(Txt.strong).foregroundStyle(Palette.blue)
                            .accessibilityHint(w.word("onWebsite"))
                    }
                }
                if !b.pending.isEmpty, let bank = member.me?.config?.bank, bank.ready {
                    section("Waiting for your payment.") {
                        ForEach(b.pending) { p in
                            Panel {
                                Text("\(Words.moneyAuto(p.total)) by \(app.words.balance?.methods[p.method] ?? p.method), started \(Words.day(p.at))")
                                    .font(Txt.strong).foregroundStyle(Palette.ink)
                                PayBox(amount: p.total, reference: p.reference, bank: bank)
                                Button("Cancel this top-up") { Task { await post { try await app.api.cancelTopUp(p.id) } } }
                                    .font(Txt.strong).foregroundStyle(Palette.blue).disabled(busy)
                            }
                        }
                    }
                }
                section("What's on it.") {
                    if b.entries.isEmpty {
                        Text("Nothing yet. Your top-ups, listing fees and success fees show here.").font(Txt.muted).foregroundStyle(Palette.muted)
                    } else {
                        VStack(spacing: 0) {
                            ForEach(b.entries) { e in
                                HStack(alignment: .firstTextBaseline, spacing: 10) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(app.words.balance?.entries[e.kind] ?? e.kind).font(Txt.strong).foregroundStyle(Palette.ink)
                                        Text([Words.day(e.at), e.note].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                                            .font(Txt.small).foregroundStyle(Palette.muted)
                                    }
                                    Spacer()
                                    Text(e.amount < 0 ? signed(e.amount) : "+" + Words.moneyAuto(e.amount)).font(Txt.strong)
                                        .foregroundStyle(e.amount < 0 ? Palette.badInk : Palette.okInk)
                                }
                                .padding(.vertical, 10)
                                Divider()
                            }
                        }
                    }
                }
                section("Take it back.") {
                    Text("\(rules.withdrawLine) We pay it into an account in your name, usually the next business day.").font(Txt.muted).foregroundStyle(Palette.muted)
                    if let o = b.open {
                        Panel {
                            Text("\(Words.moneyAuto(o.payout)) on its way to the account ending \(String(o.account.suffix(3))).").font(Txt.strong).foregroundStyle(Palette.ink)
                            Text("Asked for \(Words.day(o.at)): \(Words.moneyAuto(o.amount)) less the \(Words.moneyAuto(o.fee)) fee.").font(Txt.small).foregroundStyle(Palette.muted)
                            Button("Cancel it") { Task { await post { try await app.api.cancelWithdrawal(o.id) } } }
                                .font(Txt.strong).foregroundStyle(Palette.blue).disabled(busy)
                        }
                    } else if b.balance >= rules.leastWithdrawal {
                        withdrawForm(b, rules)
                    } else {
                        Text("You can withdraw once your balance is \(Words.moneyAuto(rules.leastWithdrawal)) or more.").font(Txt.muted).foregroundStyle(Palette.muted)
                    }
                    ForEach(b.withdrawals.filter { $0.status != "requested" }) { x in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(x.status == "paid" ? "Paid to your bank" : "Cancelled").font(Txt.strong).foregroundStyle(Palette.ink)
                                Text("\(Words.day(x.paidAt ?? x.at)) · account \(x.account)").font(Txt.small).foregroundStyle(Palette.muted)
                            }
                            Spacer()
                            Text(Words.moneyAuto(x.payout)).font(Txt.strong).foregroundStyle(Palette.ink)
                        }
                    }
                }
                // refunds of our fees (migration 142): where each went, why, and where it's written down
                if !model.refunds.isEmpty { RefundsList(refunds: model.refunds) }
                section("GST receipts.") {
                    Text(app.words.balance?.gstLine ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                    Button("See them on the website ›") { openURL(app.web("/account/balance")) }.font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func withdrawForm(_ b: Balance, _ rules: BalanceRules) -> some View {
        let n = Words.round2(JSON.string(wAmount.filter { "0123456789.".contains($0) }).jsNumber)
        return VStack(alignment: .leading, spacing: 12) {
            FieldBox(label: "Amount", text: $wAmount, kind: .decimal, placeholder: "Up to \(Words.moneyAuto(b.balance))")
            FieldBox(label: "Name on the account", text: $wName, kind: .name)
            HStack(alignment: .top, spacing: 12) {
                FieldBox(label: "BSB", text: $wBsb, kind: .number, placeholder: "000-000")
                FieldBox(label: "Account number", text: $wAccount, kind: .number)
            }
            if n > 0 {
                Text("We'll pay \(Words.moneyAuto(rules.payout(n))) after the \(Words.moneyAuto(rules.withdrawalFee)) fee.").font(Txt.small).foregroundStyle(Palette.muted)
            }
            PillButton(title: busy ? "One moment…" : "Withdraw", kind: .soft, wide: true) {
                Task { await post { try await app.api.withdraw(amount: n, name: wName, bsb: wBsb, account: wAccount) } }
            }
            .disabled(busy)
        }
    }

    /// When what's owed is charged, while Autobiller's on (owesLine()).
    private func owes(_ b: Balance) -> String? {
        guard let w = app.words.autobiller else { return nil }
        return AutobillerLines.owesLine(b.autobiller, words: w)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            content()
        }
    }

    /// One of the balance's changes, then everything again (and the member's own, for the status at the top of My Tyrebiter).
    private func post(_ change: @escaping () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do {
            try await change()
            message = nil
            wAmount = ""
            await model.load(app.api)
            await member.load()
        } catch {
            message = (member.words(error), false)
        }
    }
}
