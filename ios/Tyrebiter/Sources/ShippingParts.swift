import SwiftUI
import TyrebiterKit

/// What changing pick-up or shipping does: to a listing's form, or to a template being made. `row` is one of the seller's own
/// costs, as it is now.
struct ShippingChanges {
    let pickup: (String) -> Void
    let mode: (String) -> Void
    let row: (Int) -> Binding<ShipRow>
    let add: () -> Void
    let remove: (Int) -> Void
    let per: (String) -> Void
}

/// Pick-up and shipping, asked the same way for a listing (List an item) and a shipping template: how it can be picked up,
/// then one of the reference site's ways to ship it (migration 90), and for the seller's own costs what each is for and its
/// price. A template asks more of each way (`each`: where a cost delivers to and how long it takes; free shipping is the
/// first), so its costs are boxes of their own.
struct ShippingParts<Each: View>: View {
    @Environment(AppModel.self) private var app
    let form: ListingForm
    /// a listing of several, or a template: each item's shipping, or the order's
    let several: Bool
    let change: ShippingChanges
    /// what a courier would cost, worked out under the seller's own costs (migration 162), while couriers are on
    var courier: CourierAsk?
    let each: ((Int) -> Each)?

    private var w: SellWords? { app.words.sell }
    private var list: WordSet { w?.list ?? WordSet() }
    private var tw: TemplateWords? { app.words.templates }

    var body: some View {
        let pickup = form.text("pickup")
        VStack(alignment: .leading, spacing: 16) {
            Text(list["pickup"]).font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(w?.pickups ?? [], id: \.value) { p in
                RadioRow(label: p.label, on: (pickup.isEmpty ? "allowed" : pickup) == p.value) { change.pickup(p.value) }
            }
            if pickup == "must" {
                note(list["shipMust"])
            } else {
                Text(list["shipping"]).font(Txt.label).foregroundStyle(Palette.ink)
                // "No shipping" only while it can be picked up (the website's shipModes())
                ForEach((w?.shipModes ?? []).filter { $0.value != "none" || pickup != "none" }, id: \.value) { m in
                    RadioRow(label: m.label, on: form.shipMode == m.value) { change.mode(m.value) }
                }
                switch form.shipMode {
                case "free":
                    note(list["shipFreeHint"])
                    if let each { each(0) }
                case "later": note(list["shipLaterHint"])
                case "costs": costs
                default: EmptyView()
                }
            }
        }
    }

    private func note(_ words: String) -> some View { Text(words).font(Txt.small).foregroundStyle(Palette.muted) }

    @ViewBuilder
    private var costs: some View {
        let rows = form.shipping
        ForEach(rows.indices, id: \.self) { i in
            if let each {
                VStack(alignment: .leading, spacing: 12) {
                    Beside(.bottom, under: 12) { cost(i) }
                    each(i)
                    remove(i)
                }
                .padding(14)
                .filled(Palette.panel, radius: 22)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Beside(.bottom, gap: 8) {
                        cost(i)
                        cross(i)
                    }
                    // where a template's cost delivers to, on a listing that's on it (migration 94)
                    if let only = Words.destOnly(rows[i].to) { note(only) }
                }
            }
        }
        if each != nil { note(tw?["destLead"] ?? "") }
        if rows.count < (w?.shipMax ?? 10) {
            Button(list["addShip"], action: change.add).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
        }
        note(list["shipHint"])
        if let courier { CourierEstimateBox(ask: courier) }
        // a listing of several: each item's shipping, or the order's (the reference site's per item or per order)
        if several {
            Text(list["shipPer"]).font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(w?.shipPers ?? [], id: \.value) { p in
                RadioRow(label: p.label, on: (form.text("ship_per").isEmpty ? "item" : form.text("ship_per")) == p.value) { change.per(p.value) }
            }
        }
    }

    /// A shipping cost: what it's for, and its price.
    @ViewBuilder
    private func cost(_ i: Int) -> some View {
        let row = change.row(i)
        FieldBox(label: tw?["where"] ?? "", text: row.label, placeholder: list["shipWhere"])
        FieldBox(label: "\(tw?["cost"] ?? "") ($)", text: row.cost, kind: .decimal).wide(96)
    }

    private func remove(_ i: Int) -> some View {
        Button(list["remove"]) { change.remove(i) }.font(Txt.strong).foregroundStyle(Palette.badInk).buttonStyle(LinkStyle())
    }

    /// The same at the end of a listing's own line, as a cross: the word left "Courier Australia-wide" too little room.
    private func cross(_ i: Int) -> some View {
        Button { change.remove(i) } label: {
            Glyph(ico: .close, size: 18).foregroundStyle(Palette.badInk).frame(width: 40, height: 52).contentShape(Rectangle())
        }
        .accessibilityLabel("\(list["remove"]): \(form.shipping[i].label)")
    }
}

extension ShippingParts where Each == EmptyView {
    /// A listing's: nothing more's asked of each way.
    init(form: ListingForm, several: Bool, change: ShippingChanges, courier: CourierAsk?) { self.init(form: form, several: several, change: change, courier: courier, each: nil) }
}

/// One of several, chosen from a list, under what it's for: a delivery time, a state. Nothing's chosen until they do.
struct PickBox: View {
    let label: String
    let options: [FilterOption]
    let selected: String
    /// what it says until something's chosen ("Choose…")
    let none: String
    var hint: String?
    let pick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            SelectBox(label: label, options: options.contains { $0.value == selected } ? options : [FilterOption(value: "", label: none)] + options, selected: selected, pick: pick)
            if let hint, !hint.isEmpty { Text(hint).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }
}
