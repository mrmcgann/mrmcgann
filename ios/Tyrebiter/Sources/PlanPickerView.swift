import SwiftUI
import TyrebiterKit

/// How a listing is shown and paying for it (migrations 47 and 50), the website's ListingPlanPicker in the app: a package and
/// extras on the listing's own prices from the API, the subtitle, what's due, and paying it from the balance, on a business's
/// monthly account (migration 82), with a saved card or with a new one in Stripe's own sheet (migration 132). Before it's
/// live it goes live straight after paying; once it's live, a better package or more extras cost the difference. Topping up
/// is a tap away, and coming back picks up the new balance.
struct PlanPickerView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let lotId: Int64
    /// An extra they came for (My listing's "Add a money owing check"), ticked as it opens.
    var want: String?
    let done: (_ live: Bool, _ message: String) -> Void

    @State private var view: PlanView?
    @State private var loadProblem: String?
    @State private var pkg = "basic"
    @State private var extras: [String] = []
    @State private var subtitle = ""
    /// How they've chosen to pay; nil is the usual way (`PlanView.way`).
    @State private var chosen: PlanPay?
    @State private var busy = false
    @State private var problem: String?
    /// Paid, or still being taken by the bank, and not here yet.
    @State private var note: String?

    private var w: SellWords? { app.words.sell }
    private func included(_ k: String) -> [String] { w?.included(k) ?? [] }
    /// Cards are set up here: Stripe with the key its sheet needs, or test mode.
    private var byCard: Bool {
        guard let c = member.me?.config else { return false }
        return c.testMode || (c.stripe && !(c.stripeKey ?? "").isEmpty)
    }

    var body: some View {
        Group {
            if let v = view {
                picker(v)
            } else if let loadProblem {
                NoticeBox(text: loadProblem)
            } else {
                LoadingView()
            }
        }
        .onAppear { Task { await load() } }
        .onChange(of: want) { if let view { tick(want, view) } }
    }

    /// The extra they came for, ticked while it's one this listing's offered.
    private func tick(_ extra: String?, _ v: PlanView) {
        guard let extra, !extras.contains(extra), w?.offered(checks: v.checks).contains(where: { $0.key == extra }) == true else { return }
        extras.append(extra)
    }

    /// The listing's view; coming back (from topping up) keeps what they'd chosen and picks up the new balance.
    private func load() async {
        do {
            let v = try await app.api.planView(lotId: lotId)
            if view == nil {
                pkg = v.current.package
                extras = v.current.extras
                subtitle = v.subtitle ?? ""
                tick(want, v)
            }
            view = v
            loadProblem = nil
        } catch {
            if view == nil { loadProblem = member.words(error) }
        }
    }

    /// What they've chosen: on top of what it has once it's paid for, live or its dealer package's (never less), else as chosen.
    private func chosenPlan(_ v: PlanView) -> ListingPlan {
        let chosen = ListingPlan(package: pkg, extras: extras)
        return v.locked ? Plans.merge(v.current, chosen, included: included) : Plans.clean(chosen, included: included)
    }

    private func picker(_ v: PlanView) -> some View {
        let live = v.status == "live"
        let plan = chosenPlan(v)
        let price = Plans.price(plan, packagePrices: v.packagePrices, extraPrices: v.extraPrices, included: included)
        let due = max(Words.jsRound((price - v.paid) * 100) / 100, 0)
        let way = v.way(chosen: chosen, due: due, byCard: byCard)
        let ready = v.authenticated && v.can(way, due: due, byCard: byCard)
        let under = w.map { Words.planUnder(due: due, onAccount: way == .account, v, words: $0) } ?? ""
        let showSub = Plans.has(plan, "subtitle", included: included)
        let rank = { (k: String) in Plans.packageKeys.firstIndex(of: k) ?? 0 }
        return VStack(alignment: .leading, spacing: 16) {
            // its dealer package covers it (migration 75)
            if let c = v.covered, let words = w?.covered { NoticeBox(text: words.line(c), ok: true) }
            if !live && v.asking {
                Text(Words.planAskingLine(v.classifiedDays)).font(Txt.small).foregroundStyle(Palette.muted)
            }
            (Text(w?.plan["shown"] ?? "").font(Txt.title).foregroundColor(Palette.ink)
                + Text(" " + Words.planPricedFor(v.bandText.lowercased())).font(Txt.muted).foregroundColor(Palette.muted))
            // a price test (migration 145): the member's own prices, and why they differ
            if let words = w?.priceTest, let line = PriceTestLines.line(v.test, words: words) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(line).font(Txt.small).foregroundStyle(Palette.ink)
                    Button(words["why"]) { nav.go(.help(anchor: PriceTestLines.helpAnchor(words))) }
                        .font(Txt.small.weight(.bold)).foregroundStyle(Palette.blue).buttonStyle(PressStyle())
                }
            }
            ForEach(w?.packages ?? [], id: \.key) { p in
                let off = v.locked && rank(p.key) < rank(v.current.package)
                let on = plan.package == p.key
                Button {
                    pkg = p.key
                    problem = nil
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(p.name).font(Txt.title).foregroundStyle(Palette.ink)
                            Spacer()
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(Words.moneyAuto(v.packagePrices[p.key] ?? 0)).font(Txt.price).foregroundStyle(Palette.ink)
                                if let words = w?.priceTest, let usual = PriceTestLines.usual(price: v.packagePrices[p.key] ?? 0, usual: v.usualPackagePrices?[p.key], words: words) {
                                    Text(usual).font(Txt.small).foregroundStyle(Palette.muted)
                                }
                            }
                        }
                        ForEach(w?.does(p, checks: v.checks) ?? p.does, id: \.self) { d in Text("• \(d)").font(Txt.small).foregroundStyle(Palette.muted) }
                        if v.current.package == p.key && v.hasPaid {
                            Text(w?.plan["yours"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .soft(on ? Palette.blueSoft : nil, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(on ? Palette.blue : .clear, lineWidth: 2))
                    .opacity(off ? 0.45 : 1)
                }
                .buttonStyle(PressStyle())
                .disabled(off)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            Text(w?.plan["extras"] ?? "").font(Txt.title).foregroundStyle(Palette.ink)
            ForEach(w?.offered(checks: v.checks) ?? [], id: \.key) { e in
                let packageName = w?.packages.first { $0.key == plan.package }?.name ?? plan.package
                let had = v.locked && Plans.has(v.current, e.key, included: included)
                VStack(alignment: .leading, spacing: 4) {
                    if included(plan.package).contains(e.key) {
                        Text("\(e.name) · \(Words.planIncluded(packageName))").font(Txt.strong).foregroundStyle(Palette.muted)
                    } else if had {
                        Text("\(e.name) · \(w?.plan["had"] ?? "")").font(Txt.strong).foregroundStyle(Palette.muted)
                    } else {
                        CheckRow(label: "\(e.name) · \(Words.moneyAuto(v.extraPrices[e.key] ?? 0))", on: extras.contains(e.key)) {
                            extras = extras.contains(e.key) ? extras.filter { $0 != e.key } : extras + [e.key]
                            problem = nil
                        }
                        if let words = w?.priceTest, let usual = PriceTestLines.usual(price: v.extraPrices[e.key] ?? 0, usual: v.usualExtraPrices?[e.key], words: words) {
                            Text(usual).font(Txt.small).foregroundStyle(Palette.ink).padding(.leading, 34)
                        }
                    }
                    Text(e.does).font(Txt.small).foregroundStyle(Palette.muted).padding(.leading, included(plan.package).contains(e.key) || had ? 0 : 34)
                }
            }
            if showSub {
                FieldBox(label: w?.plan["subtitle"] ?? "", text: $subtitle, hint: Words.planSubtitleHint(w?.subtitleMax ?? 50), placeholder: w?.plan["subtitleExample"] ?? "")
                    .onChange(of: subtitle) { _, now in if now.count > (w?.subtitleMax ?? 50) { subtitle = String(now.prefix(w?.subtitleMax ?? 50)) } }
            }
            Text(w?.plan["noPromise"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            VStack(alignment: .leading, spacing: 6) {
                if v.paid > 0 {
                    HStack {
                        Text(v.covered.flatMap { $0.now ? w?.covered.paidBy($0.tier) : nil } ?? w?.plan["paid"] ?? "")
                        Spacer()
                        Text(Words.moneyAuto(v.paid))
                    }
                    .font(Txt.body).foregroundStyle(Palette.muted)
                }
                HStack {
                    Text(Words.planDue(due)).font(Txt.title)
                    Spacer()
                    Text(Words.moneyAuto(due)).font(Txt.price)
                }
                .foregroundStyle(Palette.ink)
                if !under.isEmpty { Text(under).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            .padding(16)
            .filled(Palette.panel, radius: 18)
            if !v.authenticated {
                Text(w?.plan["authenticate"] ?? "").font(Txt.muted).foregroundStyle(Palette.ink)
                PillButton(title: w?.plan["topUp"] ?? "", kind: .soft, wide: true) { nav.push(.balance) }
            } else if due > 0 {
                howToPay(v, way: way, due: due)
            }
            if let problem { NoticeBox(text: problem) }
            if let note { NoticeBox(text: note, ok: true) }
            PillButton(title: goTitle(way, due: due, live: live), wide: true) {
                guard !busy, ready else { return }
                Task { await pay(v, plan: plan, showSub: showSub, way: way, due: due) }
            }
            .disabled(busy || !ready)
        }
    }

    /// What the button that pays says: how much, which way, and whether it's listed or promoted with it.
    private func goTitle(_ way: PlanPay, due: Double, live: Bool) -> String {
        if busy { return w?.plan["busy"] ?? "" }
        if way == .account && due > 0 { return app.words.invoicing?.go(due, live: live) ?? "" }
        return Words.planGo(due: due, fromBalance: way == .balance, live: live)
    }

    /// How it's paid, one of the ways there are: on a business's monthly account (and why not, while it's on hold or near its
    /// limit), from the balance (and topping it up when it's short), with a saved card, or with a new one.
    private func howToPay(_ v: PlanView, way: PlanPay, due: Double) -> some View {
        let cards = app.words.cards, account = app.words.invoicing
        return VStack(alignment: .leading, spacing: 10) {
            Text(w?.plan["how"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(v.ways(byCard: byCard), id: \.self) { each in
                let can = v.can(each, due: due, byCard: byCard)
                RadioRow(label: title(each, v), on: way == each && can, under: savedCard(each, v).flatMap { cards?.line($0) }) {
                    chosen = each
                    problem = nil
                }
                .disabled(!can)
                .opacity(can ? 1 : 0.6)
            }
            if let a = v.account, let account {
                Text(a.hold ? account["held"] : !v.can(.account, due: due, byCard: byCard) ? account.full(a.room ?? 0) : account["note"])
                    .font(Txt.small).foregroundStyle(Palette.muted)
            }
            if v.short(due) > 0 {
                if way != .account {
                    Text(Words.planBalanceShort(Words.moneyAuto(max(v.balance, 0))) + (byCard ? "" : " " + (w?.plan["short"] ?? ""))).font(Txt.small).foregroundStyle(Palette.muted)
                    Button("\(w?.plan["topItUp"] ?? "") ›") { nav.push(.balance) }.font(Txt.strong).foregroundStyle(Palette.blue)
                }
            } else if way == .balance, due > v.balance, let covers = app.words.autopay?.pay["covers"] {
                // AutoPay (migration 133) lets this take the balance below zero: say so
                Text(covers).font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
    }

    private func savedCard(_ way: PlanPay, _ v: PlanView) -> SavedCard? {
        guard case let .saved(card) = way else { return nil }
        return v.cards.first { $0.id == card }
    }

    private func title(_ way: PlanPay, _ v: PlanView) -> String {
        switch way {
        case .account: app.words.invoicing?["option"] ?? ""
        case .balance: Words.planFromBalance(Words.moneyAuto(v.balance))
        case .saved: savedCard(way, v)?.name ?? ""
        case .newCard: app.words.cards?.payWord(member.me?.config?.applePay == nil ? "newCard" : "newApple") ?? ""
        }
    }

    /// Pays the way they chose (how long it runs and the subtitle go with it), or saves only a live listing's new subtitle.
    /// A saved card has the phone's own check first, and the bank's in Stripe's screen when it wants one.
    private func pay(_ v: PlanView, plan: ListingPlan, showSub: Bool, way: PlanPay, due: Double) async {
        let live = v.status == "live"
        let subChanged = showSub && subtitle.trimmingCharacters(in: .whitespacesAndNewlines) != (v.subtitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let more = Plans.more(v.current, plan, included: included)
        if live && !more && !subChanged {
            problem = w?.plan["nothingNew"]
            return
        }
        busy = true
        problem = nil
        note = nil
        defer { busy = false }
        do {
            if live && !more {
                _ = try await app.api.call("POST", "/api/listing-fee/options", body: ["lotId": .number(Double(lotId)), "subtitle": .string(subtitle)])
                done(true, w?.plan["subtitleSaved"] ?? "")
                return
            }
            let sub: JSON = showSub ? .string(subtitle) : .null
            var options: JSON?
            if live {
                options = subChanged ? .object(["subtitle": .string(subtitle)]) : nil
            } else if v.asking {
                options = .object(["subtitle": sub])
            } else {
                let days = Double(v.runDays ?? w?.defaultRunDays ?? 14), hour = Double(v.endHour ?? w?.defaultEndHour ?? 19)
                options = .object(["run_days": .number(days), "end_hour": .number(hour), "subtitle": sub])
            }
            if let card = savedCard(way, v) {
                guard await PhoneCheck.ask(app.words.cards?.payWord("reason", ["amount": Words.moneyAuto(due), "card": card.name]) ?? "") else { return }
            }
            let started = try await app.api.payPlan(lotId: lotId, plan: plan, options: options, how: way)
            guard let paid = await byStripe(started) else { return }
            chosen = nil
            if live {
                done(true, w?.plan["promoted"] ?? "")
            } else if paid.live {
                done(true, (v.asking ? w?.done["liveLineAsking"] : w?.done["liveLine"]) ?? "")
            } else {
                done(false, Words.planNotLive(paid.liveError ?? ""))
            }
        } catch {
            problem = member.words(error)
            await load()
        }
    }

    /// What's left for Stripe to do: a new card in its sheet, or the bank's check on a saved one, then what we make of it.
    /// Nil when it isn't paid here: cancelled, refused (and why), or on its way (and what to tell them).
    private func byStripe(_ started: PlanPaid) async -> PlanPaid? {
        if started.processing {
            note = started.said
            return nil
        }
        guard let secret = started.clientSecret, let intent = started.intentId else { return started }
        guard let config = member.me?.config, let key = config.stripeKey, !key.isEmpty else {
            problem = APIFailure.offline.message
            return nil
        }
        let outcome = started.authenticate ? await CardSheet.authenticate(secret, key: key) : await CardSheet.pay(secret, key: key, applePay: config.applePay)
        switch outcome {
        case .paid: break
        case .cancelled: return nil
        case let .failed(message):
            problem = message
            return nil
        }
        // Stripe has it: recorded and listed now, a moment later, or by Stripe's own message to us
        for again in 0..<4 {
            if again > 0 { try? await Task.sleep(for: .milliseconds(1500)) }
            if let c = try? await app.api.confirmPlan(lotId: lotId, intentId: intent), c.ok { return PlanPaid(live: c.live, liveError: c.liveError) }
        }
        note = app.words.cards?.payWord("through")
        return nil
    }
}
