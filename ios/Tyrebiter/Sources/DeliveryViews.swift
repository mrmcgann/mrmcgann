import SwiftUI
import TyrebiterKit

/// How the buyer will get it (migration 90; Trade Me asks as you buy): the listing's ways from the API (pick-up, free
/// shipping, each of the seller's shipping costs with what it comes to for how many, or shipping the seller prices after
/// the sale), and the address to send it to unless it's picked up. Only the seller sees the address. The website's
/// DeliveryPick; the database checks both (lot_delivery_pick(), ship_to_clean()).
struct DeliveryPicker: View {
    @Environment(AppModel.self) private var app
    let choices: [DeliveryChoice]
    var quantity = 1
    @Binding var draft: DeliveryDraft
    /// The member's other purchase from the seller combined shipping would go with (migration 92): it can be chosen only
    /// with one, and goes to its address.
    var combine: CombineWith? = nil

    var body: some View {
        let w = app.words.buy?.delivery ?? WordSet()
        VStack(alignment: .leading, spacing: 8) {
            Text(w["title"]).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ForEach(choices) { c in
                RadioRow(label: c.label, on: draft.key == c.key,
                         detail: c.kind == "pickup" ? nil : Words.shippingCell(c, shipping: Words.shipTotal(c, quantity: quantity), quantity: quantity, words: w)) {
                    draft.key = c.key
                }
                .disabled(c.kind == "combine" && combine == nil)
                .opacity(c.kind == "combine" && combine == nil ? 0.6 : 1)
                if c.kind == "combine" {
                    Text(Words.combineWith(combine, words: w)).font(Txt.small).foregroundStyle(Palette.muted)
                }
                // a shipping option for one state says so (migration 94): the address must be there
                if c.kind == "ship", let only = Words.destOnly(c.to) {
                    Text(only).font(Txt.small).foregroundStyle(Palette.muted)
                }
                // when it's likely to arrive if it's paid now (migration 93)
                if let eta = Words.arriveLine(c.arrive) {
                    Text(eta).font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            if let c = draft.chosen(choices), c.kind != "pickup", c.kind != "combine" {
                VStack(alignment: .leading, spacing: 12) {
                    Text(w["addressTitle"]).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    FieldBox(label: w["name"], text: $draft.address.name, kind: .name)
                    FieldBox(label: w["line1"], text: $draft.address.line1, kind: .street)
                    FieldBox(label: w["line2"], text: line2, kind: .street)
                    FieldBox(label: w["suburb"], text: $draft.address.suburb, kind: .suburb)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(w["state"]).font(Txt.label).foregroundStyle(Palette.ink)
                        ChipRow(choices: Words.shipStates.map { (value: $0, label: $0) }, selected: draft.address.state.uppercased()) { draft.address.state = $0 }
                    }
                    FieldBox(label: w["postcode"], text: $draft.address.postcode, kind: .postcode)
                    Text(w["addressNote"]).font(Txt.small).foregroundStyle(Palette.muted)
                }
                .padding(.top, 6)
            }
        }
    }

    private var line2: Binding<String> {
        Binding(get: { draft.address.line2 ?? "" }, set: { draft.address.line2 = $0 })
    }
}

/// Buy Now's totals with the shipping chosen: the price, the shipping, and the total to pay the seller (the website's
/// DeliveryTotal). With nothing chosen yet, the total is the price, under the box's own words.
struct DeliveryTotals: View {
    @Environment(AppModel.self) private var app
    let price: Double
    let choice: DeliveryChoice?
    var quantity = 1
    /// the words before the total when nothing's chosen ("You pay the seller")
    var pay = ""

