import SwiftUI
import TyrebiterKit

/// Making an offer on a private seller's open listing that takes them (migration 150), the reference site's way, as the website's
/// OfferBox: how much (each, and how many, from a Buy Now only listing), how they'd get it, as Buy Now asks, and sent once
/// they've ticked that it's a purchase if the seller accepts. Then where their latest is up to: with the seller (they can
/// take it back), a counter-offer to accept or say no to, or how it ended, with another offer while they've some left. An
/// auction says to everyone that it could sell this way before it closes. The rules are the database's
/// (price_offer_make(), price_offer_reply()); the words the website's (shared.json "words.buy.makeOffer"). Shows nothing on
/// a listing that doesn't take offers.
struct OfferBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.scenePhase) private var phase
    let listing: Listing
    let model: BidModel
    /// It's sold, or something about it changed: the listing read again.
    var reload: () async -> Void = {}
    @State private var asking: Asking?
    @State private var sheet: Sheet?
    @State private var busy = false
    @State private var msg: Say?

    /// What's asked in the box before it's done: taking their offer back, or saying no to a counter-offer.
    enum Asking { case takeBack, decline }

    /// What opens over the listing: making an offer, accepting a counter-offer, what's left before they can, the new Terms.
    enum Sheet: String, Identifiable {
        case making, accepting, gate, terms
        var id: String { rawValue }
    }

    private var buy: BuyWords? { app.words.buy }
    private var w: WordSet { buy?.makeOffer ?? WordSet() }
    private var zone: Zone { app.shared.zone(listing.lot.state) }
    /// The listing with its price and bids as they are now.
    private var lot: CardLot { listing.lot.now(model.box.live) }
    /// What happens to its background check as an offer's accepted: read again first, while its price has paid for that
    /// (migration 159), else when it was last read; and what's said while it's read again.
    private func checked(_ side: OfferSide) -> String? { app.words.background?.offerLine(listing.background, side) }
    private var checking: String? { listing.background?.recheck == true ? app.words.background?.offer("checking") : nil }
    private var mine: MyPriceOffer? { model.me?.priceOffer }
    private var waiting: Bool { mine?.offer?.waiting == true }
    /// Open to one from this visitor: what the listing says, then (once it's read) what the database says of this member.
    private var taking: Bool { MakeOffer.takes(lot, now: app.now()) && (model.me == nil || mine?.can == true) }
    /// How many can be offered for: what's left of a Buy Now only listing.
    private var stock: Int { lot.isBuyOnly ? max(lot.left, 1) : 1 }
    /// Making another while a counter-offer waits answers it, so the step says so.
    private var replaces: String? {
        guard let o = mine?.offer, o.status == "countered" else { return nil }
        return Words.fill(w["replaces"], ["counter": counter(o)])
    }
    /// How they'd pay: into the seller's account, or (an asking price) the way the two of them agree.
    private var payNote: String {
        if lot.isAsking { return w["arrange"] }
        return Words.buyNowNote(Words.paymentLines(listing.trade.payMethods, note: listing.trade.payNote, labels: app.words.pay))
    }

    var body: some View {
        Group {
            if let m = mine, let o = m.offer, let v = MakeOffer.mine(m, zone: zone, words: w) {
                offerBox(o, v, can: m.can)
            } else if taking {
                makeBox
            }
        }
        // a counter-offer's answer, asked for from its alert
        .onChange(of: model.asked, initial: true) { _, step in
            guard let step, step == .accept || step == .decline, mine?.offer?.status == "countered" else { return }
            model.asked = nil
            if step == .accept { openAccept() } else { asking = .decline }
        }
        .sheet(item: $sheet) { which in
            switch which {
            case .making:
                MakeOfferSheet(title: listing.lot.title, sellerType: listing.trade.sellerType, range: MakeOffer.range(lot), stock: stock, payNote: payNote,
                               replaces: replaces, checked: checked(.buyer), choices: listing.delivery, last: model.me?.shipTo, combine: model.me?.combine) { amount, quantity, delivery in
                    await send(amount, quantity, delivery)
                } close: { sheet = nil }
            case .accepting:
                if let o = mine?.offer {
                    CounterOfferSheet(title: listing.lot.title, sellerType: listing.trade.sellerType, offer: o, payNote: payNote,
                                      checked: checked(.accept), checking: checking) { await accept() } close: { sheet = nil }
                }
            case .gate:
                GateSheet(missing: member.leftToJoin) {
                    sheet = nil
                    if let first = member.leftToJoin.first { nav.go(.join(step: first)) }
                } close: { sheet = nil }
            case .terms:
                TermsSheet { await acceptTerms() } close: { sheet = nil }
            }
        }
        // an offer waiting on either of them is looked at again while it's on screen, and when they come back to the app
        .task(id: waiting) {
            guard waiting else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                if !Task.isCancelled && !busy && sheet == nil { await look() }
            }
        }
        .onChange(of: phase) { _, now in
            if now == .active && waiting { Task { await look() } }
        }
    }

    // MARK: the box

    private var makeBox: some View {
        VStack(alignment: .leading, spacing: 10) {
            WholeWords(w["title"], .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w["lead"]).font(Txt.muted).foregroundStyle(Palette.muted)
            if !lot.isAsking && !lot.isBuyOnly { Text(w["auction"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            PillButton(title: w["open"], kind: .dark, wide: true) { open() }
                .accessibilityIdentifier("make-offer")
            if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func offerBox(_ o: PriceOffer, _ v: MyOfferLines, can: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            WholeWords(v.title, .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(v.line).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityIdentifier("my-offer-line")
            if let until = v.until { Text(until).font(Txt.muted).foregroundStyle(Palette.ink2) }
            switch v.act {
            case .answer?:
                if asking == .decline {
                    ask(Words.fill(w["declineAsk"], ["counter": counter(o)]), yes: w["declineYes"], no: w["cancel"], op: "decline")
                } else {
                    PillButton(title: Words.fill(w["accept"], ["counter": counter(o)]), wide: true) { openAccept() }
                        .disabled(busy)
                        .accessibilityIdentifier("counter-accept")
                    PillButton(title: w["decline"], kind: .white, wide: true) { asking = .decline }
                        .disabled(busy)
                        .accessibilityIdentifier("counter-decline")
                }
            case .takeBack?:
                if asking == .takeBack {
                    ask(Words.fill(w["takeBackAsk"], ["most": "\(MakeOffer.most)"]), yes: w["takeBackYes"], no: w["keep"], op: "withdraw")
                } else {
                    Button(w["takeBack"]) { asking = .takeBack }
                        .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                        .disabled(busy)
                        .accessibilityIdentifier("offer-take-back")
                }
            case nil:
                EmptyView()
            }
            if o.status == "accepted", let invoice = o.invoiceId {
                PillButton(title: w["seePurchase"], kind: .dark, height: 44) { nav.push(.purchase(id: invoice)) }
            }
            if let again = v.again { Text(again).font(Txt.small).foregroundStyle(Palette.ink2) }
            if can {
                PillButton(title: w["again"], kind: .white, height: 44) { open() }
                    .disabled(busy)
                    .accessibilityIdentifier("make-offer-again")
            }
            if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(v.act == .answer ? Palette.sun : o.status == "accepted" ? Palette.mint : Palette.panel, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("my-offer")
    }

    /// Asked in the box before it's done, never a pop-up.
    private func ask(_ question: String, yes: String, no: String, op: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            AskedHere(question, font: Txt.body)
            PillButton(title: busy ? "…" : yes, kind: .dark, wide: true) { Task { await reply(op) } }
                .disabled(busy)
                .accessibilityIdentifier("offer-reply-yes")
            PillButton(title: no, kind: .soft, wide: true) { asking = nil }
        }
        .padding(14)
        .filled(Palette.card, radius: 16)
    }

    private func counter(_ o: PriceOffer) -> String { MakeOffer.money(o.counter ?? 0, o.quantity) }

    // MARK: what the buttons do

    /// Someone who can't yet is asked for what's missing, or told why.
    private func stopped() -> Bool {
        msg = nil
        switch member.buyStop {
        case nil: return false
        case .signIn?: nav.signIn(then: .listing(id: listing.lot.id))
        case .suspended?: msg = Say(ok: false, text: buy?.bid["suspended"] ?? "")
        case .setup?: sheet = .gate
        case .terms?: sheet = .terms
        }
        return true
    }

    private func open() {
        if stopped() { return }
        asking = nil
        sheet = .making
    }

    private func openAccept() {
        if stopped() { return }
        asking = nil
        sheet = .accepting
    }

    /// Sent, and with the seller. An error message to show in the sheet otherwise.
    private func send(_ amount: Double, _ quantity: Int, _ delivery: [String: JSON]) async -> String? {
        do {
            try await app.api.makeOffer(listing.lot.id, amount: amount, quantity: quantity, delivery: delivery)
            sheet = nil
            await changed()
            return nil
        } catch let f as APIFailure where f.isTerms {
            sheet = .terms
            return nil
        } catch {
            await model.loadMe(app.api, signedIn: member.signedIn)
            return member.words(error)
        }
    }

    /// The counter-offer accepted: a purchase, so straight to it. An error message to show in the sheet otherwise.
    private func accept() async -> String? {
        do {
            let done = try await app.api.replyToOffer(listing.lot.id, op: "accept")
            sheet = nil
            await changed()
            await reload()
            if let invoice = done.invoiceId { nav.push(.purchase(id: invoice)) }
            return nil
        } catch let f as APIFailure where f.isTerms {
            sheet = .terms
            return nil
        } catch let f as APIFailure where f.code == "background" {
            // checking it again turned something up (migration 157), so it isn't sold: why, and the listing as it is now
            sheet = nil
            msg = Say(ok: false, text: f.message)
            await changed()
            await reload()
            return nil
        } catch {
            await model.loadMe(app.api, signedIn: member.signedIn)
            return member.words(error)
        }
    }

    /// Their offer taken back, or the counter-offer turned down.
    private func reply(_ op: String) async {
        busy = true
        msg = nil
        defer { busy = false }
        do {
            try await app.api.replyToOffer(listing.lot.id, op: op)
            asking = nil
            await changed()
        } catch {
            asking = nil
            msg = Say(ok: false, text: member.words(error))
            await model.loadMe(app.api, signedIn: member.signedIn)
        }
    }

    /// An error message to show in the sheet, or nothing (accepted).
    private func acceptTerms() async -> String? {
        do {
            try await app.api.acceptTerms()
            sheet = nil
            msg = Say(ok: true, text: buy?.buyOnly["termsThanks"] ?? "")
            await changed()
            return nil
        } catch {
            return member.words(error)
        }
    }

    /// Their side of it, and who they are again (the watchlist it's on now, the counts).
    private func changed() async {
        await model.loadMe(app.api, signedIn: member.signedIn)
        await member.load()
    }

    /// Whether the other of them has answered: their side of it again, and the listing once it's sold to them.
    private func look() async {
        let was = mine?.offer?.status
        await model.loadMe(app.api, signedIn: member.signedIn)
        if was != "accepted" && mine?.offer?.status == "accepted" { await reload() }
    }
}

/// An offer's step (the website's): how much, for each and how many from a Buy Now only listing's; how they'd get it, as
/// Buy Now asks; what it comes to and how they'd pay; how long the seller has; their rights; and the tick that it's a
/// purchase if the seller accepts.
struct MakeOfferSheet: View {
    @Environment(AppModel.self) private var app
    let title: String
    let sellerType: String?
    /// What it has to be between, as the bidding is now.
    let range: (min: Double, max: Double?)
    let stock: Int
    let payNote: String
    /// Making another while a counter-offer waits answers it, so it says so.
    var replaces: String?
    /// What happens to its background check if the seller accepts: read again first, or last read when.
    var checked: String?
    var choices: [DeliveryChoice] = []
    var last: ShipTo?
    var combine: CombineWith?
    /// An error message to show here, or nothing (sent), given how much for each, how many and the way chosen.
    let send: (Double, Int, [String: JSON]) async -> String?
    let close: () -> Void
    @State private var text = ""
    @State private var quantity = 1
    @State private var ack = false
    @State private var busy = false
    @State private var error: String?
    @State private var draft = DeliveryDraft()

    var body: some View {
        let w = app.words.buy?.makeOffer ?? WordSet()
        let typed = MakeOffer.amount(text)
        SheetPage(title: w["title"], close: close) {
            Text(title).font(Txt.body).foregroundStyle(Palette.ink2)
            if let replaces { NoticeBox(text: replaces) }
            MoneyField(label: w[stock > 1 ? "amountEach" : "amount"], text: $text, hint: MakeOffer.hint(min: range.min, max: range.max, words: w))
                .accessibilityIdentifier("offer-price")
            if stock > 1 {
                HowMany(label: app.words.buy?.buyOnly["quantity"] ?? "", most: stock, quantity: $quantity)
            }
            if !choices.isEmpty { DeliveryPicker(choices: choices, quantity: quantity, draft: $draft, combine: combine) }
            VStack(alignment: .leading, spacing: 6) {
                // what they'd pay, once there's an amount
                if let typed, typed > 0 { DeliveryTotals(price: Double(quantity) * typed, choice: draft.chosen(choices), quantity: quantity, pay: w["pay"]) }
                Text(payNote).font(Txt.small).foregroundStyle(Palette.muted)
            }
            Text(Words.fill(w["rules"], ["most": "\(MakeOffer.most)"])).font(Txt.small).foregroundStyle(Palette.muted)
            if let checked { Text(checked).font(Txt.small).foregroundStyle(Palette.muted) }
            Text(app.linked([(app.words.buy?.rights(sellerType) ?? "") + " ", "Your rights ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
            TickRow(on: $ack, text: app.linked(w.list("ack"), "/terms"))
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? w["sending"] : typed.map { Words.fill(w["send"], ["price": Words.money($0 * Double(quantity))]) } ?? w["open"], wide: true) {
                Task { await go() }
            }
            .disabled(busy || !ack)
            .accessibilityIdentifier("offer-send")
            PillButton(title: w["cancel"], kind: .soft, wide: true, action: close)
        }
        .onAppear { draft.start(choices, last: last) }
        // never more than are left
        .onChange(of: stock) { _, most in if quantity > most { quantity = max(most, 1) } }
    }

    private func go() async {
        let w = app.words.buy?.makeOffer ?? WordSet()
        if let p = MakeOffer.problem(text, min: range.min, max: range.max, words: w)
            ?? draft.problem(choices, words: app.words.buy?.delivery ?? WordSet(), combine: combine) {
            error = p
            return
        }
        guard let amount = MakeOffer.amount(text) else { return }
        busy = true
        error = await send(amount, quantity, draft.body(choices))
        busy = false
    }
}

/// Accepting the seller's counter-offer, reviewed first: what it buys, what it comes to with the way they said they'd get
/// it, how they'd pay, and their rights.
struct CounterOfferSheet: View {
    @Environment(AppModel.self) private var app
    let title: String
    let sellerType: String?
    let offer: PriceOffer
    let payNote: String
    /// What happens to its background check as they accept, and what's said while it's read again (or nothing).
    var checked: String?
    var checking: String?
    /// An error message to show here, or nothing (bought).
    let accept: () async -> String?
    let close: () -> Void
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let w = app.words.buy?.makeOffer ?? WordSet()
        let total = (offer.counter ?? 0) * Double(offer.quantity)
        SheetPage(title: Words.fill(w["acceptTitle"], ["counter": Words.money(total)]), close: close) {
            Text(Words.fill(w["acceptLead"], ["title": title])).font(Txt.body).foregroundStyle(Palette.ink2)
            VStack(alignment: .leading, spacing: 6) {
                DeliveryTotals(price: total, choice: offer.delivery, quantity: offer.quantity, pay: w["pay"])
                Text(payNote).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if let checked { Text(checked).font(Txt.small).foregroundStyle(Palette.muted) }
            Text(app.linked([(app.words.buy?.rights(sellerType) ?? "") + " ", "Your rights ›"], "/terms#m-rights"))
                .font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue)
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? checking ?? w["accepting"] : w["acceptYes"], wide: true) {
                Task {
                    busy = true
                    error = await accept()
                    busy = false
                }
            }
            .disabled(busy)
            .accessibilityIdentifier("counter-accept-yes")
            PillButton(title: w["cancel"], kind: .soft, wide: true, action: close)
        }
    }
}

/// How many, from a listing with several: one fewer, how many now, and one more, up to as many as are left.
struct HowMany: View {
    @Environment(AppModel.self) private var app
    let label: String
    let most: Int
    @Binding var quantity: Int
    var fill: Color?

    var body: some View {
        let w = app.words.buy?.buyOnly ?? WordSet()
        Ends(under: 8) {
            Text(label).font(Txt.strong).foregroundStyle(Palette.ink)
        } second: {
            HStack(spacing: 12) {
                step("−", label: w["fewer"], enabled: quantity > 1) { quantity -= 1 }
                Text("\(quantity)").font(Txt.jakarta("ExtraBold", 22, .title2)).monospacedDigit().foregroundStyle(Palette.ink)
                    .frame(minWidth: 44)
                    .accessibilityLabel("\(label) \(quantity)")
                step("+", label: w["more"], enabled: quantity < most) { quantity += 1 }
            }
        }
    }

    private func step(_ glyph: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(glyph).font(Txt.jakarta("Bold", 22, .title2)).noBigger(.accessibility1).foregroundStyle(Palette.ink).square(44)
                .soft(fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.35)
        .accessibilityLabel(label)
    }
}

// MARK: the seller's side

/// The offers on one of a private seller's listings (migration 150), on its own page in My listings, as the website's
/// SellerOffersBox: whether it takes them, changed any time; each waiting offer, with who it's from by their member name
/// and feedback, how much, how they'd get it and until when, accepted, declined or answered with one counter-offer (each
/// asked here first); a counter-offer they can take back; and the earlier ones, with how each ended. Accepting one is a
/// sale. The rules are the database's (price_offer_answer()); the words the website's (shared.json "words.mine.offers").
struct SellerOffersBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let listing: MyListing
    let offers: ListingOffers
    /// An offer's answer asked for from its alert (migration 174): asked here once, and gone.
    var asked: Binding<AlertStep?> = .constant(nil)
    /// Something changed: My listing read again (one accepted is a sale, so its page says so).
    var changed: () async -> Void = {}
    @State private var step: Step?
    @State private var amount = ""
    @State private var busy = false
    /// What went wrong, by the offer it was about (0: whether the listing takes them).
    @State private var problem: (id: Int, text: String)?

    /// What's being asked about one offer.
    struct Step: Equatable {
        enum What { case accept, decline, counter, back }
        var id: Int
        var what: What
    }

    private var w: WordSet { app.words.mine?.offers ?? WordSet() }
    private var zone: Zone { app.shared.zone(listing.state) }
    /// How many are left of a Buy Now only listing (one for anything else): accepting some leaves the rest listed.
    private var left: Int { listing.buyOnly ? listing.left : 1 }
    /// Said for the whole listing: its switch, or an offer that's closed since (checked again as it was accepted, say).
    private var whole: String? { problem.flatMap { p in offers.open.contains { $0.id == p.id } ? nil : p.text } }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            WholeWords(offers.open.isEmpty ? w["title"] : "\(w["title"]) (\(offers.open.count))", .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if offers.can {
                Text(MakeOffer.nowLine(on: offers.on, problem: offers.problem, words: w) + (offers.on ? "" : " " + (offers.open.isEmpty ? w["takeHint"] : w["offNote"])))
                    .font(Txt.muted).foregroundStyle(Palette.muted)
                Button(w[offers.on ? "turnOff" : "turnOn"]) { Task { await flip() } }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    .disabled(busy)
                    .accessibilityIdentifier("offers-switch")
            }
            if offers.open.isEmpty && offers.on && offers.can { Text(w["none"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            ForEach(offers.open) { o in one(o) }
            if !offers.earlier.isEmpty {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(offers.earlier) { o in
                            Text(MakeOffer.earlierLine(o, zone: zone, words: w)).font(Txt.muted).foregroundStyle(Palette.muted)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.top, 8)
                } label: {
                    Text("\(w["earlier"]) (\(offers.earlier.count))").font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                }
                .tint(Palette.ink)
            }
            if let whole { NoticeBox(text: whole).accessibilityIdentifier("offers-problem") }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("seller-offers")
        .onAppear { take() }
    }

    /// The offer an alert's button was for, with that answer asked: nothing when it's been answered or has run out since.
    private func take() {
        guard let wanted = asked.wrappedValue else { return }
        asked.wrappedValue = nil
        guard let o = offers.open.first(where: { Int64($0.id) == wanted.offer && $0.status == "open" }) else { return }
        switch wanted.press {
        case .accept: start(o, .accept)
        case .decline: start(o, .decline)
        case .counter where offers.max.map({ $0 > o.amount }) ?? true: start(o, .counter)
        default: break
        }
    }

    private func one(_ o: PriceOffer) -> some View {
        let v = MakeOffer.seller(o, zone: zone, words: w)
        return VStack(alignment: .leading, spacing: 8) {
            Text(v.price).font(Txt.jakarta("ExtraBold", 22, .title2)).tracking(-0.5).foregroundStyle(Palette.ink)
            Button {
                if let name = o.from, !name.isEmpty { nav.push(.member(name: name)) }
            } label: {
                (Text(v.who).font(Txt.strong).foregroundColor((o.from ?? "").isEmpty ? Palette.ink : Palette.blue) + Text(" · \(v.feedback)").foregroundColor(Palette.muted))
                    .font(Txt.body).multilineTextAlignment(.leading)
            }
            .buttonStyle(PressStyle())
            .disabled((o.from ?? "").isEmpty)
            Text(v.how).font(Txt.muted).foregroundStyle(Palette.muted)
            Text(v.until).font(Txt.muted).foregroundStyle(Palette.ink2)
            if let s = step, s.id == o.id {
                if s.what == .counter { counterForm(o) } else { ask(o, s.what) }
            } else if o.status == "open" {
                // one under the other: side by side, "Counter-offer" doesn't fit on a phone
                PillButton(title: w["accept"], wide: true, height: 48) { start(o, .accept) }
                    .disabled(busy)
                    .accessibilityIdentifier("offer-accept")
                // whether there's a whole dollar between their offer and the listing's price for a counter-offer
                if offers.max.map({ $0 > o.amount }) ?? true {
                    PillButton(title: w["counter"], kind: .soft, wide: true, height: 48) { start(o, .counter) }
                        .disabled(busy)
                        .accessibilityIdentifier("offer-counter")
                }
                PillButton(title: w["decline"], kind: .soft, wide: true, height: 48) { start(o, .decline) }
                    .disabled(busy)
                    .accessibilityIdentifier("offer-decline")
            } else {
                Button(w["takeBack"]) { start(o, .back) }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    .disabled(busy)
                    .accessibilityIdentifier("counter-back")
            }
            if let problem, problem.id == o.id { NoticeBox(text: problem.text) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.card, radius: 18)
    }

    private func counterForm(_ o: PriceOffer) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            MoneyField(label: w[o.quantity > 1 ? "counterLabelEach" : "counterLabel"], text: $amount, hint: MakeOffer.counterHint(o.amount, max: offers.max, words: w))
                .accessibilityIdentifier("counter-amount")
            PillButton(title: busy ? w["counterSending"] : w["counterSend"], kind: .dark, wide: true) { Task { await counter(o) } }
                .disabled(busy)
                .accessibilityIdentifier("counter-send")
            PillButton(title: w["cancel"], kind: .soft, wide: true) { step = nil }
        }
    }

    private func ask(_ o: PriceOffer, _ what: Step.What) -> some View {
        let price = MakeOffer.money(o.amount, o.quantity)
        let question = what == .accept ? MakeOffer.acceptAsk(o, left: left, words: w)
            : what == .decline ? Words.fill(w["declineAsk"], ["price": price]) : Words.fill(w["takeBackAsk"], ["counter": MakeOffer.money(o.counter ?? 0, o.quantity)])
        // its records are read again first as they accept, while its price has paid for that (migration 159)
        let checks = what == .accept ? app.words.background : nil, check = listing.background?.check
        let accepting = check?.recheck == true ? checks?.offer("checking") : nil
        let yes = what == .accept ? (busy ? accepting ?? w["accepting"] : w["acceptYes"]) : w[what == .decline ? "declineYes" : "takeBackYes"]
        return VStack(alignment: .leading, spacing: 10) {
            AskedHere(question, font: Txt.body)
            if let line = checks?.offerLine(check, .seller) { Text(line).font(Txt.muted).foregroundStyle(Palette.muted) }
            PillButton(title: yes, kind: what == .accept ? .blue : .dark, wide: true) {
                Task { await answer(o, op: what == .accept ? "accept" : what == .decline ? "decline" : "take-back") }
            }
            .disabled(busy)
            .accessibilityIdentifier("offer-yes")
            PillButton(title: w[what == .accept ? "cancel" : "keep"], kind: .soft, wide: true) { step = nil }
        }
    }

    // MARK: what the buttons do

    private func start(_ o: PriceOffer, _ what: Step.What) {
        problem = nil
        amount = ""
        step = Step(id: o.id, what: what)
    }

    private func counter(_ o: PriceOffer) async {
        if let p = MakeOffer.counterProblem(amount, amount: o.amount, max: offers.max, words: w) {
            problem = (o.id, p)
            return
        }
        await answer(o, op: "counter", amount: MakeOffer.amount(amount))
    }

    private func answer(_ o: PriceOffer, op: String, amount: Double? = nil) async {
        await act(o.id) { try await app.api.answerOffer(o.id, op: op, amount: amount) }
    }

    private func flip() async {
        await act(0) { try await app.api.takeOffers(listing.id, on: !offers.on) }
    }

    /// Does it, then reads the listing again either way: a refusal usually means the offer has moved on.
    private func act<T>(_ id: Int, _ work: () async throws -> T) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            _ = try await work()
            step = nil
        } catch {
            problem = (id, member.words(error))
        }
        await changed()
    }
}

/// Every offer waiting on the seller, on My listings (the website's "Offers to answer"): the one that runs out soonest
/// first, each opening its listing's page, where it's answered.
struct OffersToAnswerBox: View {
    @Environment(AppModel.self) private var app
    let items: [OfferToAnswer]

    var body: some View {
        let w = app.words.mine?.offers ?? WordSet()
        VStack(alignment: .leading, spacing: 10) {
            WholeWords("\(w["toAnswer"]) (\(items.count))", .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w["toAnswerLead"]).font(Txt.small).foregroundStyle(Palette.muted)
            ForEach(items) { t in
                NavigationLink(value: Route.myListing(id: t.lot)) {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(t.title).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                            Text(t.line).font(Txt.small).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                        }
                        Spacer(minLength: 0)
                        Glyph(ico: .chevron, size: 14).foregroundStyle(Palette.muted)
                    }
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                    .accessibilityElement(children: .combine)
                }
                .buttonStyle(PressStyle())
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .filled(Palette.panel, radius: 22)
        .accessibilityIdentifier("offers-to-answer")
    }
}

extension CardLot {
    /// What it's at in one figure, as a small card writes it: its price in full, that it's on application (migration 164), or
    /// just "Sold" for an auction an offer sold (never for how much).
    func priceText(_ buy: BuyWords?) -> String {
        if isAsking { return askingView(buy).short }
        return soldByOffer ? buy?.soldByOffer["title"] ?? "" : Words.money(shownPrice)
    }
}
