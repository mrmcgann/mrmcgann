import SwiftUI
import TyrebiterKit

// Before you buy (migration 160; register section 114), as the website shows it: the two rows under a listing's background
// check, booking an inspection with a company that does them, and finding a mechanic near a place. The companies are the
// API's; the words are the website's (shared.json "words.beforeYouBuy").

/// Under a listing's check: having it looked over, while a company covers it, and its vehicle history report, while they're
/// sold: that's bought on the website, in the phone's browser, and read there or here.
struct BeforeYouBuyRows: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let listing: Listing

    var body: some View {
        if let w = app.words.beforeYouBuy {
            VStack(alignment: .leading, spacing: 0) {
                if listing.inspect {
                    ahead(w.rows["inspection"], w.rows["inspectionLine"], w.rows["inspectionGo"], "book-inspection") { nav.go(.inspections(lot: listing.lot.id)) }
                }
                if let price = listing.report {
                    ahead(w.rows["report"], w.rows["reportLine"], w.reportGo(price), "buy-report") { openURL(app.web("/history-report?lot=\(listing.lot.id)")) }
                }
            }
        }
    }

    private func ahead(_ title: String, _ line: String, _ go: String, _ name: String, open: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Divider().padding(.bottom, 10)
            Text(title).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(line).font(Txt.muted).foregroundStyle(Palette.muted)
            Button(go, action: open).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 40).accessibilityIdentifier(name)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 8)
    }
}

/// Booking a pre-purchase inspection (the website's /inspections): ask the seller first, then the companies that cover it (a
/// listing's state and what it is, else the state chosen), each with what it looks at and its price. It's booked and paid for
/// on their own site, in the phone's browser.
struct InspectionsView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let lotId: Int64?
    @State private var partners: [Partner]?
    @State private var failed = false
    @State private var lot: CardLot?
    /// The listing's been read, or can't be.
    @State private var ready = false
    @State private var state = ""

    private var w: BeforeYouBuyWords? { app.words.beforeYouBuy }
    private func name(_ state: String) -> String { app.words.background?.place(state) ?? "" }

    var body: some View {
        ScrollView {
            if let w, ready || lotId == nil {
                VStack(alignment: .leading, spacing: 28) {
                    VStack(alignment: .leading, spacing: 12) {
                        ScreenHead(title: "\(w.inspections["title"]).", sub: w.inspections["lede"])
                        if let lot {
                            link(w.forListing(lot.title, place: lot.place ?? ""), "inspect-for") { nav.go(.listing(id: lot.id)) }
                        }
                    }
                    steps(w)
                    // still being bid on: a winning bid is a purchase, so it's looked at first
                    if let lot, lot.status == "live", !lot.isAsking, !lot.isBuyOnly {
                        Text(w.inspections["auction"]).font(Txt.body).foregroundStyle(Palette.ink)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(16).filled(Palette.sun, radius: 18)
                            .accessibilityIdentifier("inspect-auction")
                    }
                    companies(w)
                    more(w)
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            } else {
                LoadingView()
            }
        }
        .background(Palette.bg)
        .navigationTitle(w?.inspections["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load(again: true) }
        .task { await load() }
    }

    private func load(again: Bool = false) async {
        failed = false
        if let lotId, lot == nil || again, let l = try? await app.api.lot(lotId) { lot = l.lot }
        ready = true
        guard partners == nil || again else { return }
        do { partners = try await app.api.partners() } catch { if !Task.isCancelled, partners == nil { failed = true } }
    }

    private func steps(_ w: BeforeYouBuyWords) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(Array(w.steps.enumerated()), id: \.offset) { i, s in
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(i + 1). \(s.title)").font(Txt.title).foregroundStyle(Palette.ink)
                    Text(s.text).font(Txt.muted).foregroundStyle(Palette.muted)
                    if i == 0, let lot { link(w.inspections["ask"], "inspect-ask") { nav.go(.listing(id: lot.id)) } }
                }
            }
        }
    }

    @ViewBuilder
    private func companies(_ w: BeforeYouBuyWords) -> some View {
        let p = w.inspections
        if let partners {
            if BeforeYouBuyWords.partners(partners, kind: "inspection").isEmpty {
                EmptyBox(title: p["off"], sub: p["noneAny"])
            } else {
                let at = lot?.state ?? state, shown = BeforeYouBuyWords.partners(partners, kind: "inspection", state: at, category: lot?.category)
                VStack(alignment: .leading, spacing: 16) {
                    Text("\(p["who"]).").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    if lot == nil {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(p["where"]).font(Txt.label).foregroundStyle(Palette.ink)
                            SelectBox(label: p["where"], options: [FilterOption(value: "", label: p["whereAll"])] + app.words.states.map { s in
                                FilterOption(value: s, label: name(s).hasPrefix("the ") ? String(name(s).dropFirst(4)) : name(s))
                            }, selected: state) { state = $0 }
                        }
                    }
                    if shown.isEmpty {
                        EmptyBox(title: w.nobody(name(at).isEmpty ? p["whereAll"] : name(at)), sub: p["noneAny"]).accessibilityIdentifier("inspect-none")
                    } else {
                        ForEach(shown) { c in
                            BookingCard(partner: c, words: w, places: w.places(c) { name($0) }, facts: w.facts(c), book: w.card["book"]) {
                                openURL(app.web(BeforeYouBuyWords.link(c, from: "inspections", lot: lot?.id)))
                            }
                        }
                        Text(w.note).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
            }
        } else if failed {
            CantReach { Task { await load() } }
        } else {
            LoadingView()
        }
    }

    /// What it isn't (its records: a history report), and a mechanic near the listing.
    @ViewBuilder
    private func more(_ w: BeforeYouBuyWords) -> some View {
        let on = app.config?.vehicle, p = w.inspections
        if on?.report != nil || on?.mechanics == true {
            VStack(alignment: .leading, spacing: 4) {
                Divider().padding(.bottom, 12)
                if on?.report != nil {
                    Text(p["report"]).font(Txt.muted).foregroundStyle(Palette.muted)
                    link(p["reportGo"], "inspect-report") { openURL(app.web("/history-report" + (lot.map { "?lot=\($0.id)" } ?? ""))) }
                }
                if on?.mechanics == true { link(p["mechanic"], "inspect-mechanic") { nav.go(.mechanics(near: lot?.near)) } }
            }
        }
    }

    private func link(_ title: String, _ name: String, open: @escaping () -> Void) -> some View {
        Button(action: open) { Text(title).multilineTextAlignment(.leading) }
            .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 40).accessibilityIdentifier(name)
    }
}

