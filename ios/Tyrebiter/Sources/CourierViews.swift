import QuickLook
import SwiftUI
import TyrebiterKit
import UIKit

// Shipping estimates and Book a courier (migration 162; register section 116), the website's in the app: what a courier would
// cost to each state, under a seller's own shipping costs; a courier booked for a sale by its seller, or by a buyer who can't
// get there, or for anything else; and where each one is. Paid for first, as anything bought on its own is (ServicePay). The
// words are the website's (shared.json "words.courier"), and where a booking is now is said by the API.

// MARK: the parcel

/// What something's sent in: a bag or a box, its sides, its weight, and how many the same. The same boxes in List an item, on a
/// shipping template and when a courier's booked.
struct ParcelFields: View {
    @Environment(AppModel.self) private var app
    @Binding var parcel: ParcelDraft

    var body: some View {
        if let c = app.words.courier {
            let w = c.parcel
            VStack(alignment: .leading, spacing: 14) {
                RadioRow(label: w["bag"], on: parcel.kind == "bag", under: w["bagHint"]) { parcel.kind = "bag" }
                RadioRow(label: w["box"], on: parcel.kind == "box", under: w["boxHint"]) { parcel.kind = "box" }
                CardGrid(min: 130, gap: 10, rows: 12, most: 4) {
                    FieldBox(label: w["length"], text: $parcel.length, kind: .number)
                    FieldBox(label: w["width"], text: $parcel.width, kind: .number)
                    FieldBox(label: w["height"], text: $parcel.height, kind: .number)
                    FieldBox(label: w["weight"], text: $parcel.weight, kind: .decimal)
                }
                Text(w["hint"]).font(Txt.small).foregroundStyle(Palette.muted)
                PickBox(label: w["count"], options: (1...max(c.limits.count, 1)).map { FilterOption(value: String($0), label: String($0)) },
                        selected: parcel.count, none: "1", hint: w["countHint"]) { parcel.count = $0.isEmpty ? "1" : $0 }
            }
        }
    }
}

/// A suburb, its state and postcode, to type.
private struct PlaceFields: View {
    @Environment(AppModel.self) private var app
    @Binding var party: CourierParty

    var body: some View {
        let w = app.words.courier?.form ?? WordSet()
        VStack(alignment: .leading, spacing: 12) {
            FieldBox(label: w["suburb"], text: $party.suburb, kind: .suburb)
            Beside(.top, under: 14) {
                PickBox(label: w["state"], options: (app.words.sell?.states ?? []).map { FilterOption(value: $0, label: $0) }, selected: party.state, none: w["state"]) { party.state = $0 }
                FieldBox(label: w["postcode"], text: $party.postcode, kind: .postcode)
                    .onChange(of: party.postcode) { _, now in if now.count > 4 { party.postcode = String(now.prefix(4)) } }
            }
        }
    }
}

// MARK: an estimate

extension AppModel {
    /// What something's sent in as it's kept with a listing or a template: once it's all there, else none (`.null`). Nil, so it's
    /// left as it is, while couriers are off.
    func keptParcel(_ p: ParcelDraft, carried: Bool = true) -> JSON? {
        guard config?.couriers == true, let c = words.courier else { return nil }
        return carried && c.problem(p.typed) == nil ? p.typed.json : .null
    }
}

/// What a courier would cost, worked out under a seller's own shipping costs.
struct CourierAsk {
    /// Where it goes from: a listing's own place, or on a template where the seller is, to change.
    let from: CourierParty
    /// On a shipping template, which isn't anywhere.
    let template: Bool
    let parcel: Binding<ParcelDraft>
    /// The shipping options they chose, with each one's delivery time.
    let use: ([EstimateOption]) -> Void
}

