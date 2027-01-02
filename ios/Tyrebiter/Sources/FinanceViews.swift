import SwiftUI
import TyrebiterKit

/// The website's num(): the digits and points in what's typed, as a number (nothing usable is 0).
func typedNumber(_ s: String) -> Double {
    Double(String(s.filter { $0.isASCII && ($0.isNumber || $0 == ".") })) ?? 0
}

/// The website's shown(): what's typed as the number it is, grouped the Australian way ("25,000").
func shownNumber(_ s: String) -> String {
    var out = Words.localeNumber(typedNumber(s), digits: 3)
    guard out.contains(".") else { return out }
    while out.hasSuffix("0") { out.removeLast() }
    if out.hasSuffix(".") { out.removeLast() }
    return out
}

/// What's typed, digits only, at most `most` of them (a year, a postcode).
func digitsOnly(_ s: String, most: Int = 4) -> String { String(s.filter { $0.isASCII && $0.isNumber }.prefix(most)) }

/// The lenders or insurers we compare (GET /api/partners), and the listing a page is for. The calculator and the form
/// work without them; the list says so when it can't be read.
@MainActor
@Observable
final class PartnersModel {
    /// Nothing yet while they load.
    var partners: [Partner]?
    var failed = false
    var lot: CardLot?
    /// The page's figures start once: the price, the rate, what's being insured (not again when it's come back to).
    var started = false

    func load(_ api: TyrebiterAPI, kind: String, lot id: Int64?) async {
        failed = false
        async let all = api.partners()
        if let id, let l = try? await api.lot(id) { lot = l.lot }
        do {
            let list = try await all
            partners = list.filter { $0.kind == kind }
        } catch {
            if partners == nil { failed = true }
        }
    }
}

/// A money box: its label, then "$" and the amount, grouped as it's typed (the finance page's price and deposit).
private struct GroupedMoneyField: View {
    let label: String
    let accessibility: String
    @Binding var text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            HStack(spacing: 6) {
                Text("$").font(Txt.strong).foregroundStyle(Palette.muted)
                TextField("", text: Binding(get: { shownNumber(text) }, set: { text = $0 }))
                    .keyboardType(.numberPad)
                    .font(Txt.body).foregroundStyle(Palette.ink)
                    .accessibilityLabel(accessibility)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 52)
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .fieldEdge()
        }
    }
}

/// A partner's card: its name, what it says about itself, and whether it pays to be shown first.
private struct PartnerHead: View {
    let partner: Partner
    let sponsored: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(partner.name).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                let about = FinanceLines.about(partner)
                if !about.isEmpty { Text(about).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            Spacer(minLength: 0)
            if partner.sponsored { TagView(label: sponsored, colour: Palette.panel) }
        }
    }
}

/// The listing a page is for: its title a link back to it, and what the page does with it.
private struct ListingNotice: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let label: String
    let lot: CardLot
    let line: String

    var body: some View {
        var s = AttributedString(label + " ")
        s.font = Txt.strong
        var title = AttributedString(lot.title)
        title.link = app.web("/lot/\(lot.id)")
        s += title
        s += AttributedString(" " + line)
        return Text(s).font(Txt.muted).foregroundStyle(Palette.ink).tint(Palette.brightLink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 18).padding(.vertical, 14)
            .filled(Palette.sun, radius: 16)
            .environment(\.openURL, nav.opensInApp)
    }
}

/// A page's "Important information": its lines, small.
private struct ImportantBlock<Lines: View>: View {
    let title: String
    @ViewBuilder let lines: () -> Lines

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider()
            Text(title).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            lines()
        }
        .padding(.top, 8)
    }
}

/// The website's hint: a small line in muted grey.
private func hint(_ s: String) -> some View {
    Text(s).font(Txt.small).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading)
}