private extension CardLot {
    /// Where a listing is, as a place to look near: "Toowoomba, QLD 4350".
    var near: String? {
        guard let suburb, let state, let postcode, !suburb.isEmpty, !state.isEmpty, !postcode.isEmpty else { return nil }
        return "\(suburb), \(state) \(postcode)"
    }
}

/// A company's card: its name and where it works, what it says it does, what it's compared by, and booking on its own site,
/// with what it pays us said under it.
private struct BookingCard: View {
    let partner: Partner
    let words: BeforeYouBuyWords
    let places: String?
    var facts: [BeforeYouBuyWords.Fact] = []
    let book: String
    let open: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Ends(.top, gap: 10, under: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(partner.name).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    if let places { Text(places).font(Txt.small).foregroundStyle(Palette.muted) }
                }
            } second: {
                if partner.sample || partner.sponsored { TagView(label: words.card[partner.sample ? "example" : "sponsored"], colour: Palette.panel) }
            }
            if let blurb = partner.blurb, !blurb.isEmpty { Text(blurb).font(Txt.body).foregroundStyle(Palette.ink) }
            if !facts.isEmpty {
                VStack(alignment: .leading, spacing: 6) { ForEach(facts) { DetailLine(label: $0.label, value: $0.value) } }
            }
            PillButton(title: book, wide: true, height: 46, action: open).accessibilityIdentifier("book-\(partner.slug)")
            Text(["\(words.card["leaving"]).", partner.commissionNote ?? ""].filter { !$0.isEmpty }.joined(separator: " ")).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }
}

/// A detail and what it says, one beside the other: a company's price, a line of a report.
struct DetailLine: View {
    let label: String
    let value: String

    var body: some View {
        Beside(.top, gap: 12, under: 0) {
            Text(label).font(Txt.muted).foregroundStyle(Palette.muted).wide(124)
            Text(value).font(Txt.jakarta("SemiBold", 15, .subheadline)).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading)
        }
        // as many lines as each needs: one that only just fits is cut short otherwise ("Compliance pla…")
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

/// Find a mechanic (the website's /mechanics): the businesses on Tyrebiter with a workshop near a suburb or postcode, nearest
/// first, each with how to reach it and its repairer licence; and a company that books one online, on its own site.
struct MechanicsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var near: String
    @State private var within: String
    @State private var partners: [Partner]?
    @State private var found: Workshops?
    @State private var failed = false
    @State private var asks = 0

    init(near: String?, within: String?) {
        _near = State(initialValue: near ?? "")
        _within = State(initialValue: within ?? "")
    }

    private struct Ask: Equatable {
        var near: String
        var within: String
        var n: Int
    }

    private var w: BeforeYouBuyWords? { app.words.beforeYouBuy }

