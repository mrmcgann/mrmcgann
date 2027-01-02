import SwiftUI
import TyrebiterKit

/// The bid box: the reserve, the price and time left, a bid or an auto-bid reviewed before it's placed (and withdrawn
/// until the close), Buy Now, offers once it closes below the reserve, and what happened once it's closed.
/// The rules are the database's; the words the website's. No buyer fees: the buyer pays the seller directly.
struct BidPanel: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    @Environment(\.bigWords) private var big
    let listing: Listing
    let model: BidModel
    @State private var watchError: String?

    private var lot: CardLot { listing.lot }
    private var buy: BuyWords? { app.words.buy }
    private var side: BidSide { model.side }

    var body: some View {
        let v = model.box.live
        VStack(alignment: .leading, spacing: 16) {
            tags
            if lot.hasReserve && !v.reserveMet && !model.ended {
                Text(buy?.reserveNote ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            }
            priceRow
            timeline
            if !model.ended {
                openBox
            } else {
                closedBox
            }
            watchButton
        }
        .padding(20)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
        // as bids come in, an amount they've passed gives way to the next one (never while they're confirming it)
        .onChange(of: side) { _, now in model.draft.keep(now) }
        // "Bid again" on an alert: their next bid, to check, while there's one to make
        .onChange(of: model.asked, initial: true) { _, step in
            guard step == .bid else { return }
            model.asked = nil
            if !model.ended && !side.leading { review() }
        }
        .sheet(item: Bindable(model).sheet) {
            model.draft.back(side)
        } content: { sheet in
            switch sheet {
            case .confirm:
                ConfirmBidSheet(title: lot.title, sellerType: listing.trade.sellerType, side: side, typed: model.draft.typed(side), auto: model.draft.auto(side)) {
                    await place()
                } makeAuto: { model.draft.pick(true) } close: { model.sheet = nil }
            case let .buyNow(price):
                BuyNowSheet(title: lot.title, sellerType: listing.trade.sellerType, price: price, payList: payList,
                            choices: listing.delivery, last: model.me?.shipTo, combine: model.me?.combine) { delivery in
                    await buyNow(delivery)
                } close: { model.sheet = nil }
            case .gate:
                GateSheet(missing: member.leftToJoin) {
                    model.sheet = nil
                    if let first = member.leftToJoin.first { nav.go(.join(step: first)) }
                } close: { model.sheet = nil }
            case .terms:
                TermsSheet { await acceptTerms() } close: { model.sheet = nil }
            }
        }
    }

    // MARK: the parts

    /// The reserve's tag and the member's own (side by side when they fit, else one above the other).
    private var tags: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { tagViews }
            VStack(alignment: .leading, spacing: 8) { tagViews }
        }
    }

    @ViewBuilder
    private var tagViews: some View {
        let v = model.box.live
        Group {
            if !lot.hasReserve {
                TagView(label: "No reserve", colour: Palette.panel)
            } else if v.reserveMet {
                TagView(label: "Reserve met · will sell", colour: Palette.mint)
            } else if v.reserveNear {
                TagView(label: "Next bid meets reserve", colour: Palette.lime)
            } else {
                TagView(label: "Reserve not met", colour: Palette.sun)
            }
            if !model.ended, let tag = app.bidding.tag(side) {
                TagView(label: tag, colour: side.leading ? Palette.mint : Palette.berry)
            }
        }
    }

    private var priceRow: some View {
        let v = model.box.live
        return Ends(.top) {
            // sold by an offer (migration 150): what it sold for stays between them, so there's no price to show
            if v.status != "sold" || model.box.shownPrice > 0 {
                VStack(alignment: .leading, spacing: 2) {
                    Text(buy?.bid[v.status == "sold" ? "soldFor" : v.bidCount > 0 ? "current" : "start"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                    Text(Words.money(model.box.shownPrice)).font(Txt.jakarta("ExtraBold", 34, .largeTitle)).tracking(-1.5).foregroundStyle(Palette.ink)
                        .litUp(model.moves)
                }
            }
        } second: {
            if v.status != "sold" {
                VStack(alignment: big ? .leading : .trailing, spacing: 2) {
                    Text("Bids").font(Txt.small).foregroundStyle(Palette.muted)
                    Text("\(v.bidCount)").font(Txt.jakarta("ExtraBold", 34, .largeTitle)).foregroundStyle(Palette.ink)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var timeline: some View {
        let v = model.box.live
        VStack(alignment: .leading, spacing: 4) {
            // how many bids is beside the price until it sells, so it's said here only once it has
            if v.status == "sold" { Text("\(v.bidCount) \(v.bidCount == 1 ? "bid" : "bids")").font(Txt.small).foregroundStyle(Palette.muted) }
            if !model.ended, v.endsAt != nil {
                Text(Words.closesLine(v.endsAt, zone: app.shared.zone(lot.state))).font(Txt.strong).foregroundStyle(Palette.ink)
                CountdownTo(end: model.box.endsAt).font(Txt.strong).foregroundStyle(Palette.urgent)
            }
            if model.ended { Text("Closed").font(Txt.strong).foregroundStyle(Palette.ink) }
        }
    }

    @ViewBuilder
    private var openBox: some View {
        if let bn = model.box.buyNow {
            Ends(under: 10) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(buy?.buyNow["label"] ?? "").font(Txt.label)
                    Text(Words.money(bn)).font(Txt.jakarta("ExtraBold", 26, .title)).tracking(-0.8)
                }
                .foregroundStyle(Palette.ink)
            } second: {
                Button { openBuy() } label: {
                    Text(buy?.bid["buyNow"] ?? "").font(Txt.strong).foregroundStyle(Palette.onInk).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 48)
                        .background(Palette.ink, in: PillShape())
                }
                .buttonStyle(PressStyle())
            }
            .padding(.horizontal, 18).padding(.vertical, 14)
            .filled(Palette.lime, radius: 18)
        }
        BidAmountView(draft: Bindable(model).draft, side: side)
        if let m = model.msg { NoticeBox(text: m.text, ok: m.ok) }
        PillButton(title: app.bidding.button(side, auto: model.draft.auto(side)), wide: true, height: 60) { review() }
            .disabled(model.busy)
        if model.myMax != nil {
            if model.withdrawing {
                VStack(alignment: .leading, spacing: 10) {
                    AskedHere(buy?.bid["withdrawAsk"] ?? "", font: Txt.muted)
                    Beside {
                        PillButton(title: "Withdraw it", kind: .danger, height: 42) { Task { await withdraw() } }
                            .disabled(model.busy)
                        PillButton(title: "Keep it", kind: .soft, height: 42) { model.withdrawing = false }
                    }
                }
                .padding(14)
                .filled(Palette.panel, radius: 14)
            } else {
                Button("Withdraw my bid") { model.withdrawing = true }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    .disabled(model.busy)
            }
        }
        Text(Words.bidUntilClose(hasReserve: lot.hasReserve)).font(Txt.small).foregroundStyle(Palette.muted)
        VStack(alignment: .leading, spacing: 6) {
            Ends {
                // what winning costs, worded as the confirming step words it (the amount said once, beside it)
                Text(app.bidding.words[model.draft.auto(side) ? "payAuto" : "pay"]).font(Txt.strong)
            } second: {
                Text(Words.money(model.draft.typed(side) > 0 ? model.draft.typed(side) : side.next)).font(Txt.price)
            }
            .foregroundStyle(Palette.ink)
            Text(ways).font(Txt.small).foregroundStyle(Palette.muted)
            Text(delivery).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(.top, 12)
        .overlay(alignment: .top) { Divider() }
    }

    @ViewBuilder
    private var closedBox: some View {
        let v = model.box.live
        let closed = buy?.closed ?? WordSet()
        switch v.status {
        case "sold":
            let mine = model.mine
            softBox(mine ? Palette.mint : Palette.panel) {
                Text(Words.soldLine(mine: mine, price: v.soldPrice)).font(Txt.strong).foregroundStyle(Palette.ink)
                if mine, let invoice = model.me?.invoiceId {
                    NavigationLink(value: Route.purchase(id: invoice)) {
                        Text(buy?.seePurchase ?? "").font(Txt.strong).foregroundStyle(Palette.onInk).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 48)
                            .background(Palette.ink, in: PillShape())
                    }
                    .buttonStyle(PressStyle())
                }
            }
        case "referred":
            let leading = model.leading
            softBox(Palette.sun) {
                Text(leading ? closed["referredMine"] : closed["referred"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(Words.referredLine(leading: leading, bid: v.currentBid, decisionBy: v.decisionBy)).font(Txt.muted).foregroundStyle(Palette.ink)
            }
        case "offers":
            offers
        case "passed":
            softBox(listing.relist != nil ? Palette.sun : Palette.panel) {
                Text(closed["passed"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(v.bidCount > 0 ? closed["passedBids"] : closed["passedNone"]).font(Txt.muted).foregroundStyle(Palette.ink2)
                if let next = listing.relist {
                    Text(closed["relisted"]).font(Txt.strong).foregroundStyle(Palette.ink)
                    NavigationLink(value: Route.listing(id: next)) {
                        Text(closed["seeNew"]).font(Txt.strong).foregroundStyle(Palette.onInk).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 48)
                            .background(Palette.ink, in: PillShape())
                    }
                    .buttonStyle(PressStyle())
                }
            }
        case "cancelled":
            softBox(Palette.panel) { pair(closed.list("withdrawn")) }
        case "live":
            softBox(Palette.panel) { pair(closed.list("working")) }
        default:
            softBox(Palette.panel) { pair(closed.list("ended")) }
        }
    }

    @ViewBuilder
    private func pair(_ lines: [String]) -> some View {
        Text(lines.first ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
        Text(lines.dropFirst().first ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
    }

    private var offers: some View {
        let offer = buy?.offer ?? WordSet()
        return softBox(Palette.panel) {
            Text(offer["title"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(Words.offerLine(model.box.live.decisionBy)).font(Txt.muted).foregroundStyle(Palette.muted)
            if let last = model.me?.lastOffer {
                Text(Words.offerLast(last.amount, status: last.status)).font(Txt.strong).foregroundStyle(Palette.ink)
            }
            MoneyField(label: "Offer amount", text: Bindable(model).offerAmount, hint: buy?.rights(listing.trade.sellerType), fill: Palette.card)
            if model.offerAsk {
                VStack(alignment: .leading, spacing: 10) {
                    Text(Words.offerAsk(BidModel.digits(model.offerAmount))).font(Txt.muted).foregroundStyle(Palette.ink)
                    Beside {
                        PillButton(title: model.busy ? "Sending…" : offer["send"], height: 42) { Task { await sendOffer() } }
                            .disabled(model.busy)
                        PillButton(title: "Change it", kind: .white, height: 42) { model.offerAsk = false }
                    }
                }
            } else {
                PillButton(title: offer["send"], wide: true) { Task { await sendOffer() } }
                    .disabled(model.busy)
            }
            if let m = model.msg { NoticeBox(text: m.text, ok: m.ok) }
        }
    }

    @ViewBuilder
    private var watchButton: some View {
        let watching = member.watched.contains(lot.id)
        PillButton(title: buy?.lot[watching ? "watching" : "watch"] ?? "", kind: .soft, icon: watching ? .heartOn : .heart, wide: true) {
            guard member.signedIn else {
                nav.signIn(then: .listing(id: lot.id))
                return
            }
            Task { watchError = await member.toggleWatch(lot.id) }
        }
        if let watchError { NoticeBox(text: watchError) }
        if !member.signedIn { Text(app.shared.words.authFree).font(Txt.small).foregroundStyle(Palette.muted) }
    }

    private func softBox<Content: View>(_ fill: Color, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) { content() }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .filled(fill, radius: Metrics.soft)
    }

    // MARK: words from the listing

    private var payList: [String] { Words.paymentLines(listing.trade.payMethods, note: listing.trade.payNote, labels: app.words.pay) }
    private var ways: String { Words.payWays(payList, gstInc: listing.trade.gstStatus == "inc", noFees: buy?.bid["noFees"] ?? "") }
    private var delivery: String {
        Words.deliveryLines(pickup: listing.trade.pickup, shipping: listing.trade.shipping, shipArrange: listing.trade.shipArrange,
                            shipFree: listing.trade.shipFree, shipPer: listing.trade.shipPer, method: lot.method,
                            quantity: Double(lot.quantity), suburb: lot.suburb, state: lot.state, shipCombine: listing.trade.shipCombine,
                            shipHandling: listing.trade.shipHandling, shipCutoff: listing.trade.shipCutoff, shipTimes: listing.trade.shipTimes,
                            zone: app.shared.zone(lot.state).name).joined(separator: ". ") + "."
    }

    // MARK: what the buttons do

    /// Signed out, not set up, suspended or the Terms have changed: say so (or send them to sign in) and stop.
    private func needsSetup() -> Bool {
        switch member.buyStop {
        case nil: return false
        case .signIn?: nav.signIn(then: .listing(id: lot.id))
        case .suspended?: model.msg = Say(ok: false, text: buy?.bid["suspended"] ?? "")
        case .setup?: model.sheet = .gate
        case .terms?: model.sheet = .terms
        }
        return true
    }

    private func review() {
        model.stopLooking()
        model.msg = nil
        if needsSetup() { return }
        if model.me?.isSeller == true {
            model.msg = Say(ok: false, text: buy?.bid["own"] ?? "")
            return
        }
        if let why = app.bidding.problem(side, amount: model.draft.typed(side), auto: model.draft.auto(side)) {
            model.msg = Say(ok: false, text: why)
            return
        }
        model.draft.hold(side)
        model.sheet = .confirm
    }

    private func place() async {
        let max = model.draft.typed(side), auto = model.draft.auto(side)
        model.busy = true
        defer { model.busy = false }
        do {
            let answer = try await app.api.bid(lot.id, max: max, auto: auto)
            model.sheet = nil
            model.placed(answer, max: max, auto: auto, now: app.now())
            let went = app.bidding.done(answer, max: max, auto: auto)
            model.msg = Say(ok: went.ok, text: went.text)
            await changed()
        } catch let f as APIFailure where f.isTerms {
            model.sheet = .terms
        } catch {
            model.sheet = nil
            model.msg = Say(ok: false, text: member.words(error))
            // never answered: their side of it says whether it's in, once it comes
            if (error as? APIFailure)?.unanswered == true { model.find(app.api, max: max, words: app.words.steady) }
            await model.sync(app.api)
        }
    }

    private func withdraw() async {
        model.busy = true
        defer { model.busy = false }
        model.msg = nil
        do {
            model.withdrawn(try await app.api.withdrawBid(lot.id), now: app.now())
            model.msg = Say(ok: true, text: buy?.bid["withdrawn"] ?? "")
            await changed()
        } catch {
            model.msg = Say(ok: false, text: member.words(error))
        }
    }

    /// An error message to show in the sheet, or nothing (accepted).
    private func acceptTerms() async -> String? {
        do {
            try await app.api.acceptTerms()
            model.sheet = nil
            model.msg = Say(ok: true, text: buy?.bid["termsThanks"] ?? "")
            await changed()
            return nil
        } catch {
            return member.words(error)
        }
    }

    private func openBuy() {
        model.msg = nil
        if needsSetup() { return }
        if model.me?.isSeller == true {
            model.msg = Say(ok: false, text: buy?.bid["own"] ?? "")
            return
        }
        if let bn = model.box.buyNow { model.sheet = .buyNow(bn) }
    }

    /// Bought: straight to the purchase. An error message to show in the sheet otherwise.
    private func buyNow(_ delivery: [String: JSON]) async -> String? {
        do {
            let id = try await app.api.buyNow(lot.id, delivery: delivery)
            model.sheet = nil
            await changed()
            nav.push(.purchase(id: id))
            return nil
        } catch let f as APIFailure where f.isTerms {
            model.sheet = .terms
            return nil
        } catch {
            return member.words(error)
        }
    }

    private func sendOffer() async {
        model.msg = nil
        if needsSetup() { return }
        let amount = BidModel.digits(model.offerAmount)
        guard amount > 0 else {
            model.msg = Say(ok: false, text: "Enter an amount.")
            return
        }
        guard model.offerAsk else {
            model.offerAsk = true
            return
        }
        model.busy = true
        defer { model.busy = false }
        do {
            try await app.api.offer(lot.id, amount: amount)
            model.offerAsk = false
            model.msg = Say(ok: true, text: buy?.offer["sent"] ?? "")
            await changed()
        } catch {
            model.msg = Say(ok: false, text: member.words(error))
        }
    }

    /// They bid, bought or accepted the Terms: their side read again, and who they are (the watched hearts, the steps).
    private func changed() async {
        await model.loadMe(app.api, signedIn: member.signedIn)
        await member.load()
    }
}

/// The amount of a bid and the auto-bid switch (migration 154; the website's tb-bid-amount), on a listing and in the
/// watchlist's quick bid. A member who's in front has only the auto-bid to set or change, but while there's a reserve to
/// meet, so there's no switch.
struct BidAmountView: View {
    @Environment(AppModel.self) private var app
    @Binding var draft: BidDraft
    let side: BidSide

    var body: some View {
        let words = app.bidding.words
        let auto = draft.auto(side)
        VStack(alignment: .leading, spacing: 12) {
            if let front = app.bidding.front(side) {
                Text(front).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityIdentifier("bid-front")
            }
            MoneyField(label: words[auto ? "amountAuto" : "amount"], text: amount, hint: app.bidding.hint(side, auto: auto))
            if side.either {
                Divider()
                Toggle(isOn: Binding(get: { draft.auto(side) }, set: { draft.pick($0) })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(words["auto"]).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text(words["autoLine"]).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
                .tint(Palette.blueFill)
                .accessibilityIdentifier("bid-auto")
                Divider()
            }
        }
    }

    /// The amount as it's typed; until it is, it follows the next bid.
    private var amount: Binding<String> {
        Binding(get: { draft.amount(side) }, set: { if $0 != draft.amount(side) { draft.type($0) } })
    }
}

/// The bids so far: made-up names, blurred (never who they are), the amount and when, on this phone's clock.
struct BidHistoryView: View {
    @Environment(AppModel.self) private var app
    let rows: [BidRow]

    var body: some View {
        let words = app.words.buy?.bid ?? WordSet()
        VStack(alignment: .leading, spacing: 10) {
            WholeWords("Bid history", .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if rows.isEmpty { Text(words["noBids"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                BidLine(bidder: row.bidder, auto: row.isAuto, amount: row.amount, time: Words.bidWhen(row.createdAt, now: app.now()))
                    .padding(.vertical, 4)
                    .overlay(alignment: .bottom) { Divider() }
            }
            Text(words["history"]).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }
}

/// One bid: a made-up name, blurred (never who they are), how much, and when. The amount and the time have their room first.
struct BidLine: View {
    @Environment(\.bigWords) private var big
    let bidder: String
    let auto: Bool
    let amount: Double
    let time: String

    var body: some View {
        // (when it was goes under it, for somebody whose words are big)
        Beside(gap: 8, under: 2) {
            HStack(spacing: 8) {
                HStack(spacing: 4) {
                    Text(bidder).font(Txt.muted).foregroundStyle(Palette.ink).lineLimit(1).blur(radius: 4)
                    if auto { Text("· auto").font(Txt.small).foregroundStyle(Palette.muted).layoutPriority(1) }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(auto ? "Bidder (name hidden), auto" : "Bidder (name hidden)")
                Spacer(minLength: 0)
                Text(Words.money(amount)).font(Txt.strong).foregroundStyle(Palette.ink).layoutPriority(1)
            }
            Text(time).font(Txt.small).foregroundStyle(Palette.muted).multilineTextAlignment(big ? .leading : .trailing)
                .frame(minWidth: 100, alignment: big ? .leading : .trailing).layoutPriority(1)
        }
    }
}

/// The time left to a moment by our clock (the listing's close), in words as the listing counts it down:
/// "6 days, 3 hours, 0 minutes".
struct CountdownTo: View {
    let end: Date?

    var body: some View {
        EachSecond { now in
            Text(end.map { Words.timeLeft(seconds: Words.secondsLeft($0, now: now)) } ?? "–")
                .monospacedDigit()
        }
    }
}

/// A dollar amount: whole dollars, with the number pad.
struct MoneyField: View {
    let label: String
    @Binding var text: String
    var hint: String?
    /// the box's own colour, when it isn't the soft grey for where it is
    var fill: Color?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            HStack(spacing: 6) {
                Text("$").font(Txt.jakarta("Bold", 20, .title3)).foregroundStyle(Palette.muted)
                TextField("", text: $text)
                    .keyboardType(.numberPad)
                    .font(Txt.jakarta("Bold", 20, .title3))
                    .foregroundStyle(Palette.ink)
                    .accessibilityLabel(label)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .soft(fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .fieldEdge()
            if let hint, !hint.isEmpty { Text(hint).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }
}

/// A tick box with its words (a link in them opens the website's page).
struct TickRow: View {
    @Binding var on: Bool
    let text: AttributedString
    var fill: Color?
    var ink: Color = Palette.ink

    var body: some View {
        // the tick's space to press is wider than its box, so it's the gap to the words too
        HStack(alignment: .top, spacing: 0) {
            Button { on.toggle() } label: {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(on ? Palette.blueFill : Palette.card)
                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(on ? Palette.blueFill : Palette.muted, lineWidth: 1.5))
                    .overlay { if on { Glyph(ico: .check, size: 14).foregroundStyle(.white) } }
                    .mark(24)
                    .padding(.trailing, 20)
                    .frame(minHeight: 44, alignment: .top)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(String(text.characters))
            .accessibilityValue(on ? "Ticked" : "Not ticked")
            .accessibilityAddTraits(.isToggle)
            Text(text).font(Txt.muted).foregroundStyle(ink).tint(Palette.blue).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .soft(fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

extension AppModel {
    /// Bidding's rules and words (a bid or an auto-bid, migration 154).
    var bidding: Bidding { Bidding(words.buy?.bidding ?? WordSet()) }

    /// Words with a link in the middle ("…under the ", "terms", "."), the link to a page on the website.
    func linked(_ parts: [String], _ path: String) -> AttributedString {
        var s = AttributedString(parts.first ?? "")
        if parts.count > 1 {
            var link = AttributedString(parts[1])
            link.link = web(path)
            s += link
        }
        if parts.count > 2 { s += AttributedString(parts[2...].joined()) }
        return s
    }
}

/// The step before a bid is placed, on the listing and the watchlist: the most it could cost (the seller is paid
/// directly), that it can be withdrawn until the close, the tick that the listing's been read, the consumer-rights line,
/// and a second tick for a maximum far above the next bid. Nothing is placed until it's confirmed.
struct ConfirmBidSheet: View {
    @Environment(AppModel.self) private var app
    let title: String
    let sellerType: String?
    /// The auction as it is now, with their side of it.
    let side: BidSide
    let typed: Double
    /// An auto-bid: the most they'd pay; else a plain bid, all of which goes in (migration 154).
    let auto: Bool
    var changeLabel = "Change amount"
    let place: () async -> Void
    /// A plain bid above the next one, made an auto-bid instead.
    let makeAuto: () -> Void
    let close: () -> Void
    @State private var ack = false
    @State private var sure = false
    @State private var busy = false

    var body: some View {
        let w = app.words.buy?.confirm ?? WordSet()
        let c = app.bidding.check(side, name: title, amount: typed, auto: auto)
        let waiting = busy || !ack || (c.sure != nil && !sure)
        SheetPage(title: c.title, close: close) {
            (Text(c.lead + " ") + Text(w["binding"]).font(Txt.strong).foregroundColor(Palette.ink))
                .font(Txt.body).foregroundStyle(Palette.ink2)
            VStack(alignment: .leading, spacing: 6) {
                Ends {
                    Text(c.pay).font(Txt.strong)
                } second: {
                    Text(Words.money(typed)).font(Txt.price)
                }
                .foregroundStyle(Palette.ink)
                Text(w["payNote"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if let spare = c.spare {
                VStack(alignment: .leading, spacing: 8) {
                    Text(spare).font(Txt.muted).foregroundStyle(Palette.ink)
                    Button(app.bidding.words["makeAuto"], action: makeAuto).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .filled(Palette.panel, radius: 14)
            }
            if let line = c.sure {
                TickRow(on: $sure, text: AttributedString(line), fill: Palette.badBg, ink: Palette.badInk)
            }
            TickRow(on: $ack, text: app.linked(w.list("ack"), "/terms"))
            Text(app.linked([(app.words.buy?.rightsLine(sellerType) ?? "") + ". ", "What that means ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
            PillButton(title: busy ? "Placing bid…" : c.go, wide: true) {
                Task {
                    busy = true
                    await place()
                    busy = false
                }
            }
            .disabled(waiting)
            PillButton(title: changeLabel, kind: .soft, wide: true, action: close)
        }
    }
}

/// Buy Now: the auction ends straight away and it's theirs; the seller is paid directly.
struct BuyNowSheet: View {
    @Environment(AppModel.self) private var app
    let title: String
    let sellerType: String?
    let price: Double
    let payList: [String]
    /// How they can get it (migration 90), and the address they last sent one to.
    var choices: [DeliveryChoice] = []
    var last: ShipTo? = nil
    /// Their other purchase from the seller combined shipping would go with (migration 92).
    var combine: CombineWith? = nil
    /// An error message to show here, or nothing (bought), given the way chosen and where it goes.
    let buy: ([String: JSON]) async -> String?
    let close: () -> Void
    @State private var ack = false
    @State private var busy = false
    @State private var error: String?
    @State private var draft = DeliveryDraft()

    var body: some View {
        let w = app.words.buy?.buyNow ?? WordSet()
        SheetPage(title: Words.buyNowTitle(price), close: close) {
            Text(Words.buyNowLead(title)).font(Txt.body).foregroundStyle(Palette.ink2)
            Text(app.linked([(app.words.buy?.rights(sellerType) ?? "") + " ", "Your rights ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
            if !choices.isEmpty { DeliveryPicker(choices: choices, draft: $draft, combine: combine) }
            VStack(alignment: .leading, spacing: 6) {
                DeliveryTotals(price: price, choice: draft.chosen(choices), pay: w["pay"])
                Text(Words.buyNowNote(payList)).font(Txt.small).foregroundStyle(Palette.muted)
            }
            TickRow(on: $ack, text: app.linked(w.list("ack"), "/terms"))
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? "Buying…" : "Confirm purchase", wide: true) {
                Task {
                    if let p = draft.problem(choices, words: app.words.buy?.delivery ?? WordSet(), combine: combine) { error = p; return }
                    busy = true
                    error = await buy(draft.body(choices))
                    busy = false
                }
            }
            .disabled(busy || !ack)
            PillButton(title: "Cancel", kind: .soft, wide: true, action: close)
        }
        .onAppear { draft.start(choices, last: last) }
    }
}

/// What stands between a member and bidding, buying or making an offer: logging in, a suspended account, what's left of
/// joining, or the current Terms to accept.
enum BuyStop: Equatable { case signIn, suspended, setup, terms }

extension MemberSession {
    /// What's left of joining before they can: their details, their mobile, a top-up.
    var leftToJoin: [Int] { (me?.missing ?? []).filter { (2...4).contains($0) } }

    /// What's stopping them, the first of it (nothing: they can).
    var buyStop: BuyStop? {
        guard signedIn, let me else { return .signIn }
        if me.profile?.suspended == true { return .suspended }
        if !leftToJoin.isEmpty { return .setup }
        return me.profile?.termsCurrent == false ? .terms : nil
    }
}

/// What's still needed before a member can bid: their details, their mobile, a top-up.
struct GateSheet: View {
    @Environment(AppModel.self) private var app
    let missing: [Int]
    let go: () -> Void
    let close: () -> Void

    var body: some View {
        let w = app.words.buy?.gate ?? WordSet()
        SheetPage(title: w["title"], height: .brief, close: close) {
            Text(w["line"]).font(Txt.body).foregroundStyle(Palette.ink2)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(missing, id: \.self) { n in
                    Label { Text(w.map("steps")[String(n)] ?? "").font(Txt.strong) } icon: { Text("\(n)").font(Txt.label) }
                        .foregroundStyle(Palette.ink)
                }
            }
            PillButton(title: "Continue", wide: true, action: go)
            PillButton(title: "Not now", kind: .soft, wide: true, action: close)
        }
    }
}

/// The Terms have changed since they last accepted them: accept the current ones before bidding again.
struct TermsSheet: View {
    @Environment(AppModel.self) private var app
    /// An error message to show here, or nothing (accepted).
    let accept: () async -> String?
    let close: () -> Void
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let w = app.words.buy?.bid ?? WordSet()
        SheetPage(title: w["termsTitle"], height: .brief, close: close) {
            Text(app.linked([w["termsLine"] + " ", "Read the Terms ›"], "/terms")).font(Txt.body).foregroundStyle(Palette.ink2).tint(Palette.blue)
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? "Saving…" : "I accept the terms", wide: true) {
                Task {
                    busy = true
                    error = await accept()
                    busy = false
                }
            }
            .disabled(busy)
            PillButton(title: "Not now", kind: .soft, wide: true, action: close)
        }
    }
}

/// A sheet's page: its title, what's in it (scrolling), and Close.
struct SheetPage<Content: View>: View {
    let title: String
    var height = SheetHeight.tall
    let close: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    WholeWords(title, .h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    content()
                }
                .padding(Metrics.gutter)
            }
            .background(Palette.bg)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", action: close) }
            }
        }
        .sheetPage(height)
        .presentationDetents([.large])
    }
}
