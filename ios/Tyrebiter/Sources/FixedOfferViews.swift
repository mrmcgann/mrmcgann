import SwiftUI
import TyrebiterKit

/// A seller's Fixed Price Offer (migration 131), on the listing for a member it was sent to, as the website's
/// FixedOfferBox: what it is and until when (on the listing's clock), accepting it (how many, from a Buy Now listing's;
/// how they'll get it, as Buy Now asks; a purchase, so on to it) or saying no thanks (asked here first), and where it's up
/// to once it's answered, sold, withdrawn or ended. For a member who bid on or watched a listing that closed without
/// selling, asking its seller for one instead. Shows nothing otherwise. The rules are the database's
/// (fixed_offer_answer(), fixed_offer_ask()); the words the website's (shared.json "words.buy.fixedOffer").
struct FixedOfferBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let listing: Listing
    let model: BidModel
    /// It was answered, asked for or bought: the listing and the member's side of it read again.
    var changed: () async -> Void = {}
    @State private var declining = false
    @State private var busy = false
    @State private var msg: Say?
    /// Its step, while it's open (how many they start with).
    @State private var accepting: Accepting?

    private var w: WordSet { app.words.buy?.fixedOffer ?? WordSet() }

    var body: some View {
        Group {
            if let o = model.me?.fixedOffer {
                offerBox(o)
            } else if let a = model.me?.fixedAsk, a.asked || a.can {
                askBox(a)
            }
        }
        .sheet(item: $accepting) { step in
            if let o = model.me?.fixedOffer {
                FixedOfferAcceptSheet(title: listing.lot.title, offer: o, start: step.quantity, choices: listing.delivery,
                                      last: model.me?.shipTo, combine: model.me?.combine) { quantity, delivery in
                    await accept(quantity, delivery)
                } close: { accepting = nil }
            }
        }
    }

    /// The step's sheet, by how many they started with.
    private struct Accepting: Identifiable {
        let quantity: Int
        var id: Int { quantity }
    }

    private func offerBox(_ o: FixedOfferView) -> some View {
        let v = FixedOffers.lines(o, zone: app.shared.zone(o.state ?? listing.lot.state), words: w)
        return VStack(alignment: .leading, spacing: 10) {
            Text(w["title"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(v.line).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityIdentifier("fixed-offer-line")
            Text(v.until).font(Txt.muted).foregroundStyle(Palette.ink2)
            if v.open {
                Text(v.note).font(Txt.small).foregroundStyle(Palette.ink2)
                if declining {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(w["declineAsk"]).font(Txt.body).foregroundStyle(Palette.ink)
                        PillButton(title: busy ? "…" : w["declineYes"], kind: .dark, wide: true) { Task { await decline() } }
                            .disabled(busy)
                            .accessibilityIdentifier("fixed-decline-yes")
                        PillButton(title: w["keep"], kind: .white, wide: true) { declining = false }
                    }
                    .padding(14)
                    .background(Color.white.opacity(0.6), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                } else {
                    PillButton(title: Words.fill(w["accept"], ["price": Words.money(o.price)]), wide: true) { open() }
                        .disabled(busy)
                        .accessibilityIdentifier("fixed-accept")
                    PillButton(title: w["decline"], kind: .white, wide: true) { declining = true }
                        .disabled(busy)
                        .accessibilityIdentifier("fixed-decline")
                }
            } else if let done = v.done {
                Text(done).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityIdentifier("fixed-offer-done")
                if o.mine == "accepted", let invoice = o.invoiceId {
                    PillButton(title: w["seePurchase"], kind: .dark, height: 44) { nav.push(.purchase(id: invoice)) }
                }
            }
            if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(v.open ? Palette.sun : Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("fixed-offer")
    }

    private func askBox(_ a: FixedAsk) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if a.asked {
                Text(w["asked"]).font(Txt.body).foregroundStyle(Palette.ink).accessibilityIdentifier("fixed-asked")
            } else {
                Text(w["askLine"]).font(Txt.muted).foregroundStyle(Palette.muted)
                PillButton(title: busy ? w["asking"] : w["ask"], kind: .white, wide: true) { Task { await ask() } }
                    .disabled(busy)
                    .accessibilityIdentifier("fixed-ask")
            }
            if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
    }

    // MARK: what the buttons do

    private func open() {
        msg = nil
        guard member.signedIn else {
            nav.signIn(then: .listing(id: listing.lot.id))
            return
        }
        accepting = Accepting(quantity: 1)
    }

    /// Bought: straight to the purchase. An error message to show in the sheet otherwise.
    private func accept(_ quantity: Int, _ delivery: [String: JSON]) async -> String? {
        do {
            let id = try await app.api.acceptFixedOffer(listing.lot.id, quantity: quantity, delivery: delivery)
            accepting = nil
            await again()
            if let id { nav.push(.purchase(id: id)) }
            return nil
        } catch {
            await again()
            return member.words(error)
        }
    }

    private func decline() async {
        busy = true
        defer { busy = false }
        do {
            try await app.api.declineFixedOffer(listing.lot.id)
            declining = false
            await again()
        } catch {
            msg = Say(ok: false, text: member.words(error))
        }
    }

    private func ask() async {
        busy = true
        defer { busy = false }
        do {
            try await app.api.askFixedOffer(listing.lot.id)
            await again()
        } catch {
            msg = Say(ok: false, text: member.words(error))
        }
    }

    /// Their side of it again, and the listing (sold, or with fewer left).
    private func again() async {
        await model.loadMe(app.api, signedIn: member.signedIn)
        await changed()
    }
}

/// Accepting a Fixed Price Offer, reviewed first (the website's step): what it buys, how many from a Buy Now listing's
/// (as many as are left), how they'll get it (as Buy Now asks), and what it comes to.
struct FixedOfferAcceptSheet: View {
    @Environment(AppModel.self) private var app
    let title: String
    let offer: FixedOfferView
    let start: Int
    var choices: [DeliveryChoice] = []
    var last: ShipTo? = nil
    var combine: CombineWith? = nil
    /// An error message to show here, or nothing (bought), given how many and the way chosen.
    let accept: (Int, [String: JSON]) async -> String?
    let close: () -> Void
    @State private var quantity = 1
    @State private var busy = false
    @State private var error: String?
    @State private var draft = DeliveryDraft()

    var body: some View {
        let w = app.words.buy?.fixedOffer ?? WordSet()
        let total = Double(quantity) * offer.price
        SheetPage(title: Words.fill(w["acceptTitle"], ["price": Words.money(total)]), close: close) {
            Text(Words.fill(w["acceptLead"], ["title": title])).font(Txt.body).foregroundStyle(Palette.ink2)
            if offer.buyOnly && offer.left > 1 {
                HStack(spacing: 12) {
                    Text(w["howMany"]).font(Txt.strong).foregroundStyle(Palette.ink)
                    Spacer()
                    step("−", label: app.words.buy?.buyOnly["fewer"] ?? "", enabled: quantity > 1) { quantity -= 1 }
                    Text("\(quantity)").font(Txt.jakarta("ExtraBold", 22, .title2)).monospacedDigit().foregroundStyle(Palette.ink)
                        .frame(minWidth: 44)
                        .accessibilityLabel("\(w["howMany"]) \(quantity)")
                    step("+", label: app.words.buy?.buyOnly["more"] ?? "", enabled: quantity < offer.left) { quantity += 1 }
                }
            }
            if !choices.isEmpty { DeliveryPicker(choices: choices, quantity: quantity, draft: $draft, combine: combine) }
            DeliveryTotals(price: total, choice: draft.chosen(choices), quantity: quantity, pay: app.words.buy?.buyNow["pay"] ?? "")
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? w["accepting"] : w["acceptYes"], wide: true) {
                Task {
                    if let p = draft.problem(choices, words: app.words.buy?.delivery ?? WordSet(), combine: combine) { error = p; return }
                    busy = true
                    error = await accept(quantity, draft.body(choices))
                    busy = false
                }
            }
            .disabled(busy)
            .opacity(busy ? 0.5 : 1)
            .accessibilityIdentifier("fixed-accept-yes")
            PillButton(title: w["keep"], kind: .soft, wide: true, action: close)
        }
        .onAppear {
            quantity = min(max(start, 1), max(offer.left, 1))
            draft.start(choices, last: last)
        }
    }

    private func step(_ glyph: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(glyph).font(Txt.jakarta("Bold", 22, .title2)).foregroundStyle(Palette.ink).frame(width: 44, height: 44)
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.35)
        .accessibilityLabel(label)
    }
}

