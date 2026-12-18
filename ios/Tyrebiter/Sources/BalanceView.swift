import SwiftUI
import UIKit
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
/// at once in test mode without Stripe. Joining's last step and the balance screen.
struct TopUpBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    var compact = false
    /// The balance's rules, when the screen has them (otherwise they're read here).
    var settings: [String: JSON]?
    /// paid: on the balance now; otherwise waiting for the transfer.
    let done: (Bool) -> Void
    @State private var amount = ""
    @State private var method: String?
    @State private var waiting: Topup?
    @State private var error: String?
    @State private var busy = false
    @State private var rules = BalanceRules()

    private var bank: Bank? { member.me?.config?.bank.flatMap { $0.ready ? $0 : nil } }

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
    private var ok: Bool { n >= rules.minTopup && n <= rules.maxTopup }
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
            if amount.isEmpty { amount = Words.plain(rules.minTopup) }
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("How much").font(Txt.label).foregroundStyle(Palette.ink)
            let chips = [rules.minTopup, 20, 50, 100].reduce(into: [Double]()) { all, c in if c >= rules.minTopup && !all.contains(c) { all.append(c) } }
            ChipRow(choices: chips.map { (value: $0, label: Words.moneyAuto($0)) }, selected: n) { amount = Words.plain($0) }
            FieldBox(label: "Amount in dollars", text: $amount, kind: .decimal)
            if !methods.isEmpty {
                Text("Pay by").font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: methods.map { (value: $0, label: app.words.balance?.methods[$0] ?? $0) }, selected: chosen ?? "") { method = $0 }
            }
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
            error = n < rules.minTopup ? "Top up at least \(Words.moneyAuto(rules.minTopup))." : "Top up at most \(Words.moneyAuto(rules.maxTopup)) at a time."
            return
        }
        guard let chosen else { return }
        busy = true
        defer { busy = false }
        error = nil
        if chosen == "card" {
            await card()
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

/// Stripe's card sheet, shown over whatever's on screen (joining's sheet included).
@MainActor
enum CardSheet {
    enum Outcome: Sendable { case paid, cancelled, failed(String) }

    static func present(_ sheet: PaymentSheet) async -> Outcome {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        guard var top = (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController else { return .failed(APIFailure.offline.message) }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        let from = top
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
    var failed = false

    func load(_ api: TyrebiterAPI) async {
        do {
            balance = try await api.balance()
            failed = false
        } catch {
            if balance == nil { failed = true }
        }
    }
}

/// The member's Tyrebiter balance, the Trade Me way: authentication by a top-up, what it's paid for, the top-ups waiting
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
                    Text(b.balance < 0 ? "Top up to clear it before you list again." : authed ? "Spend it on listing fees and promotions, or take it back."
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
                    TopUpBox(settings: b.settings) { paid in
                        Task {
                            await model.load(app.api)
                            await member.load()
                            if paid { message = ("Your top-up is on your balance.", true) }
                        }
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
