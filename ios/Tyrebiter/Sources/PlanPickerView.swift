import SwiftUI
import TyrebiterKit

/// How a listing is shown and paying for it from the balance (migrations 47 and 50), the website's ListingPlanPicker in
/// the app: a package and extras on the listing's own prices from the API, the subtitle, what's due, and paying. Before
/// it's live it goes live straight after paying; once it's live, a better package or more extras cost the difference.
/// Short of money, or not authenticated yet: the balance is a tap away, and coming back picks up the new balance.
struct PlanPickerView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let lotId: Int64
    let done: (_ live: Bool, _ message: String) -> Void

    @State private var view: PlanView?
    @State private var loadProblem: String?
    @State private var pkg = "basic"
    @State private var extras: [String] = []
    @State private var subtitle = ""
    @State private var busy = false
    @State private var problem: String?

    private var w: SellWords? { app.words.sell }
    private func included(_ k: String) -> [String] { w?.included(k) ?? [] }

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
    }

    /// The listing's view; coming back (from topping up) keeps what they'd chosen and picks up the new balance.
    private func load() async {
        do {
            let v = try await app.api.planView(lotId: lotId)
            if view == nil {
                pkg = v.current.package
                extras = v.current.extras
                subtitle = v.subtitle ?? ""
            }
            view = v
            loadProblem = nil
        } catch {
            if view == nil { loadProblem = member.words(error) }
        }
    }

    private func chosenPlan(_ v: PlanView) -> ListingPlan {
        let chosen = ListingPlan(package: pkg, extras: extras)
        return v.status == "live" || v.hasPaid ? Plans.merge(v.current, chosen, included: included) : Plans.clean(chosen, included: included)
    }

    private func picker(_ v: PlanView) -> some View {
        let live = v.status == "live"
        let locked = live || v.hasPaid
        let plan = chosenPlan(v)
        let price = Plans.price(plan, packagePrices: v.packagePrices, extraPrices: v.extraPrices, included: included)
        let due = max(Words.jsRound((price - v.paid) * 100) / 100, 0)
        // Autobiller (migration 133): while it's on, a fee can take the balance below zero, as far as its room
        let short = max(Words.jsRound((due - v.spendable) * 100) / 100, 0)
        let showSub = Plans.has(plan, "subtitle", included: included)
        let rank = { (k: String) in Plans.packageKeys.firstIndex(of: k) ?? 0 }
        return VStack(alignment: .leading, spacing: 16) {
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
                        .font(Txt.small.weight(.bold)).foregroundStyle(Palette.blue).buttonStyle(.plain)
                }
            }
            ForEach(w?.packages ?? [], id: \.key) { p in
                let off = locked && rank(p.key) < rank(v.current.package)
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
                        ForEach(p.does, id: \.self) { d in Text("• \(d)").font(Txt.small).foregroundStyle(Palette.muted) }
                        if v.current.package == p.key && v.hasPaid {
                            Text(w?.plan["yours"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(on ? Palette.blue.opacity(0.08) : Palette.panel, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(on ? Palette.blue : .clear, lineWidth: 2))
                    .opacity(off ? 0.45 : 1)
                }
                .buttonStyle(.plain)
                .disabled(off)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            Text(w?.plan["extras"] ?? "").font(Txt.title).foregroundStyle(Palette.ink)
            ForEach(w?.extras ?? [], id: \.key) { e in
                let packageName = w?.packages.first { $0.key == plan.package }?.name ?? plan.package
                let had = locked && Plans.has(v.current, e.key, included: included)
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
                    HStack { Text(w?.plan["paid"] ?? ""); Spacer(); Text(Words.moneyAuto(v.paid)) }.font(Txt.body).foregroundStyle(Palette.muted)
                }
                HStack {
                    Text(Words.planDue(due)).font(Txt.title)
                    Spacer()
                    Text(Words.moneyAuto(due)).font(Txt.price)
                }
                .foregroundStyle(Palette.ink)
                Text(w?.plan["gst"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            }
            .padding(16)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            if !v.authenticated {
                Text(w?.plan["authenticate"] ?? "").font(Txt.muted).foregroundStyle(Palette.ink)
                PillButton(title: w?.plan["topUp"] ?? "", kind: .soft, wide: true) { nav.push(.balance) }
            } else if short > 0 {
                Text("\(Words.planBalanceShort(Words.moneyAuto(v.balance))) \(w?.plan["short"] ?? "")").font(Txt.muted).foregroundStyle(Palette.ink)
                PillButton(title: w?.plan["topItUp"] ?? "", kind: .soft, wide: true) { nav.push(.balance) }
            } else if due > v.balance, let covers = app.words.autobiller?.pay["covers"] {
                Text(covers).font(Txt.muted).foregroundStyle(Palette.ink)
            }
            if let problem { NoticeBox(text: problem) }
            PillButton(title: busy ? (w?.plan["busy"] ?? "") : Words.planGo(due: due, fromBalance: true, live: live), wide: true) {
                guard !busy, v.authenticated, short <= 0 else { return }
                Task { await pay(v, plan: plan, showSub: showSub) }
            }
            .opacity(!v.authenticated || short > 0 ? 0.5 : 1)
        }
    }

    /// Pays from the balance (how long it runs and the subtitle go with it), or saves only a live listing's new subtitle.
    private func pay(_ v: PlanView, plan: ListingPlan, showSub: Bool) async {
        let live = v.status == "live"
        let subChanged = showSub && subtitle.trimmingCharacters(in: .whitespacesAndNewlines) != (v.subtitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let more = Plans.more(v.current, plan, included: included)
        if live && !more && !subChanged {
            problem = w?.plan["nothingNew"]
            return
        }
        busy = true
        problem = nil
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
            let paid = try await app.api.payPlan(lotId: lotId, plan: plan, options: options)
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
}