    var body: some View {
        let w = app.words.buy?.delivery ?? WordSet()
        let ship = Words.shipTotal(choice, quantity: quantity)
        VStack(alignment: .leading, spacing: 6) {
            if let c = choice, c.kind != "pickup" {
                row(w["price"], Words.moneyAuto(price), strong: false)
                row(w["shipping"], Words.shippingCell(c, shipping: ship, quantity: quantity, words: w) ?? "", strong: false)
            }
            row(choice != nil || pay.isEmpty ? w["total"] : pay, Words.moneyAuto(price + (ship ?? 0)), strong: true)
        }
        .foregroundStyle(Palette.ink)
    }

    private func row(_ label: String, _ value: String, strong: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(strong ? Txt.strong : Txt.body)
            Spacer(minLength: 8)
            Text(value).font(strong ? Txt.price : Txt.strong)
        }
        .accessibilityElement(children: .combine)
    }
}

/// How they're getting it on a purchase: the way chosen, its shipping and where it goes, or (an auction's winner, once)
/// the choice made here; the website's purchase page.
struct PurchaseDelivery: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member
    let detail: PurchaseDetail
    let saved: () async -> Void
    @State private var draft = DeliveryDraft()
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let w = app.words.buy?.delivery ?? WordSet()
        let q = detail.purchase.quantity
        VStack(alignment: .leading, spacing: 10) {
            Text(w["heading"]).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let d = detail.delivery {
                Text(d.label).font(Txt.body).foregroundStyle(Palette.ink)
                if d.kind == "combine", let ref = d.with {
                    Text(Words.combineWith(CombineWith(invoice: "", ref: ref, title: d.withTitle ?? "", shipTo: nil), words: w)).font(Txt.small).foregroundStyle(Palette.muted)
                }
                if let cell = Words.shippingCell(d, shipping: detail.shipping, quantity: q, note: detail.shipNote, words: w) {
                    (Text("\(w["shipping"]): ").foregroundStyle(Palette.muted) + Text(cell).font(Txt.strong).foregroundStyle(Palette.ink)).font(Txt.body)
                }
                if let to = detail.shipTo {
                    (Text("\(w["sendTo"]): ").foregroundStyle(Palette.muted) + Text(Words.shipToLine(to)).foregroundStyle(Palette.ink)).font(Txt.small)
                }
                // the day it's to be sent by, and once it's sent, how (migration 93)
                if detail.sentAt != nil {
                    (Text(w["sentBuyer"]).font(Txt.strong) + Text(Words.trackingLine(courier: detail.sentCourier, number: detail.sentNumber).map { " " + $0 } ?? ""))
                        .font(Txt.body).foregroundStyle(Palette.ink)
                } else if let by = Words.sendByLine(detail.sendBy, seller: false, state: detail.sendState) {
                    // late (migration 95): ask the seller first, then tell us
                    if detail.sendState == "late" {
                        NoticeBox(text: by)
                        Button(w["contactUs"]) { nav.open(link: "/contact") }.font(Txt.strong).foregroundStyle(Palette.blue)
                    } else {
                        Text(by).font(detail.sendState == "today" ? Txt.strong : Txt.body).foregroundStyle(Palette.ink)
                    }
                }
            } else {
                Text(w["chooseLead"]).font(Txt.small).foregroundStyle(Palette.muted)
                DeliveryPicker(choices: detail.choices, quantity: q, draft: $draft, combine: detail.combine)
                DeliveryTotals(price: detail.purchase.price, choice: draft.chosen(detail.choices), quantity: q)
                PillButton(title: busy ? w["saving"] : w["save"]) { Task { await save() } }
                    .disabled(busy)
                if let error { NoticeBox(text: error) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
        .onAppear { draft.start(detail.choices, last: detail.shipToLast) }
    }

    private func save() async {
        let w = app.words.buy?.delivery ?? WordSet()
        if let p = draft.problem(detail.choices, words: w, combine: detail.combine) { error = p; return }
        error = nil
        busy = true
        defer { busy = false }
        do {
            try await app.api.chooseDelivery(detail.purchase.id, body: draft.body(detail.choices))
            await saved()
        } catch {
            self.error = member.words(error)
        }
    }
}