    var body: some View {
        ScrollView {
            if let w {
                let m = w.mechanics
                VStack(alignment: .leading, spacing: 28) {
                    ScreenHead(title: "\(m["title"]).", sub: m["lede"])
                    if app.config?.vehicle?.mechanics == false {
                        EmptyBox(title: m["off"], sub: "")
                    } else {
                        if let words = app.words.search?.near {
                            NearField(words: words, near: near.isEmpty ? nil : near, within: within.isEmpty ? nil : within, search: false) { change in
                                if let v = change["near"] { near = v ?? "" }
                                if let v = change["within"] { within = v ?? "" }
                            }
                        }
                        if !near.isEmpty { workshops(w) }
                        online(w)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(w?.mechanics["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .refreshing {
            asks += 1
            partners = (try? await app.api.partners()) ?? partners
        }
        .task { if partners == nil { partners = try? await app.api.partners() } }
        .task(id: Ask(near: near, within: within, n: asks)) {
            found = nil
            failed = false
            guard !near.isEmpty else { return }
            do { found = try await app.api.workshops(near: near, within: within) } catch { if !Task.isCancelled { failed = true } }
        }
    }

    private func workshops(_ w: BeforeYouBuyWords) -> some View {
        let m = w.mechanics
        return VStack(alignment: .leading, spacing: 12) {
            Text("\(m["onTyrebiter"]).").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if failed {
                CantReach { asks += 1 }
            } else if let found {
                if let all = found.workshops {
                    Text(w.found(all.count, km: found.within ?? 50, near: near)).font(Txt.muted).foregroundStyle(Palette.muted).accessibilityIdentifier("mechanics-found")
                    ForEach(all) { WorkshopRow(shop: $0, words: w) }
                    if !all.isEmpty { Text(m["note"]).font(Txt.small).foregroundStyle(Palette.muted) }
                } else {
                    Text(m["unknown"]).font(Txt.muted).foregroundStyle(Palette.muted).accessibilityIdentifier("mechanics-unknown")
                }
            } else {
                LoadingView()
            }
        }
    }

    /// The companies that book one online: those that work where they're looking, once a place is given.
    @ViewBuilder
    private func online(_ w: BeforeYouBuyWords) -> some View {
        let all = BeforeYouBuyWords.partners(partners, kind: "mechanic", state: BeforeYouBuyWords.state(near))
        if !all.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                Text("\(w.mechanics["online"]).").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                ForEach(all) { c in
                    BookingCard(partner: c, words: w, places: w.from(c), book: w.card["find"]) { openURL(app.web(BeforeYouBuyWords.link(c, from: "mechanics"))) }
                }
                Text(w.mechanicNote).font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
    }
}

/// A business with a workshop: its logo, name, address and repairer licence, how far it is, and how to reach it.
private struct WorkshopRow: View {
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let shop: Workshop
    let words: BeforeYouBuyWords

    var body: some View {
        let m = words.mechanics
        VStack(alignment: .leading, spacing: 16) {
            Divider()
            HStack(alignment: .top, spacing: 14) {
                logo
                VStack(alignment: .leading, spacing: 4) {
                    Text(shop.name).font(Txt.title).foregroundStyle(Palette.ink)
                    Text(words.away(shop.distance)).font(Txt.label).foregroundStyle(Palette.ink)
                    let address = StoreLines.address(street: shop.street, suburb: shop.suburb, state: shop.state, postcode: shop.postcode)
                    if !address.isEmpty { Text(address).font(Txt.muted).foregroundStyle(Palette.muted) }
                    if let licence = shop.licence, !licence.isEmpty { Text(words.licence(licence)).font(Txt.small).foregroundStyle(Palette.muted) }
                    if let phone = shop.phone, !phone.isEmpty, let call = URL(string: "tel:" + phone.filter { $0.isNumber || $0 == "+" }) { link(phone) { openURL(call) } }
                    if let page = shop.link, let url = URL(string: page) { link(m["workshop"]) { openURL(url) } }
                    link(m["store"]) { nav.go(.store(slug: shop.slug, cat: nil, q: nil)) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mechanic-\(shop.slug)")
    }

    private var logo: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        return Group {
            if shop.logoURL != nil {
                Picture(url: shop.logoURL, colour: .white).clipShape(shape).overlay(shape.stroke(Palette.line, lineWidth: 1))
            } else {
                Text(String(shop.name.prefix(1))).font(Txt.h).foregroundStyle(storeInk(shop.colour))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .filled(storeFill(shop.colour), radius: 14)
                    .nightEdge(radius: 14)
            }
        }
        .frame(width: 52, height: 52)
        .accessibilityHidden(true)
    }

    private func link(_ title: String, open: @escaping () -> Void) -> some View {
        Button(title, action: open).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 36)
    }
}