/// Sending a Fixed Price Offer from My listing (migration 131), as the website's My listings: on an auction or a Buy Now
/// listing that closed without selling (or with some of it left), within 45 days. The price (each, and how many, for a
/// Buy Now listing's), how long members have to accept it, and who gets it (its bidders by the names its bid history
/// shows them by, and whether the members watching it do: never who they are); checked first, showing exactly what
/// they'll get, then sent. Once it's sent, how it's going, and withdrawing it (asked here first) until someone accepts
/// it. Shows nothing for a listing nobody bid on or watched. The words are shared.json's "words.mine.fixedOffer".
struct FixedOfferSendBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let listing: MyListing
    let brief: FixedOfferBrief
    /// It was sent or withdrawn: My listing read again.
    var changed: () async -> Void = {}
    @State private var view: FixedOfferSendView?
    @State private var price = ""
    @State private var quantity = "1"
    @State private var days = 3
    @State private var picked: [String] = []
    @State private var watchers = true
    @State private var checked: FixedOfferCheck?
    @State private var busy = false
    @State private var withdrawing = false
    @State private var error: String?

    private var w: WordSet { app.words.mine?.fixedOffer ?? WordSet() }
    private var zone: Zone { app.shared.zone(listing.state) }

    var body: some View {
        if let o = brief.offer {
            sentBox(o)
        } else if brief.shown {
            sendBox
        }
    }

    private func sentBox(_ o: FixedOfferDoc) -> some View {
        let s = FixedOffers.sentLines(o, zone: zone, buyOnly: listing.buyOnly, words: w)
        return VStack(alignment: .leading, spacing: 10) {
            Text(w["title"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(s.sent).font(Txt.body).foregroundStyle(Palette.ink).accessibilityIdentifier("fixed-sent")
            Text(s.progress).font(Txt.muted).foregroundStyle(Palette.muted).accessibilityIdentifier("fixed-progress")
            if o.status == "open" {
                if withdrawing {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(w["withdrawAsk"]).font(Txt.body).foregroundStyle(Palette.ink)
                        PillButton(title: busy ? "…" : w["withdrawYes"], kind: .dark, wide: true) { Task { await withdraw() } }
                            .disabled(busy)
                        PillButton(title: w["keep"], kind: .white, wide: true) { withdrawing = false }
                    }
                } else {
                    Button(w["withdraw"]) { withdrawing = true }.font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
            if let error { NoticeBox(text: error) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
    }

    private var sendBox: some View {
        VStack(alignment: .leading, spacing: 12) {
            if brief.asks > 0 {
                Text(brief.asks == 1 ? w["askOne"] : Words.fill(w["askMany"], ["n": "\(brief.asks)"])).font(Txt.strong).foregroundStyle(Palette.ink)
            }
            if let v = view {
                form(v)
            } else {
                Text(listing.buyOnly ? w["ledeEach"] : w["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
                PillButton(title: busy ? "…" : w["open"], wide: true) { Task { await start() } }
                    .disabled(busy)
                    .accessibilityIdentifier("fixed-open")
            }
            if let error { NoticeBox(text: error) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
    }

    @ViewBuilder
    private func form(_ v: FixedOfferSendView) -> some View {
        Text(w["title"]).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
        Text("\(listing.buyOnly ? w["ledeEach"] : w["lede"]) \(Words.fill(w["until"], ["day": FixedOffers.when(v.until, zone: zone)]))")
            .font(Txt.muted).foregroundStyle(Palette.muted)
        if !v.can {
            NoticeBox(text: v.problem ?? "")
        } else if v.bidders.isEmpty && v.watchers == 0 {
            Text(w["nobody"]).font(Txt.muted).foregroundStyle(Palette.muted)
        } else {
            FieldBox(label: listing.buyOnly ? w["priceEach"] : w["price"], text: changing($price), kind: .number)
            if listing.buyOnly {
                FieldBox(label: w["quantity"], text: changing($quantity), hint: Words.fill(w["quantityHint"], ["left": "\(v.left)"]), kind: .number)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(w["days"]).font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: FixedOffers.days.map { (value: $0, label: FixedOffers.dayLabel($0, words: w)) }, selected: days) {
                    days = $0
                    checked = nil
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(w["who"]).font(Txt.label).foregroundStyle(Palette.ink)
                ForEach(v.bidders, id: \.key) { b in
                    BidderTick(name: b.key, line: Words.fill(b.highest ? w["bidderHighest"] : w["bidder"], ["top": Words.money(b.top)]),
                               on: picked.contains(b.key)) {
                        picked = picked.contains(b.key) ? picked.filter { $0 != b.key } : picked + [b.key]
                        checked = nil
                    }
                }
                if v.watchers > 0 {
                    CheckRow(label: v.watchers == 1 ? w["watcherOne"] : Words.fill(w["watcherMany"], ["n": "\(v.watchers)"]), on: watchers) {
                        watchers.toggle()
                        checked = nil
                    }
                    Text(w["watchersHint"]).font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(w.list("rules").enumerated()), id: \.offset) { _, r in
                    Text("• \(r)").font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            if let c = checked {
                VStack(alignment: .leading, spacing: 6) {
                    Text(w["preview"]).font(Txt.label).foregroundStyle(Palette.muted)
                    Text(c.title).font(Txt.strong).foregroundStyle(Palette.ink)
                    Text(c.body).font(Txt.body).foregroundStyle(Palette.ink)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(Color.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityIdentifier("fixed-preview")
                PillButton(title: busy ? w["sending"] : c.to == 1 ? w["sendOne"] : Words.fill(w["sendMany"], ["n": "\(c.to)"]), wide: true) {
                    Task { await send() }
                }
                .disabled(busy)
                .accessibilityIdentifier("fixed-send")
                PillButton(title: w["change"], kind: .white, wide: true) { checked = nil }
            } else {
                PillButton(title: busy ? w["checking"] : w["check"], wide: true) { Task { await check() } }
                    .disabled(busy)
                    .accessibilityIdentifier("fixed-check")
            }
        }
    }

    /// A box whose change means the check has to be done again.
    private func changing(_ value: Binding<String>) -> Binding<String> {
        Binding(get: { value.wrappedValue }, set: { value.wrappedValue = $0; checked = nil })
    }

    private var priceValue: Double { Double(price.filter { !"$, ".contains($0) }) ?? 0 }
    private var quantityValue: Int { Int(quantity.filter { !", ".contains($0) }) ?? 0 }

    // MARK: what the buttons do

    private func start() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let v = try await app.api.fixedOffer(listing.id)
            view = v
            picked = v.bidders.map(\.key)
            watchers = v.watchers > 0
            quantity = "\(max(v.left, 1))"
            price = v.suggested.map { "\(Int($0.rounded()))" } ?? ""
        } catch {
            self.error = member.words(error)
        }
    }

    private func check() async {
        if let p = FixedOffers.priceProblem(price) {
            error = p
            return
        }
        busy = true
        error = nil
        defer { busy = false }
        do {
            checked = try await app.api.checkFixedOffer(listing.id, price: priceValue, days: days, quantity: listing.buyOnly ? quantityValue : 1,
                                                        bidders: picked, watchers: watchers)
        } catch {
            self.error = member.words(error)
        }
    }

    private func send() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await app.api.sendFixedOffer(listing.id, price: priceValue, days: days, quantity: listing.buyOnly ? quantityValue : 1,
                                             bidders: picked, watchers: watchers)
            checked = nil
            view = nil
            await changed()
        } catch {
            self.error = member.words(error)
        }
    }

    private func withdraw() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await app.api.withdrawFixedOffer(listing.id)
            withdrawing = false
            await changed()
        } catch {
            self.error = member.words(error)
        }
    }
}

/// One of a closed listing's bidders, to tick: the made-up name its bid history shows them by, blurred (never who they
/// are), and their highest bid.
private struct BidderTick: View {
    let name: String
    let line: String
    let on: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(alignment: .top, spacing: 12) {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(on ? Palette.blue : .clear)
                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(on ? Palette.blue : Palette.line, lineWidth: 2))
                    .overlay { if on { Glyph(ico: .check, size: 14).foregroundStyle(.white) } }
                    .frame(width: 22, height: 22)
                Text(name).font(Txt.body).foregroundStyle(Palette.ink).blur(radius: 4)
                Text(line).font(Txt.muted).foregroundStyle(Palette.muted)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Bidder (name hidden), \(line)")
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}