/// "What would a courier cost?" (the website's CourierEstimate): what it's sent in, then what it costs to each state at our
/// prices, and the ways to put them on the listing or template, which stay the seller's to change.
struct CourierEstimateBox: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    @Environment(MemberSession.self) private var member
    let ask: CourierAsk
    /// Prices that have been asked for already, opened out (a picture's).
    var shown: CourierEstimate?
    @State private var open = false
    /// Where they'd send from, once they've changed it (a template's).
    @State private var typed: CourierParty?
    @State private var got: Got?
    @State private var busy = false
    @State private var problem: String?
    @State private var used = false

    /// What prices are for.
    private struct Asked: Equatable {
        let parcel: ParcelDraft
        let suburb: String
        let state: String
        let postcode: String
    }

    /// The last ones, kept with what they were for: another parcel or another place, and they're not shown.
    private struct Got {
        let estimate: CourierEstimate
        let to: Asked
    }

    private var from: CourierParty { ask.template ? typed ?? ask.from : ask.from }
    private var asked: Asked { Asked(parcel: ask.parcel.wrappedValue, suburb: from.suburb, state: from.state, postcode: from.postcode) }
    private var estimate: CourierEstimate? { got?.to == asked ? got?.estimate : shown }

    var body: some View {
        if let c = app.words.courier {
            let w = c.estimate
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(w["title"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    Text(w["lead"]).font(Txt.small).foregroundStyle(Palette.muted)
                }
                if !open && shown == nil {
                    PillButton(title: w["open"], kind: .soft, height: 46) { open = true }.accessibilityIdentifier("courier-open")
                } else {
                    if ask.template {
                        Text(w["place"]).font(Txt.label).foregroundStyle(Palette.ink)
                        PlaceFields(party: Binding(get: { from }, set: { typed = $0 }))
                    }
                    Text(c.parcel["title"]).font(Txt.label).foregroundStyle(Palette.ink)
                    ParcelFields(parcel: ask.parcel)
                    if let problem { NoticeBox(text: problem) }
                    PillButton(title: w[busy ? "busy" : estimate == nil ? "go" : "again"], kind: .dark, wide: true) { Task { await show(c) } }
                        .disabled(busy)
                        .accessibilityIdentifier("courier-ask")
                    if let estimate { prices(estimate, c) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .filled(Palette.panel, radius: 22)
        }
    }

    private func show(_ c: CourierWords) async {
        let at = from, now = asked, parcel = now.parcel.typed
        problem = !ask.template && [at.suburb, at.state, at.postcode].contains("") ? c.estimate["noPlace"] : c.problem(parcel)
        guard problem == nil, !busy else { return }
        busy = true
        defer { busy = false }
        do {
            got = Got(estimate: try await app.api.courierEstimate(from: at, parcel: parcel), to: now)
            used = false
        } catch {
            problem = member.words(error)
        }
    }

    /// What it costs to each state, to its main city and a regional one, then the ways to use them.
    @ViewBuilder
    private func prices(_ e: CourierEstimate, _ c: CourierWords) -> some View {
        let w = c.estimate
        Text(c.asked(e)).font(Txt.small).foregroundStyle(Palette.muted)
        VStack(spacing: 0) {
            let columns = w.list("columns")
            if !big { line(columns, font: Txt.small, colour: Palette.muted) }
            ForEach(e.states, id: \.state) { s in
                let cells = [c.state(s.state), c.cell(s, regional: false), c.cell(s, regional: true)]
                Divider()
                if !big {
                    line(cells, font: Txt.muted, colour: Palette.ink)
                } else {
                    // for somebody whose words are big, each price on a line of its own with what it's for
                    VStack(alignment: .leading, spacing: 2) {
                        Text(cells[0]).font(Txt.label)
                        // (the ACT is one city: there's nowhere regional to say)
                        ForEach((1..<cells.count).filter { !cells[$0].isEmpty }, id: \.self) { n in Text("\(n < columns.count ? columns[n] : ""): \(cells[n])").font(Txt.muted) }
                    }
                    .foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 8)
                    .accessibilityElement(children: .combine)
                }
            }
        }
        ForEach(e.choices) { way in
            let one = way.options.count == 1
            VStack(alignment: .leading, spacing: 8) {
                Text(one ? "\(way.title): \(Words.moneyAuto(way.options[0].cost))" : way.title).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(way.note).font(Txt.small).foregroundStyle(Palette.muted)
                PillButton(title: w[one ? "useOne" : "use"], kind: .soft, height: 44) {
                    ask.use(way.options)
                    used = true
                }
                .accessibilityLabel("\(w[one ? "useOne" : "use"]): \(way.title)")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .filled(Palette.card, radius: 18)
        }
        if used { NoticeBox(text: w[ask.template ? "usedTemplate" : "used"], ok: true) }
        Text(w["foot"]).font(Txt.small).foregroundStyle(Palette.muted)
    }

    /// A line of the table: a state, its main city's price and its regional one, each as wide as the next.
    private func line(_ cells: [String], font: Font, colour: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            ForEach(Array(cells.enumerated()), id: \.offset) { _, words in
                Text(words).font(font).foregroundStyle(colour).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }
}

// MARK: a booking's parts

extension CourierBooking {
    /// Its colour, by how it's going: a quiet one is grey on the page, and white in a box that has a colour of its own.
    fileprivate func fill(boxed: Bool) -> Color { tone == "good" ? Palette.mint : tone == "bad" ? Palette.sun : boxed ? Palette.card : Palette.panel }
    fileprivate var bright: Bool { tone == "good" || tone == "bad" }
}

/// Its label to print, fetched as the member and opened in Quick Look, which prints it and passes it on.
struct CourierLabelButton: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let booking: CourierBooking
    var wide = false
    @State private var busy = false
    @State private var problem: String?
    @State private var paper: URL?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            PillButton(title: app.words.courier?.page["label"] ?? "", kind: .dark, wide: wide, height: 46) { Task { await open() } }
                .disabled(busy)
                .accessibilityIdentifier("courier-label")
            if let problem { NoticeBox(text: problem) }
        }
        .quickLookPreview($paper)
    }

    private func open() async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("Courier label \(booking.ref).pdf")
            try await app.api.courierLabel(booking.id).write(to: file, options: .atomic)
            paper = file
        } catch {
            problem = member.words(error)
        }
    }
}

