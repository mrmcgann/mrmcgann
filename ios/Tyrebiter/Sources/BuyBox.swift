import SwiftUI
import TyrebiterKit

/// A Buy Now only listing's box (migration 89; Trade Me's multiple-quantity listings, for parts and accessories), as the
/// website's BuyBox: its price each, how many are left, how many the member wants (as many as are left), and Buy Now,
/// reviewed before it's bought. Each purchase is a sale of its own, paid to the seller directly; what's left stays current
/// from the edge's copy of the listing (the bid model's), and it closes once they've all sold. The rules are the
/// database's (buy_now()); the words the website's (shared.json "words.buy.buyOnly", and "buyNow" for paying).
struct BuyBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let listing: Listing
    let model: BidModel
    @State private var qty = 1
    @State private var sheet: Sheet?
    @State private var msg: Say?
    @State private var watchError: String?

    /// What opens over the listing: confirming a purchase of so many, what's left before buying, the new Terms.
    enum Sheet: Identifiable, Equatable {
        case buying(Int), gate, terms

        var id: String {
            switch self {
            case let .buying(q): "buy\(q)"
            case .gate: "gate"
            case .terms: "terms"
            }
        }
    }

    private var lot: CardLot { listing.lot }
    private var buy: BuyWords? { app.words.buy }
    private var w: WordSet { buy?.buyOnly ?? WordSet() }
    private var price: Double { lot.buyNowPrice ?? lot.startPrice ?? 0 }
    private var left: Int { model.box.live.left }
    /// Not for sale any more: closed, taken down, or they've all sold.
    private var ended: Bool { model.box.ended(now: model.now) || left <= 0 }

    var body: some View {
        let v = model.box.live
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(v.quantity > 1 ? "\(w["label"]) · \(w["each"])" : w["label"]).font(Txt.small).foregroundStyle(Palette.muted)
                    Text(Words.money(price)).font(Txt.jakarta("ExtraBold", 34, .largeTitle)).tracking(-1.5).foregroundStyle(Palette.ink)
                }
                Spacer()
                if !ended {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(w["quantity"]).font(Txt.small).foregroundStyle(Palette.muted)
                        Text(Words.availableLine(left)).font(Txt.jakarta("ExtraBold", 22, .title2)).foregroundStyle(Palette.ink)
                    }
                }
            }
            .accessibilityElement(children: .combine)
            VStack(alignment: .leading, spacing: 4) {
                if v.quantitySold > 0 { Text(Words.soldCountLine(v.quantitySold)).font(Txt.small).foregroundStyle(Palette.muted) }
                if !ended, v.endsAt != nil {
                    Text(Words.closesLine(v.endsAt, zone: app.shared.zone(lot.state))).font(Txt.strong).foregroundStyle(Palette.ink)
                    CountdownTo(end: model.box.endsAt).font(Txt.strong).foregroundStyle(Palette.urgent)
                }
                if ended { Text("Closed").font(Txt.strong).foregroundStyle(Palette.ink) }
            }
            if let n = model.me?.bought, n > 0 { bought(n) }
            if !ended {
                openBox
            } else {
                closedBox
            }
            watchButton
        }
        .padding(20)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
        // never more than are left
        .onChange(of: left) { _, most in if qty > max(most, 1) { qty = max(most, 1) } }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case let .buying(q):
                BuyOnlySheet(title: lot.title, sellerType: listing.trade.sellerType, quantity: q, price: price, payList: payList,
                             choices: listing.delivery, last: model.me?.shipTo, combine: model.me?.combine) { delivery in
                    await buyNow(q, delivery)
                } close: { self.sheet = nil }
            case .gate:
                GateSheet(missing: missing) {
                    self.sheet = nil
                    if let first = missing.first { nav.go(.join(step: first)) }
                } close: { self.sheet = nil }
            case .terms:
                TermsSheet { await acceptTerms() } close: { self.sheet = nil }
            }
        }
    }

    // MARK: the parts

    /// What they've bought from it so far, and where their purchases are.
    private func bought(_ n: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Words.boughtLine(n)).font(Txt.body).foregroundStyle(Palette.ink)
            NavigationLink(value: Route.purchases) {
                Text("\(w["seeAll"]) ›").font(Txt.strong).foregroundStyle(Palette.blue)
            }
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Palette.mint, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    @ViewBuilder
    private var openBox: some View {
        VStack(alignment: .leading, spacing: 14) {
            if left > 1 {
                HStack(spacing: 12) {
                    Text(w["quantity"]).font(Txt.strong).foregroundStyle(Palette.ink)
                    Spacer()
                    stepButton("−", label: w["fewer"], enabled: qty > 1) { qty -= 1 }
                    Text("\(qty)").font(Txt.jakarta("ExtraBold", 22, .title2)).monospacedDigit().foregroundStyle(Palette.ink)
                        .frame(minWidth: 44)
                        .accessibilityLabel("\(w["quantity"]) \(qty)")
                    stepButton("+", label: w["more"], enabled: qty < left) { qty += 1 }
                }
            }
            Button { open() } label: {
                Text(w["buy"]).font(Txt.strong).foregroundStyle(.white).frame(maxWidth: .infinity).frame(height: 52)
                    .background(Palette.ink, in: Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 18).padding(.vertical, 16)
        .background(Palette.lime, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        if let m = msg { NoticeBox(text: m.text, ok: m.ok) }
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(w["pay"]).font(Txt.strong)
                Spacer()
                Text(Words.money(Double(qty) * price)).font(Txt.price)
            }
            .foregroundStyle(Palette.ink)
            Text(ways).font(Txt.small).foregroundStyle(Palette.muted)
            Text(delivery).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(.top, 12)
        .overlay(alignment: .top) { Divider() }
    }

    private func stepButton(_ glyph: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(glyph).font(Txt.jakarta("Bold", 22, .title2)).foregroundStyle(Palette.ink).frame(width: 44, height: 44)
                .background(.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.35)
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private var closedBox: some View {
        let closed = buy?.closed ?? WordSet()
        Group {
            if model.box.live.status == "cancelled" {
                Text(closed.list("withdrawn").first ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
                Text(closed.list("withdrawn").dropFirst().first ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
            } else if left <= 0 {
                Text(w["soldOut"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(w["soldOutLine"]).font(Txt.muted).foregroundStyle(Palette.muted)
            } else {
                Text(w["closed"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(w["closedLine"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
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
    /// What's left of joining before they can buy: their details, their mobile, a top-up.
    private var missing: [Int] { (member.me?.missing ?? []).filter { (2...4).contains($0) } }

    // MARK: what the buttons do

    /// Signed out, not set up, suspended or the Terms have changed: say so (or send them to log in) and stop.
    private func needsSetup() -> Bool {
        guard member.signedIn, let me = member.me else {
            nav.signIn(then: .listing(id: lot.id))
            return true
        }
        if me.profile?.suspended == true {
            msg = Say(ok: false, text: buy?.bid["suspended"] ?? "")
            return true
        }
        if !missing.isEmpty {
            sheet = .gate
            return true
        }
        if me.profile?.termsCurrent == false {
            sheet = .terms
            return true
        }
        return false
    }

    private func open() {
        msg = nil
        if needsSetup() { return }
        if model.me?.isSeller == true {
            msg = Say(ok: false, text: w["own"])
            return
        }
        sheet = .buying(min(max(qty, 1), max(left, 1)))
    }

    /// Bought: straight to the purchase. An error message to show in the sheet otherwise.
    private func buyNow(_ quantity: Int, _ delivery: [String: JSON]) async -> String? {
        do {
            let id = try await app.api.buyNow(lot.id, quantity: quantity, delivery: delivery)
            sheet = nil
            await changed()
            nav.push(.purchase(id: id))
            return nil
        } catch let f as APIFailure where f.status == 409 {
            sheet = .terms
            return nil
        } catch {
            await model.sync(app.api)
            return member.words(error)
        }
    }

    /// Their side of it and who they are again (the header's counts, the Terms).
    private func changed() async {
        await model.loadMe(app.api, signedIn: member.signedIn)
        _ = await member.load()
    }

    /// An error message to show in the sheet, or nothing (accepted).
    private func acceptTerms() async -> String? {
        do {
            try await app.api.acceptTerms()
            sheet = nil
            msg = Say(ok: true, text: w["termsThanks"])
            await changed()
            return nil
        } catch {
            return member.words(error)
        }
    }
}

/// Buying so many from a Buy Now only listing, reviewed first (the website's BuyBox modal): what it comes to, the buyer's
/// rights, how the seller takes payment, and the Terms ticked.
struct BuyOnlySheet: View {
    @Environment(AppModel.self) private var app
    let title: String
    let sellerType: String?
    let quantity: Int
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
        let w = app.words.buy?.buyOnly ?? WordSet()
        let buyNow = app.words.buy?.buyNow ?? WordSet()
        let total = Double(quantity) * price
        SheetPage(title: Words.buyOnlyTitle(quantity, total), close: close) {
            Text(Words.buyOnlyLead(title, quantity)).font(Txt.body).foregroundStyle(Palette.ink2)
            Text(app.linked([(app.words.buy?.rights(sellerType) ?? "") + " ", "Your rights ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
            if !choices.isEmpty { DeliveryPicker(choices: choices, quantity: quantity, draft: $draft, combine: combine) }
            VStack(alignment: .leading, spacing: 6) {
                DeliveryTotals(price: total, choice: draft.chosen(choices), quantity: quantity, pay: w["pay"])
                Text(Words.buyNowNote(payList)).font(Txt.small).foregroundStyle(Palette.muted)
            }
            TickRow(on: $ack, text: app.linked(buyNow.list("ack"), "/terms"))
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? w["buying"] : w["confirm"], wide: true) {
                Task {
                    if let p = draft.problem(choices, words: app.words.buy?.delivery ?? WordSet(), combine: combine) { error = p; return }
                    busy = true
                    error = await buy(draft.body(choices))
                    busy = false
                }
            }
            .disabled(busy || !ack)
            .opacity(busy || !ack ? 0.5 : 1)
            PillButton(title: "Cancel", kind: .soft, wide: true, action: close)
        }
        .onAppear { draft.start(choices, last: last) }
    }
}
