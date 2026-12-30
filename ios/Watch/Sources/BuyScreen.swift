import SwiftUI
import TyrebiterKit

/// Buying from a wrist: Buy Now, some of a Buy Now only listing's, a seller's Fixed Price Offer or their counter-offer. What
/// it is, how they'll get it (the ways the app offers, sent to the address they used last), what it comes to, and one button
/// that buys it.
struct BuyScreen: View {
    @Environment(WristModel.self) private var wrist
    @Environment(\.dismiss) private var dismiss
    let listing: Listing
    let model: BidModel
    let way: Buying
    let changed: () async -> Void
    @State private var quantity = 1
    @State private var delivery = DeliveryDraft()
    @State private var read = false
    @State private var busy = false
    @State private var problem: String?
    @State private var bought = false

    private var buy: BuyWords? { wrist.words.buy }
    /// Agreed between the two of them, not paid into an account: an asking price's, or a listing that takes neither a bank
    /// transfer nor PayID.
    static func arranged(_ listing: Listing) -> Bool {
        listing.lot.isAsking || !listing.trade.payMethods.contains { $0 == "bank" || $0 == "payid" }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if bought {
                    Text(wrist.w["bought"]).font(Txt.title).foregroundStyle(Palette.ink)
                    Told(text: wrist.w[Self.arranged(listing) ? "arrangeLine" : "boughtLine"], kind: .done)
                    WideButton(title: wrist.w["done"]) { dismiss() }
                } else {
                    ask
                }
            }
            .padding(.horizontal, 4)
        }
        .onAppear { delivery.start(listing.delivery, last: model.me?.shipTo) }
        .sensoryFeedback(.success, trigger: bought)
    }

    // MARK: what it is

    /// The price of each, how many there are to choose from, and what to say.
    private var each: Double {
        switch way {
        case let .now(price), let .only(price): price
        case let .fixed(o): o.price
        case let .counter(o): o.counter ?? 0
        }
    }

    private var most: Int {
        switch way {
        case .only: model.box.live.left
        case let .fixed(o): o.buyOnly ? o.left : 1
        case .now, .counter: 1
        }
    }

    private var many: Int { if case let .counter(o) = way { o.quantity } else { min(max(quantity, 1), max(most, 1)) } }
    private var price: Double { each * Double(many) }

    private var said: (title: String, lead: String, yes: String, sending: String) {
        let title = listing.lot.title
        let fixed = buy?.fixedOffer ?? WordSet(), counter = buy?.makeOffer ?? WordSet(), only = buy?.buyOnly ?? WordSet()
        switch way {
        case .now: return (Words.buyNowTitle(price), Words.buyNowLead(title), only["confirm"], only["buying"])
        case .only: return (Words.buyOnlyTitle(many, price), Words.buyOnlyLead(title, many), only["confirm"], only["buying"])
        case .fixed:
            return (Words.fill(fixed["acceptTitle"], ["price": Words.money(price)]), Words.fill(fixed["acceptLead"], ["title": title]), fixed["acceptYes"], fixed["accepting"])
        case .counter:
            // its records are read again first, while its price has paid for that
            let checking = listing.background?.recheck == true ? wrist.words.background?.offer("checking") : nil
            return (Words.fill(counter["acceptTitle"], ["counter": Words.money(price)]), Words.fill(counter["acceptLead"], ["title": title]), counter["acceptYes"], checking ?? counter["accepting"])
        }
    }

    /// Buy Now is ticked first, as it is in the app: they've read the listing, and accept the Terms.
    private var ticked: Bool { if case .now = way { true } else if case .only = way { true } else { false } }

    @ViewBuilder
    private var ask: some View {
        let s = said
        Text(s.title).font(Txt.title).foregroundStyle(Palette.ink)
        Text(s.lead).font(Txt.body).foregroundStyle(Palette.ink2)
        if most > 1 { howMany }
        if case let .counter(o) = way { totals(o.delivery) } else {
            ways
            totals(delivery.chosen(listing.delivery))
        }
        Text(pay).font(Txt.small).foregroundStyle(Palette.muted)
        if case .counter = way, let checked = wrist.words.background?.offerLine(listing.background, .accept) {
            Text(checked).font(Txt.small).foregroundStyle(Palette.muted)
        }
        Text(buy?.rights(listing.trade.sellerType) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        if ticked {
            Text(wrist.w["readLine"]).font(Txt.small).foregroundStyle(Palette.muted)
            Tick(on: $read, text: buy?.buyNow.list("ack").joined() ?? "")
        }
        if let problem { Told(text: problem) }
        WideButton(title: busy ? s.sending : s.yes) { Task { await go() } }.disabled(busy || (ticked && !read))
        WideButton(title: wrist.w["back"], kind: .quiet) { dismiss() }.disabled(busy)
    }

    /// How they'd pay: into the seller's account, or the way the two of them agree.
    private var pay: String {
        if listing.lot.isAsking { return buy?.makeOffer["arrange"] ?? "" }
        return Words.buyNowNote(Words.paymentLines(listing.trade.payMethods, note: listing.trade.payNote, labels: wrist.words.pay))
    }

    private var howMany: some View {
        let w = buy?.buyOnly ?? WordSet()
        return HStack(spacing: 8) {
            more("minus", w["fewer"], many - 1)
            Text("\(many)").font(Txt.price).monospacedDigit().foregroundStyle(Palette.ink).frame(maxWidth: .infinity)
                .accessibilityLabel("\(w["quantity"]) \(many)")
            more("plus", w["more"], many + 1)
        }
    }

    private func more(_ symbol: String, _ name: String, _ next: Int) -> some View {
        Button { quantity = next } label: { Image(systemName: symbol).font(Txt.strong) }
            .buttonStyle(.bordered).buttonRepeatBehavior(.enabled)
            .disabled(next < 1 || next > most)
            .accessibilityLabel(name)
    }

    // MARK: how they'll get it

    @ViewBuilder
    private var ways: some View {
        if !listing.delivery.isEmpty {
            Text(buy?.delivery["title"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
            ForEach(listing.delivery) { c in one(c) }
        }
    }

    /// One way to get it, with what it costs, where it'd go and when; one that needs an address it hasn't got is chosen on the
    /// iPhone.
    private func one(_ c: DeliveryChoice) -> some View {
        let stop = stops(c), on = delivery.key == c.key
        return Button { delivery.key = c.key; problem = nil } label: {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: on ? "largecircle.fill.circle" : "circle").font(Txt.strong).foregroundStyle(on ? Palette.blue : Palette.muted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.label).font(Txt.strong).foregroundStyle(stop == nil ? Palette.ink : Palette.muted)
                    ForEach(about(c, stop), id: \.self) { Text($0).font(Txt.small).foregroundStyle(Palette.muted) }
                }
                Spacer(minLength: 0)
            }
            .multilineTextAlignment(.leading)
            .padding(10)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(stop != nil)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// Why it can't be chosen here, or nil: there's no other purchase for it to go with, no address they've used, or one that's
    /// somewhere else.
    private func stops(_ c: DeliveryChoice) -> String? {
        let last = model.me?.shipTo
        switch c.kind {
        case "pickup": return nil
        case "combine": return model.me?.combine == nil ? Words.combineWith(nil, words: buy?.delivery ?? WordSet()) : nil
        default: return Words.shipToProblem(last) != nil ? wrist.w["noAddress"] : Words.reachProblem(kind: c.kind, to: c.to, state: last?.state)
        }
    }

    /// Under a way's name: what it costs, when it'd come, and where it goes (or why not).
    private func about(_ c: DeliveryChoice, _ stop: String?) -> [String] {
        if c.kind == "pickup" { return [] }
        let w = buy?.delivery ?? WordSet()
        var out: [String] = []
        if let cost = Words.shippingCell(c, shipping: Words.shipTotal(c, quantity: many), quantity: many, words: w) { out.append(cost) }
        if let when = Words.arriveLine(c.arrive) { out.append(when) }
        if let stop { return out + [stop] }
        if c.kind == "combine" { return out + [Words.combineWith(model.me?.combine, words: w)] }
        return out + [Words.fill(wrist.w["toAddress"], ["address": Words.shipToLine(model.me?.shipTo)])]
    }

    /// The price, its shipping once a way's chosen, and what they pay the seller.
    private func totals(_ c: DeliveryChoice?) -> some View {
        let w = buy?.delivery ?? WordSet()
        let ship = Words.shipTotal(c, quantity: many)
        return VStack(alignment: .leading, spacing: 4) {
            if let c, c.kind != "pickup" {
                Total(label: w["price"], amount: Words.moneyAuto(price))
                Total(label: w["shipping"], amount: Words.shippingCell(c, shipping: ship, quantity: many, words: w) ?? "")
            }
            Total(label: c != nil ? w["total"] : buy?.buyNow["pay"] ?? "", amount: Words.moneyAuto(price + (ship ?? 0)))
        }
    }

    // MARK: buying it

    private func go() async {
        let choices = listing.delivery
        if case .counter = way {} else if let p = delivery.problem(choices, words: buy?.delivery ?? WordSet(), combine: model.me?.combine) {
            problem = p
            return
        }
        busy = true
        problem = nil
        defer { busy = false }
        let id = listing.lot.id, body = delivery.body(choices)
        do {
            switch way {
            case .now: _ = try await wrist.api.buyNow(id, delivery: body)
            case .only: _ = try await wrist.api.buyNow(id, quantity: many, delivery: body)
            case .fixed: _ = try await wrist.api.acceptFixedOffer(id, quantity: many, delivery: body)
            case .counter: try await wrist.api.replyToOffer(id, op: "accept")
            }
            bought = true
        } catch let f as APIFailure where f.status == 409 {
            problem = wrist.w.map("stop")["terms"] ?? f.message
        } catch {
            problem = await wrist.why(error)
        }
        await changed()
    }
}