/// A sale's courier, for either side of it (the website's SaleCourier): where the one that's booked is, with its tracking number
/// and, for whoever's handing it over, its label; or booking one, and for a seller who's still to say what shipping costs, what a
/// courier would cost. What can be done is the API's answer (`courier_can`).
struct SaleCourier: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let invoice: String
    let courier: CourierBooking?
    let can: String?
    var seller = false

    var body: some View {
        if let c = app.words.courier {
            if let b = courier {
                VStack(alignment: .leading, spacing: 6) {
                    Text(b.title).font(Txt.strong).foregroundStyle(Palette.ink)
                    Text(c.saleLine(b, seller: seller)).font(Txt.body).foregroundStyle(Palette.ink)
                    if let number = b.number {
                        Text(Words.fill(c.sale["track"], ["number": number])).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled)
                    }
                    if b.label { CourierLabelButton(booking: b).padding(.top, 4) }
                    Button(c.sale["see"]) { nav.push(.courier(id: b.id)) }.font(Txt.strong).foregroundStyle(b.bright ? Palette.brightLink : Palette.blue).buttonStyle(LinkStyle())
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .filled(b.fill(boxed: true), radius: 16)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("sale-courier")
            }
            if can == "book", seller {
                PillButton(title: c.sale[courier == nil ? "book" : "again"], icon: .truck, wide: true) { nav.push(.newCourier(sale: invoice)) }
                    .accessibilityIdentifier("sale-courier-book")
                Text(c.sale["lead"]).font(Txt.small).foregroundStyle(Palette.muted)
            } else if can == "book" || can == "price" {
                Button(c.sale[can == "price" ? "cost" : "buyer"]) { nav.push(.newCourier(sale: invoice)) }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).multilineTextAlignment(.leading)
            }
        }
    }
}

// MARK: their bookings