/// Finance (the website's /finance): a repayment calculator, then the lenders we compare side by side, each with its
/// comparison rate beside its rate and the law's warning, a link to check your rate (their site, through /go) and "Ask
/// them to call me". From a listing it starts at the listing's asking price, Buy Now price or current bid; else at the
/// link's price or $25,000. The lenders are the API's; the words are the websites' (shared.json "finance").
struct FinanceView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let lotId: Int64?
    let startPrice: String?
    @State private var model = PartnersModel()
    @State private var price = "25000"
    @State private var deposit = "0"
    @State private var years = 5
    @State private var balloonPct = 0
    @State private var freq = "weekly"
    @State private var rate = "9"
    @State private var asking: Partner?

    private var w: FinanceWords? { app.words.finance }
    private var amount: Double { max(0, typedNumber(price) - typedNumber(deposit)) }
    private var balloon: Double { Words.jsRound(amount * Double(balloonPct) / 100) }
    private var months: Double { Double(years * 12) }
    /// The lowest advertised rate among the lenders, which the calculator starts at.
    private var lowest: Partner? { (model.partners ?? []).filter { $0.rateFrom != nil }.min { ($0.rateFrom ?? 0) < ($1.rateFrom ?? 0) } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                head
                if let lot = model.lot {
                    ListingNotice(label: w?.page["listingLabel"] ?? "", lot: lot,
                                  line: FinanceLines.listing(lot.id, buyNow: (lot.buyNowPrice ?? 0) != 0, asking: lot.isAsking, way: lot.priceType))
                }
                calculator
                result
                lenders
                ImportantBlock(title: w?.page["importantTitle"] ?? "") {
                    if let first = w?.important.first { hint(first) }
                    if let w, w.important.count > 1 {
                        Text("\(Text(w.important[1] + " ")) \(Text(w.warning).font(Txt.jakarta("Bold", 13, .footnote)))")
                            .font(Txt.small).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading)
                    }
                    hint((w?.referrer["finance"] ?? "") + " " + (w?.page["notEvery"] ?? ""))
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .refreshing { await model.load(app.api, kind: "finance", lot: lotId) }
        .task {
            if model.partners == nil { await model.load(app.api, kind: "finance", lot: lotId) }
            guard !model.started, !Task.isCancelled else { return }
            model.started = true
            // the price to start from: the listing's, else the link's (between $1,000 and $2,000,000), else $25,000
            let lot = model.lot.map { FinanceLines.PriceOf(method: $0.method, askingPrice: $0.askingPrice, startPrice: $0.startPrice, buyNowPrice: $0.buyNowPrice, currentBid: $0.currentBid) }
            price = Words.plain(FinanceLines.startPrice(lot, price: startPrice))
            // the rate to start from: the lowest advertised one
            if let low = lowest?.rateFrom { rate = Words.plain(low) }
        }
        .sheet(item: $asking) { p in
            LeadSheet(partner: p, kind: "finance", lotId: model.lot?.id, details: details,
                      about: model.lot.map { FinanceLines.listingFor(id: $0.id, title: $0.title) }) { asking = nil }
        }
    }

    /// What's sent with "Ask them to call me": the loan, as the calculator has it.
    private var details: [String: JSON] {
        ["amount": .number(amount), "deposit": .number(typedNumber(deposit)), "term_months": .number(months), "balloon": .number(balloon), "frequency": .string(freq)]
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(w?.page["eyebrow"] ?? "").font(Txt.eyebrow).foregroundStyle(Palette.blue)
            Text(w?.page["heading"] ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w?.page["lede"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
        }
    }

    private var calculator: some View {
        Panel {
            VStack(alignment: .leading, spacing: 16) {
                GroupedMoneyField(label: w?.page["price"] ?? "", accessibility: w?.page["priceLabel"] ?? "", text: $price)
                GroupedMoneyField(label: w?.page["deposit"] ?? "", accessibility: w?.page["depositLabel"] ?? "", text: $deposit)
                VStack(alignment: .leading, spacing: 6) {
                    Text(w?.page["term"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    ChipWrap(choices: (w?.terms ?? []).map { (value: $0, label: FinanceLines.years($0)) }, selected: years) { years = $0 }
                }
                FieldBox(label: w?.page["rate"] ?? "", text: $rate, hint: FinanceLines.rateHint(lowest != nil), kind: .decimal)
                VStack(alignment: .leading, spacing: 6) {
                    Text(w?.page["balloon"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    SelectBox(label: w?.page["balloon"] ?? "", options: (w?.balloons ?? []).map { b in
                        FilterOption(value: String(b), label: b == 0 ? (w?.page["balloonNone"] ?? "") : "\(b)% (\(Words.money(Words.jsRound(amount * Double(b) / 100))))")
                    }, selected: String(balloonPct)) { balloonPct = Int($0) ?? 0 }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(w?.page["repayments"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    ChipRow(choices: (w?.freqs ?? []).map { (value: $0, label: $0.prefix(1).uppercased() + $0.dropFirst()) }, selected: freq) { freq = $0 }
                }
            }
        }
    }

    /// The estimate, on the dark box: the repayment big, then what's borrowed, the interest, any balloon and the total.
    private var result: some View {
        let r = FinanceLines.loan(amount, rate: typedNumber(rate), months: months, freq: freq, balloon: balloon)
        return VStack(alignment: .leading, spacing: 8) {
            Text(w?.page["result"] ?? "").font(Txt.label).foregroundStyle(.white.opacity(0.7))
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(Words.money(Words.jsRound(r.perPeriod))).font(Txt.jakarta("ExtraBold", 48, .largeTitle)).tracking(-2)
                Text("/" + (w?.freqLabel[freq] ?? "")).font(Txt.title).opacity(0.75)
            }
            .foregroundStyle(.white)
            .accessibilityElement(children: .combine)
            VStack(spacing: 0) {
                resultRow(w?.page["borrowed"] ?? "", Words.money(amount))
                resultRow(FinanceLines.interest(years), Words.money(Words.jsRound(r.totalInterest)))
                if balloon > 0 { resultRow(w?.page["balloonEnd"] ?? "", Words.money(balloon)) }
                resultRow(w?.page["total"] ?? "", Words.money(Words.jsRound(r.totalPaid)), last: true)
            }
            Text(w?.page["estimate"] ?? "").font(Txt.small).foregroundStyle(.white.opacity(0.7))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
        .filled(Palette.night, radius: Metrics.soft)
    }

    private func resultRow(_ label: String, _ value: String, last: Bool = false) -> some View {
        HStack {
            Text(label).font(Txt.muted).foregroundStyle(.white.opacity(0.7))
            Spacer(minLength: 12)
            Text(value).font(Txt.strong).foregroundStyle(.white)
        }
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) { if !last { Rectangle().fill(.white.opacity(0.14)).frame(height: 1) } }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var lenders: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(w?.page["compare"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let list = model.partners {
                if list.isEmpty {
                    EmptyBox(title: w?.page["empty"] ?? "", sub: w?.page["emptySub"] ?? "")
                } else {
                    ForEach(list) { p in lender(p) }
                }
            } else if model.failed {
                CantReach { Task { await model.load(app.api, kind: "finance", lot: lotId) } }
            } else {
                LoadingView()
            }
        }
    }

    private func lender(_ p: Partner) -> some View {
        let na = w?.page["na"] ?? ""
        let est = p.rateFrom.map { FinanceLines.loan(amount, rate: $0, months: months, freq: freq, balloon: balloon, establishment: p.establishmentFee ?? 0, monthly: p.monthlyFee ?? 0) }
        let cells: [(String, String)] = [
            (w?.page["rateFrom"] ?? "", p.rateFrom.map { Words.plain($0) + "% p.a." } ?? na),
            (w?.page["comparison"] ?? "", p.comparisonRate.map { Words.plain($0) + "% p.a.*" } ?? na),
            (FinanceLines.perPeriod(freq), est.map { Words.money(Words.jsRound($0.perPeriod)) } ?? na),
            (w?.page["fees"] ?? "", FinanceLines.fees(p)),
        ]
        return VStack(alignment: .leading, spacing: 14) {
            PartnerHead(partner: p, sponsored: w?.page["sponsored"] ?? "")
            // two by two, each row's pair the same height
            Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                ForEach(Array(stride(from: 0, to: cells.count, by: 2)), id: \.self) { row in
                    GridRow {
                        ForEach(row..<min(row + 2, cells.count), id: \.self) { i in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(cells[i].0).font(Txt.jakarta("Bold", 12, .caption)).foregroundStyle(Palette.muted)
                                Text(cells[i].1).font(Txt.price).foregroundStyle(Palette.ink)
                            }
                            .frame(maxWidth: .infinity, minHeight: 58, maxHeight: .infinity, alignment: .leading)
                            .padding(.horizontal, 14).padding(.vertical, 10)
                            .filled(Palette.panel, radius: 16)
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            if !FinanceLines.fits(p, amount: amount, months: months) { hint(FinanceLines.outside(FinanceLines.range(p))) }
            actions(p, quote: w?.page["check"] ?? "") { FinanceLines.financeLink(p.slug, amount: amount, months: months, lot: model.lot.map { (id: $0.id, make: $0.make, model: $0.model, year: $0.year) }) }
            let small = (p.comparisonRate != nil ? FinanceLines.basis(p.comparisonBasis) : "") + (p.commissionNote ?? "")
            if !small.isEmpty { hint(small) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    /// Check your rate (their own site, through /go) and "Ask them to call me": one above the other on a phone.
    private func actions(_ p: Partner, quote: String, link: @escaping () -> String) -> some View {
        VStack(spacing: 8) {
            if p.referralURL != nil {
                PillButton(title: quote, wide: true, height: 46) { openURL(app.web(link())) }
            }
            if p.acceptsLeads {
                PillButton(title: w?.page["call"] ?? "", kind: p.referralURL != nil ? .soft : .blue, wide: true, height: 46) { asking = p }
            }
        }
    }
}

/// Insurance (the website's /insurance): what's being insured (a listing's make, model and year, or what's typed), then
/// the insurers we compare, feature by feature as each publishes them, with their PDS and TMD, a quote (their own site,
/// through /go) and "Ask them to call me"; the types of cover; and the general advice warning.
struct InsuranceView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let lotId: Int64?
    let startMake: String?
    let startModel: String?
    let startYear: String?
    @State private var model = PartnersModel()
    @State private var make = ""
    @State private var carModel = ""
    @State private var year = ""
    @State private var postcode = ""
    @State private var cover = ""
    @State private var asking: Partner?

    private var w: FinanceWords? { app.words.finance }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(w?.insurance["eyebrow"] ?? "").font(Txt.eyebrow).foregroundStyle(Palette.grapeInk)
                    Text(w?.insurance["heading"] ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    Text(w?.insurance["lede"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                }
                if let lot = model.lot {
                    ListingNotice(label: w?.insurance["listingLabel"] ?? "", lot: lot, line: FinanceLines.insuranceListing(lot.id))
                }
                form
                insurers
                VStack(alignment: .leading, spacing: 14) {
                    Text(w?.insurance["typesTitle"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    VStack(spacing: 0) {
                        ForEach(Array((w?.types ?? []).enumerated()), id: \.offset) { i, t in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(t.first ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
                                Text(t.last ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 14)
                            .overlay(alignment: .bottom) { if i < (w?.types.count ?? 0) - 1 { Divider() } }
                        }
                    }
                }
                ImportantBlock(title: w?.insurance["importantTitle"] ?? "") {
                    hint(w?.referrer["insurance"] ?? "")
                    hint(w?.insurance["important"] ?? "")
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.insurance["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .refreshing { await model.load(app.api, kind: "insurance", lot: lotId) }
        .task {
            if cover.isEmpty { cover = w?.covers.first ?? "" }
            if model.partners == nil { await model.load(app.api, kind: "insurance", lot: lotId) }
            guard !model.started, !Task.isCancelled else { return }
            model.started = true
            // a listing's make, model and year, else what the link says
            let l = model.lot
            make = l?.make.flatMap { $0.isEmpty ? nil : $0 } ?? startMake ?? ""
            carModel = l?.model.flatMap { $0.isEmpty ? nil : $0 } ?? startModel ?? ""
            year = l?.year.flatMap { $0 == 0 ? nil : String($0) } ?? startYear ?? ""
        }
        .sheet(item: $asking) { p in
            LeadSheet(partner: p, kind: "insurance", lotId: model.lot?.id, details: details,
                      about: FinanceLines.insuranceFor(lot: model.lot.map { (id: $0.id, title: $0.title) }, year: year, make: make, model: carModel),
                      needPostcode: true) { asking = nil }
        }
    }

    /// What's sent with "Ask them to call me": the cover, and what's being insured when a year's given.
    private var details: [String: JSON] {
        var d: [String: JSON] = ["cover": .string(cover)]
        if !year.isEmpty { d["vehicle"] = .string("\(year) \(make) \(carModel)".trimmingCharacters(in: .whitespaces)) }
        return d
    }

    private var form: some View {
        Panel {
            VStack(alignment: .leading, spacing: 16) {
                FieldBox(label: w?.insurance["make"] ?? "", text: $make, placeholder: w?.insurance["makeHint"] ?? "")
                FieldBox(label: w?.insurance["model"] ?? "", text: $carModel, placeholder: w?.insurance["modelHint"] ?? "")
                FieldBox(label: w?.insurance["year"] ?? "", text: Binding(get: { year }, set: { year = digitsOnly($0) }), kind: .number)
                FieldBox(label: w?.insurance["postcode"] ?? "", text: Binding(get: { postcode }, set: { postcode = digitsOnly($0) }), kind: .postcode)
                VStack(alignment: .leading, spacing: 6) {
                    Text(w?.insurance["cover"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    SelectBox(label: w?.insurance["cover"] ?? "", options: (w?.covers ?? []).map { FilterOption(value: $0, label: $0) }, selected: cover) { cover = $0 }
                }
            }
        }
    }

    @ViewBuilder
    private var insurers: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(w?.insurance["compare"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let list = model.partners {
                if list.isEmpty {
                    EmptyBox(title: w?.insurance["empty"] ?? "", sub: w?.insurance["emptySub"] ?? "")
                } else {
                    ForEach(list) { p in insurer(p) }
                }
            } else if model.failed {
                CantReach { Task { await model.load(app.api, kind: "insurance", lot: lotId) } }
            } else {
                LoadingView()
            }
        }
    }

    private func insurer(_ p: Partner) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            PartnerHead(partner: p, sponsored: w?.insurance["sponsored"] ?? "")
            VStack(spacing: 0) {
                let features = w?.features ?? []
                ForEach(features.indices, id: \.self) { i in
                    HStack(alignment: .top, spacing: 12) {
                        Text(features[i].label).font(Txt.muted).foregroundStyle(Palette.muted)
                        Spacer(minLength: 8)
                        Text(FinanceLines.feature(p.features[features[i].key], key: features[i].key, words: w))
                            .font(Txt.jakarta("Bold", 15, .subheadline)).foregroundStyle(Palette.ink).multilineTextAlignment(.trailing)
                    }
                    .padding(.vertical, 9)
                    .overlay(alignment: .bottom) { if i < features.count - 1 { Divider() } }
                    .accessibilityElement(children: .combine)
                }
            }
            VStack(spacing: 8) {
                if p.referralURL != nil {
                    PillButton(title: w?.insurance["quote"] ?? "", wide: true, height: 46) {
                        openURL(app.web(FinanceLines.insuranceLink(p.slug, make: make, model: carModel, year: year, postcode: postcode, lot: model.lot?.id)))
                    }
                }
                if p.acceptsLeads {
                    PillButton(title: w?.insurance["call"] ?? "", kind: p.referralURL != nil ? .soft : .blue, wide: true, height: 46) { asking = p }
                }
            }
            documents(p)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    /// The insurer's PDS and TMD (their own documents, in Safari), then what we may receive from them.
    private func documents(_ p: Partner) -> some View {
        var s = AttributedString()
        let pds = p.pdsURL.flatMap(URL.init(string:)), tmd = p.tmdURL.flatMap(URL.init(string:))
        if let pds {
            var a = AttributedString(w?.insurance["pds"] ?? "")
            a.link = pds
            s += a
        }
        if pds != nil && tmd != nil { s += AttributedString(" · ") }
        if let tmd {
            var a = AttributedString(w?.insurance["tmd"] ?? "")
            a.link = tmd
            s += a
        }
        if pds != nil || tmd != nil { s += AttributedString(". ") }
        s += AttributedString(p.commissionNote ?? "")
        return Text(s).font(Txt.small).foregroundStyle(Palette.muted).tint(Palette.blue).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "Ask them to call me" (the website's LeadForm): a signed-in member with a verified mobile agrees, in so many words, to
/// us passing their verified details to one named partner (POST /api/leads: the API sends their own verified name, mobile
/// and email, never what the app says, and keeps the consent's exact words). Signed out: sign in or join first; details
/// or mobile still to do: finish joining first.
struct LeadSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let partner: Partner
    let kind: String
    let lotId: Int64?
    /// What's sent with it (the loan or the cover), as the screen has it.
    let details: [String: JSON]
    /// What it's about: a listing's title, or what was typed.
    let about: String?
    var needPostcode = false
    let close: () -> Void
    @State private var ready = false
    @State private var postcode = ""
    @State private var agree = false
    @State private var busy = false
    @State private var error: String?
    @State private var ref: String?

    private var lead: [String: String] { app.words.finance?.lead ?? [:] }

    var body: some View {
        SheetPage(title: ref != nil ? lead["sentTitle"] ?? "" : FinanceLines.leadTitle(kind, partner.name), close: close) {
            if !ready {
                LoadingView()
            } else if !member.signedIn {
                Text(lead["signIn"] ?? "").font(Txt.body).foregroundStyle(Palette.ink2)
                PillButton(title: lead["signInButton"] ?? "", wide: true) {
                    close()
                    nav.signIn()
                }
                PillButton(title: lead["joinButton"] ?? "", kind: .soft, wide: true) {
                    close()
                    nav.go(.join(step: 1))
                }
                direct
            } else if let missing = member.me?.missing, missing.contains(2) || missing.contains(3) {
                Text(FinanceLines.leadMobile(partner.name)).font(Txt.body).foregroundStyle(Palette.ink2)
                PillButton(title: lead["continueButton"] ?? "", wide: true) {
                    close()
                    nav.go(.join(step: missing.first ?? 2))
                }
                direct
            } else if let ref {
                sent(ref)
            } else {
                form
            }
        }
        .task {
            _ = await member.load()
            if postcode.isEmpty { postcode = digitsOnly(member.profile?.postcode ?? "") }
            ready = true
        }
    }

    /// Their own site, sharing nothing with us.
    @ViewBuilder
    private var direct: some View {
        if partner.referralURL != nil {
            Text(FinanceLines.leadDirect(partner.name)).font(Txt.small).foregroundStyle(Palette.muted)
        }
    }

    private func sent(_ ref: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("\(Text(FinanceLines.leadSent(partner.name, kind) + " " + (lead["reference"] ?? "") + " "))\(Text(ref).font(Txt.strong)). \(Text(lead["emailed"] ?? ""))")
                .font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled)
            PillButton(title: lead["done"] ?? "", wide: true, action: close)
        }
    }

    private var form: some View {
        let profile = member.profile
        let name = [profile?.firstName, profile?.lastName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        return VStack(alignment: .leading, spacing: 14) {
            if let about, !about.isEmpty {
                Text("\(Text((lead["about"] ?? "") + " ").font(Txt.strong))\(Text(about))")
                    .font(Txt.muted).foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .filled(Palette.sun, radius: 16)
            }
            VStack(spacing: 0) {
                row(lead["name"] ?? "", name)
                row(lead["mobileLabel"] ?? "", profile?.mobile ?? "")
                row(lead["email"] ?? "", member.me?.user?.email ?? "", last: true)
            }
            FieldBox(label: FinanceLines.leadPostcode(kind, needed: needPostcode), text: Binding(get: { postcode }, set: { postcode = digitsOnly($0) }), kind: .postcode)
            TickRow(on: $agree, text: AttributedString(FinanceLines.consent(partner, withVehicle: about?.isEmpty == false || lotId != nil, kindNoun: app.words.finance?.kindNoun ?? [:])))
            HStack(spacing: 16) {
                Button(lead["ourPrivacy"] ?? "") { openURL(app.web("/privacy")) }
                if let theirs = partner.privacyURL.flatMap(URL.init(string:)) {
                    Button(FinanceLines.theirPrivacy(partner.name)) { openURL(theirs) }
                }
            }
            .font(Txt.label).foregroundStyle(Palette.blue).buttonStyle(PressStyle())
            if let error { NoticeBox(text: error) }
            PillButton(title: busy ? lead["sending"] ?? "" : FinanceLines.leadSend(kind), wide: true) { Task { await send() } }
                .disabled(busy)
            Text(app.words.finance?.referrer[kind] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
    }

    private func row(_ label: String, _ value: String, last: Bool = false) -> some View {
        HStack(alignment: .top, spacing: 16) {
            Text(label).font(Txt.muted).foregroundStyle(Palette.muted)
            Spacer(minLength: 8)
            Text(value).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) { if !last { Divider() } }
        .accessibilityElement(children: .combine)
    }

    private func send() async {
        let pc = postcode.trimmingCharacters(in: .whitespaces)
        if (needPostcode || !pc.isEmpty) && !FinanceLines.isPostcode(pc) {
            error = lead["badPostcode"]
            return
        }
        guard agree else {
            error = lead["tick"]
            return
        }
        busy = true
        error = nil
        var sent = details
        if let about, !about.isEmpty, lotId == nil { sent["vehicle"] = .string(about) }
        do {
            ref = try await app.api.sendLead(partnerId: partner.id, kind: kind, lotId: lotId, postcode: pc, details: sent)
        } catch {
            self.error = (error as? APIFailure)?.message ?? lead["failed"]
        }
        busy = false
    }
}

/// A listing's "Before you buy." box (the website's finbox): while it's for sale and isn't parts, what it'd cost a
/// week at the lowest advertised rate with its comparison rate and the law's warning (the API's estimate), then the way
/// to compare lenders and insurers for it.
struct FinanceBox: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    let listing: Listing
    /// A finance enquiry to its business, while it can be emailed (migration 163).
    var ask: (() -> Void)?

    var body: some View {
        let w = app.words.finance
        let lot = listing.lot
        // its business's own finance offer (migration 163), in place of our lenders' estimate
        let offer = listing.offers?.finance
        return VStack(alignment: .leading, spacing: 12) {
            Text(w?.box["title"] ?? "").font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let offer {
                FinanceOfferPart(offer: offer, ask: ask)
            } else if let est = listing.finance {
                HStack(spacing: 10) {
                    figure(w?.box["repayments"] ?? "", Words.money(est.weekly) + " " + (w?.box["weekly"] ?? "") + "*")
                    figure(w?.box["comparisonFrom"] ?? "", Words.plain(est.comparisonRate) + "% p.a.*")
                }
                .fixedSize(horizontal: false, vertical: true)
                Text(FinanceLines.boxNote(est, buyNow: (lot.buyNowPrice ?? 0) != 0, asking: lot.isAsking, way: lot.priceType, warning: w?.warning ?? ""))
                    .font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                Text(w?.box["none"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
            }
            PillButton(title: offer?.compare ?? w?.box["compare"] ?? "", kind: offer == nil ? .dark : .white, wide: true, height: 46) { nav.go(.finance(lot: lot.id, price: nil)) }
            PillButton(title: w?.box["insurance"] ?? "", kind: .white, wide: true, height: 46) { nav.go(.insurance(lot: lot.id, make: nil, model: nil, year: nil)) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func figure(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(Txt.jakarta("SemiBold", 13, .caption)).foregroundStyle(Palette.muted)
            // as tall as the one beside it, whose label may take two lines: the two amounts side by side
            Spacer(minLength: 2)
            // on to a second line when it doesn't fit, so both stay the same size
            Text(value).font(Txt.jakarta("ExtraBold", 22, .title3)).tracking(-0.6).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 14)
        .filled(Palette.card, radius: 18)
        .accessibilityElement(children: .combine)
    }
}