/// The couriers a member has booked, newest first, each with where it is, and "Send something else" for anything that isn't a
/// sale. Back from Stripe's page in the phone's browser (`session`), the one that's just been paid for is opened.
struct CouriersView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let session: String?
    @State private var mine: Couriers?
    @State private var failed = false
    @State private var checking = false
    /// The payment's been asked about once: not again when they come back from the booking.
    @State private var asked = false
    @State private var problem: String?

    var body: some View {
        ScrollView {
            if let c = app.words.courier {
                let w = c.page
                VStack(alignment: .leading, spacing: 20) {
                    ScreenHead(title: "\(w["title"]).", sub: w["lede"])
                    if checking { Text(w["confirming"]).font(Txt.body).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.panel, radius: 18) }
                    if let problem { NoticeBox(text: problem) }
                    if let mine {
                        if mine.on {
                            PillButton(title: w["other"], icon: .box) { nav.push(.newCourier()) }.accessibilityIdentifier("couriers-new")
                        } else {
                            Text(c.form["off"]).font(Txt.body).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.panel, radius: 18)
                        }
                        if mine.couriers.isEmpty {
                            if !checking { Text(w["none"]).font(Txt.muted).foregroundStyle(Palette.muted) }
                        } else {
                            VStack(spacing: 0) { ForEach(mine.couriers) { row($0) } }
                        }
                    } else if failed {
                        CantReach { Task { await load() } }
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(app.words.courier?.page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task {
            if let session, !asked {
                asked = true
                checking = true
                do {
                    if let b = try await untilItsIn({ try await app.api.confirmCourier(session: session) }) { nav.push(.courier(id: b.id)) }
                } catch {
                    problem = member.words(error)
                }
                checking = false
            }
            await load()
        }
    }

    private func load() async {
        do {
            mine = try await app.api.couriers()
            failed = false
        } catch {
            if mine == nil && !Task.isCancelled { failed = true }
            _ = member.words(error)
        }
    }

    private func row(_ b: CourierBooking) -> some View {
        NavigationLink(value: Route.courier(id: b.id)) {
            VStack(alignment: .leading, spacing: 14) {
                Divider()
                VStack(alignment: .leading, spacing: 6) {
                    Ends(.firstTextBaseline, under: 0) {
                        Text(b.contents).font(Txt.strong).foregroundStyle(Palette.ink)
                    } second: {
                        if let price = b.price { Text(Words.moneyAuto(price)).font(Txt.strong).foregroundStyle(Palette.ink) }
                    }
                    Text("\(b.route), \(b.carrier)").font(Txt.small).foregroundStyle(Palette.muted)
                    Text(b.line).font(Txt.small).foregroundStyle(Palette.muted)
                    TagView(label: b.title, colour: b.fill(boxed: false))
                }
                .multilineTextAlignment(.leading)
            }
            .padding(.bottom, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("courier-\(b.id)")
    }
}

/// One courier booking: where it is, its tracking number, what to do now it's booked (its label), where it's been, its facts,
/// cancelling it until the courier has it, and telling our team something's wrong. The other side of a sale sees where it is,
/// never what it cost. While it's being booked or cancelled it looks again by itself, as long as it's on screen.
struct CourierView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let id: Int64
    @State private var doc: CourierBooking?
    @State private var missing = false
    @State private var failed = false
    /// Goes up to look again: a change they made, or trying again.
    @State private var looks = 0
    @State private var asking = false
    @State private var helping = false
    @State private var reason = ""
    @State private var note = ""
    @State private var busy = false
    @State private var problem: String?
    /// Its tax invoice, open in Quick Look.
    @State private var paper: URL?

    var body: some View {
        ScrollView {
            if let c = app.words.courier {
                Group {
                    if missing {
                        EmptyBox(title: c.page["notFound"], sub: "")
                    } else if let doc {
                        page(doc, c)
                    } else if failed {
                        CantReach { looks += 1 }
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle(app.words.courier?.page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .quickLookPreview($paper)
        .refreshing { await load() }
        .task(id: looks) { await watch() }
    }

    private func load() async {
        do {
            doc = try await app.api.courier(id)
            failed = false
        } catch let f as APIFailure where f.status == 404 {
            missing = true
        } catch {
            if doc == nil && !Task.isCancelled { failed = true }
            _ = member.words(error)
        }
    }

    /// Read, then again by itself while it changes by itself: every few seconds for a minute, then less often.
    private func watch() async {
        await load()
        var waited = 0.0
        while !Task.isCancelled, let pause = doc?.lookAgain {
            let next = waited < 60 ? pause : max(pause, 15)
            try? await Task.sleep(for: .seconds(next))
            waited += next
            if !Task.isCancelled { await load() }
        }
    }

    private func page(_ b: CourierBooking, _ c: CourierWords) -> some View {
        let w = c.page, todo = c.todo(b)
        return VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text(b.contents).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text("\(b.route), \(b.name). \(b.ref)").font(Txt.muted).foregroundStyle(Palette.muted)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(b.title).font(Txt.h).foregroundStyle(Palette.ink)
                Text(b.line).font(Txt.body).foregroundStyle(Palette.ink)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .filled(b.fill(boxed: false), radius: Metrics.soft)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("courier-now")

            if ["booked", "collected", "delivered"].contains(b.status) {
                Ends {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(w["tracking"]).font(Txt.small).foregroundStyle(Palette.muted)
                        Text(b.number ?? w["noTracking"]).font(b.number == nil ? Txt.body : Txt.title).foregroundStyle(Palette.ink).textSelection(.enabled)
                    }
                } second: {
                    if let number = b.number { CopyButton(value: number, label: w["tracking"]) }
                }
            }

            if !todo.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    if todo.count > 1 { Text(w["todo"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader) }
                    ForEach(Array(todo.enumerated()), id: \.offset) { i, step in
                        Text(todo.count > 1 ? "\(i + 1). \(step)" : step).font(Txt.body).foregroundStyle(Palette.ink)
                    }
                    if b.label {
                        CourierLabelButton(booking: b, wide: true)
                        if todo.count > 1 { Text(w["labelNone"]).font(Txt.small).foregroundStyle(Palette.muted) }
                    }
                }
            }
            if let what = b.asked { said(c.asked(what)) }
            if let what = b.answer { said(c.answer(what)) }

            if !b.events.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Text(w["events"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader).padding(.bottom, 8)
                    ForEach(Array(b.events.enumerated()), id: \.offset) { _, e in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(e.what).font(Txt.body).foregroundStyle(Palette.ink)
                            Text(e.when(now: app.now())).font(Txt.small).foregroundStyle(Palette.muted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 8)
                        .overlay(alignment: .top) { Divider() }
                        .accessibilityElement(children: .combine)
                    }
                }
            }

            VStack(spacing: 10) { ForEach(c.facts(b)) { DetailLine(label: $0.label, value: $0.value) } }
            links(b, w)
            if b.canCancel { cancel(w) }
            if b.canAsk { help(c) }
            if let problem { NoticeBox(text: problem) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func said(_ words: String) -> some View {
        Text(words).font(Txt.body).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.panel, radius: 18)
    }

    /// The sale it's for, its tax invoice, and that it's been given back.
    private func links(_ b: CourierBooking, _ w: WordSet) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let invoice = b.invoice, let title = b.listing {
                Button("\(title) ›") { nav.push(b.role == "buyer" ? Route.purchase(id: invoice) : b.lot.map { Route.myListing(id: $0) } ?? Route.myListings(tab: nil)) }.frame(minHeight: 40)
            }
            // one on a business's account is on its monthly invoice
            if let sale = b.sale, sale.how != "account" {
                Button("\(w["invoice"]) \(sale.ref)") { Task { await invoice(sale) } }.disabled(busy).frame(minHeight: 40)
            }
            if b.sale?.refunded == true { Text(app.words.services?["refunded"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted) }
        }
        .font(Txt.strong)
        .foregroundStyle(Palette.blue)
        .buttonStyle(LinkStyle())
    }

    /// Cancelling it, asked on the page.
    @ViewBuilder
    private func cancel(_ w: WordSet) -> some View {
        if asking {
            VStack(alignment: .leading, spacing: 10) {
                AskedHere(w["cancelAsk"])
                PillButton(title: w[busy ? "cancelling" : "cancelYes"], kind: .danger, wide: true) { Task { await act { try await app.api.cancelCourier(id) } } }
                    .disabled(busy)
                    .accessibilityIdentifier("courier-cancel-yes")
                PillButton(title: w["keep"], kind: .white, wide: true) { asking = false }.disabled(busy)
            }
            .padding(16)
            .filled(Palette.panel, radius: 18)
        } else {
            Button(w["cancel"]) { asking = true }.font(Txt.strong).foregroundStyle(Palette.badInk).buttonStyle(LinkStyle()).accessibilityIdentifier("courier-cancel")
        }
    }

    /// Something's wrong with it: which, and what happened, for our team.
    @ViewBuilder
    private func help(_ c: CourierWords) -> some View {
        let w = c.page
        if helping {
            VStack(alignment: .leading, spacing: 12) {
                Text(w["help"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(w["helpLead"]).font(Txt.small).foregroundStyle(Palette.muted)
                ForEach(c.help) { r in RadioRow(label: r.label, on: reason == r.key) { reason = r.key } }
                LongText(label: w["helpNote"], text: $note)
                    .onChange(of: note) { _, now in if now.count > 400 { note = String(now.prefix(400)) } }
                PillButton(title: w[busy ? "helpBusy" : "helpGo"], kind: .dark, wide: true) { Task { await act { try await app.api.askAboutCourier(id, reason: reason, note: note) } } }
                    .disabled(busy || reason.isEmpty)
                PillButton(title: w["helpClose"], kind: .white, wide: true) { helping = false }.disabled(busy)
            }
            .padding(16)
            .filled(Palette.panel, radius: 18)
        } else {
            Button(w["help"]) { helping = true }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).accessibilityIdentifier("courier-help")
        }
    }

    private func act(_ change: () async throws -> CourierBooking) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            doc = try await change()
            (asking, helping, reason, note) = (false, false, "", "")
            looks += 1
        } catch {
            problem = member.words(error)
        }
    }

    private func invoice(_ sale: ServiceSale) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("Tyrebiter tax invoice \(sale.ref).pdf")
            try await app.api.serviceInvoice(sale.id).write(to: file, options: .atomic)
            paper = file
        } catch {
            problem = member.words(error)
        }
    }
}

// MARK: booking one

/// Book a courier (the website's /account/couriers/new), as the reference site books one from a sale: a seller sending it to
/// the buyer's address, a buyer sending a courier to pick it up, or anything else with no sale at all. Where from and to, what
/// it's in, then each courier's price to choose from, the day, and paying: nothing's booked until it's paid for. Before a
/// buyer's payment is confirmed the prices are still there, for a seller who said they'd send the cost.
struct NewCourierView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    /// The sale it's for (its invoice), or none: something else.
    let sale: String?
    /// Prices that have been asked for already (a picture's).
    var shown: CourierPrices?
    @State private var form: CourierForm?
    /// It couldn't be opened: the API's words, or none when it couldn't be reached.
    @State private var refused: String?
    @State private var failed = false
    @State private var from = CourierParty()
    @State private var to = CourierParty()
    @State private var parcel = ParcelDraft()
    @State private var contents = ""
    @State private var note = ""
    @State private var day = ""
    @State private var agree = false
    @State private var asking = false
    @State private var problem: String?
    @State private var got: Got?
    @State private var picked = ""
    @State private var sending = false
    @State private var sentCost: String?
    @State private var costProblem: String?

    private enum Side { case from, to }

    /// What prices are for.
    private struct Priced: Equatable {
        let parcel: ParcelDraft
        let places: [String]
    }

    /// The last ones, kept with what they were for: change any of it, and they're not shown.
    private struct Got {
        let prices: CourierPrices
        let to: Priced
    }

    private var prices: CourierPrices? { got.flatMap { $0.to == priced ? $0.prices : nil } }
    private var option: CourierOption? { prices?.options.first { $0.key == picked } }
    private var priced: Priced {
        Priced(parcel: parcel, places: [Side.from, .to].flatMap { s in let p = whole(s); return [p.suburb, p.state, p.postcode, String(p.business)] })
    }
    private var order: CourierOrder {
        CourierOrder(quote: prices?.quote, option: picked, day: day, from: whole(.from), to: whole(.to), contents: contents, note: note, agree: agree)
    }

    var body: some View {
        ScrollView {
            if let c = app.words.courier {
                VStack(alignment: .leading, spacing: 20) {
                    if let form {
                        page(form, c)
                    } else if let refused {
                        EmptyBox(title: refused, sub: "")
                    } else if failed {
                        CantReach { Task { await load() } }
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle(app.words.courier?.form["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        // back from topping up, an account that wasn't authenticated may be now
        .task { if form?.authenticated != true { await load() } }
    }

    // MARK: the form

    @ViewBuilder
    private func page(_ f: CourierForm, _ c: CourierWords) -> some View {
        let w = c.form
        ScreenHead(title: "\(w["title"]).", sub: Words.fill(w[f.role], ["title": f.title]))
        if !f.on {
            says(w["off"])
        } else if f.why == "booked" {
            VStack(alignment: .leading, spacing: 8) {
                Text(w["booked"]).font(Txt.body).foregroundStyle(Palette.ink)
                if let id = f.booking { Button(w["open"]) { nav.replace(with: .courier(id: id)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()) }
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.panel, radius: 18)
        } else {
            if f.why == "unpaid" { says(w["unpaid"]) }
            if f.why == "sent" { says(w["sent"]) }
            if !f.authenticated {
                VStack(alignment: .leading, spacing: 8) {
                    Text(Words.fill(w["authenticate"], ["min": Words.moneyAuto(member.minTopup)])).font(Txt.body).foregroundStyle(Palette.ink)
                    Button("\(w["topUp"]) ›") { nav.push(.balance) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.panel, radius: 18)
            }
            end(.from, f, w)
            end(.to, f, w)
            Panel {
                Text(c.page["parcel"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                ParcelFields(parcel: $parcel)
                FieldBox(label: w["contents"], text: $contents, hint: w["contentsHint"])
                    .onChange(of: contents) { _, now in if now.count > c.limits.contents { contents = String(now.prefix(c.limits.contents)) } }
                if let problem { NoticeBox(text: problem) }
                if got != nil && prices == nil && !asking { Text(w["changed"]).font(Txt.small).foregroundStyle(Palette.muted) }
                PillButton(title: w[asking ? "seeing" : "see"], kind: .dark, wide: true) { Task { await ask(c) } }
                    .disabled(asking)
                    .accessibilityIdentifier("courier-see")
            }
            if let prices { choices(prices, f, c) }
        }
    }

    private func says(_ words: String) -> some View {
        Text(words).font(Txt.body).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.panel, radius: 18)
    }

    /// One end of it. A sale's other side comes from the sale: only what it doesn't say is asked for.
    private func end(_ side: Side, _ f: CourierForm, _ w: WordSet) -> some View {
        let party = side == .from ? $from : $to, given = given(side)
        return Panel {
            Text(w[side == .from ? "from" : "to"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if fixed(side) {
                VStack(alignment: .leading, spacing: 2) {
                    if !given.name.isEmpty { Text(given.name).font(Txt.strong) }
                    if !given.company.isEmpty && given.company != given.name { Text(given.company) }
                    if !given.line1.isEmpty { Text([given.line1, given.line2].filter { !$0.isEmpty }.joined(separator: ", ")) }
                    Text(given.place)
                }
                .font(Txt.body).foregroundStyle(Palette.ink)
                .accessibilityElement(children: .combine)
                Text(w[side == .to ? "theirs" : "sellers"]).font(Txt.small).foregroundStyle(Palette.muted)
                if given.name.isEmpty { FieldBox(label: w["name"], text: party.name, kind: .name) }
                if given.line1.isEmpty { FieldBox(label: w["line1"], text: party.line1, kind: .street) }
                if given.phone.isEmpty { FieldBox(label: w["phone"], text: party.phone, hint: w["phoneHint"], kind: .phone) }
            } else {
                FieldBox(label: w["name"], text: party.name, kind: .name)
                FieldBox(label: w["company"], text: party.company)
                FieldBox(label: w["line1"], text: party.line1, kind: .street)
                FieldBox(label: w["line2"], text: party.line2)
                PlaceFields(party: party)
                FieldBox(label: w["phone"], text: party.phone, hint: w["phoneHint"], kind: .phone)
            }
            CheckRow(label: w["business"], on: party.wrappedValue.business) { party.wrappedValue.business.toggle() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(side == .from ? "courier-from" : "courier-to")
    }

    /// Each courier's price, then the day, the driver's note, what they won't carry, and paying.
    private func choices(_ p: CourierPrices, _ f: CourierForm, _ c: CourierWords) -> some View {
        let w = c.form
        return Panel {
            Text(w["prices"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if f.role == "seller" {
                if f.free { small(w["paidFree"]) } else if let paid = f.paid, paid > 0 { small(Words.fill(w["paid"], ["amount": Words.moneyAuto(paid)])) }
            }
            ForEach(p.options) { o in
                VStack(alignment: .leading, spacing: 4) {
                    RadioRow(label: o.name, on: picked == o.key, detail: Words.moneyAuto(o.price),
                             under: c.under(role: f.role, o)) { choose(o) }
                        .accessibilityIdentifier("option-\(o.key)")
                    if f.role == "seller", !f.later, !f.free, let over = c.over(o.price, paid: f.paid) { small(over).padding(.leading, 14) }
                }
            }
            if let o = option {
                if f.why == "unpaid" {
                    if f.later { sendCost(o.price, w) }
                } else {
                    booking(o, f, c)
                }
            }
        }
    }

    private func small(_ words: String) -> some View { Text(words).font(Txt.small).foregroundStyle(Palette.muted) }

    @ViewBuilder
    private func booking(_ o: CourierOption, _ f: CourierForm, _ c: CourierWords) -> some View {
        let w = c.form
        PickBox(label: w["day"], options: o.pickup.map { FilterOption(value: $0.day, label: $0.label) },
                selected: day, none: w["day"], hint: c.dayLine(role: f.role, when: o.when)) { day = $0 }
        FieldBox(label: w["note"], text: $note, hint: w["noteHint"])
            .onChange(of: note) { _, now in if now.count > c.limits.note { note = String(now.prefix(c.limits.note)) } }
        VStack(alignment: .leading, spacing: 8) {
            Text(w["never"]).font(Txt.strong).foregroundStyle(Palette.ink)
            ForEach(c.never, id: \.self) { Text("• \($0)").font(Txt.muted).foregroundStyle(Palette.ink) }
            small(w["neverFoot"])
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.panel, radius: 18)
        CheckRow(label: c.agreeLine(role: f.role), on: agree) { agree.toggle() }.accessibilityIdentifier("courier-agree")
        small("\(w["terms"]) \(w["cover"])")
        if f.authenticated {
            Text(w["pay"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ServicePay(due: o.price, wrong: { c.problem(order) }) { try await app.api.buyCourier(order, how: $0) } done: { bought in
                nav.replace(with: bought.courier.map { Route.courier(id: $0.id) } ?? Route.couriers())
            }
            // another courier's price is another payment: how it's paid starts again
            .id(o.key)
        }
    }

    /// Shipping arranged after the sale: the cost they've just seen goes to their buyer (seller_send_shipping(), migration 90).
    @ViewBuilder
    private func sendCost(_ price: Double, _ w: WordSet) -> some View {
        if let sentCost {
            NoticeBox(text: sentCost, ok: true)
        } else {
            PillButton(title: Words.fill(w["sendCost"], ["amount": Words.moneyAuto(price)]), wide: true) {
                Task {
                    guard let sale, !sending else { return }
                    sending = true
                    costProblem = nil
                    defer { sending = false }
                    do {
                        try await app.api.sendShipping(sale, amount: price, note: "")
                        sentCost = Words.fill(w["sentCost"], ["amount": Words.moneyAuto(price)])
                    } catch {
                        costProblem = member.words(error)
                    }
                }
            }
            .disabled(sending)
        }
        if let costProblem { NoticeBox(text: costProblem) }
    }

    // MARK: what's in it

    /// A sale's other side, which comes from the sale.
    private func fixed(_ side: Side) -> Bool { form?.role == (side == .to ? "seller" : "buyer") }
    private func given(_ side: Side) -> CourierParty { (side == .from ? form?.from : form?.to) ?? CourierParty() }

    /// The whole of one end: what the sale says, then what's typed where it doesn't.
    private func whole(_ side: Side) -> CourierParty {
        let typed = side == .from ? from : to
        guard fixed(side) else { return typed }
        var g = given(side)
        if g.name.isEmpty { g.name = typed.name }
        if g.line1.isEmpty { g.line1 = typed.line1 }
        if g.phone.isEmpty { g.phone = typed.phone }
        g.business = typed.business
        return g
    }

    private func load() async {
        do {
            let f = try await app.api.courierForm(sale: sale)
            // what they've typed stays when it's only asked again
            if form == nil {
                from = f.from ?? CourierParty()
                to = f.to ?? CourierParty()
                parcel = ParcelDraft(f.parcel)
                contents = f.contents
            }
            form = f
            failed = false
            if let shown, got == nil { show(shown, for: priced) }
        } catch let e as APIFailure where (400..<500).contains(e.status) && e.status != 401 {
            refused = e.message
        } catch {
            if form == nil && !Task.isCancelled { failed = true }
            _ = member.words(error)
        }
    }

    private func ask(_ c: CourierWords) async {
        let now = priced, sent = parcel.typed
        problem = c.problem(sent)
        guard problem == nil, !asking else { return }
        asking = true
        defer { asking = false }
        do {
            show(try await app.api.courierPrices(sale: sale, from: whole(.from), to: whole(.to), parcel: sent), for: now)
            aloud(c.form["prices"])
        } catch {
            got = nil
            problem = member.words(error)
        }
    }

    private func show(_ p: CourierPrices, for what: Priced) {
        got = Got(prices: p, to: what)
        sentCost = nil
        if let first = p.options.first { choose(first) }
    }

    /// The same day when this one picks up then too, else its first.
    private func choose(_ o: CourierOption) {
        picked = o.key
        if !o.pickup.contains(where: { $0.day == day }) { day = o.pickup.first?.day ?? "" }
    }
}
