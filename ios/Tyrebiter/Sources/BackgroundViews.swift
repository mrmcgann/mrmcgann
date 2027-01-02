import SwiftUI
import TyrebiterKit

// A vehicle's background check (migrations 157 and 159; register sections 111 and 113), as the website shows it: the four
// lines on a listing, a short one where a buyer's about to bid or buy, its seller's side on My listing (where another can be
// bought: none is ever free), and before it's paid for on a purchase.
// Every word is the website's (shared.json "words.background"); the lines are put together by the kit's BackgroundWords.

/// How a line of a check looks: a tick, an exclamation mark, a cross, or a dash when there's nothing to go on (decoration:
/// the words beside it say it all).
struct RecordMark: View {
    @Environment(\.dynamicTypeSize) private var size
    let look: BackgroundLook

    private var fill: Color {
        switch look {
        case .ok: Palette.mint
        case .note: Palette.sun
        case .bad: Palette.badFill
        case .none: Palette.panel2
        }
    }

    private var symbol: String {
        switch look {
        case .ok: "checkmark"
        case .note: "exclamationmark"
        case .bad: "xmark"
        case .none: "minus"
        }
    }

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 12 * size.drawn, weight: .heavy))
            .foregroundStyle(look == .bad ? .white : Palette.on(fill))
            .frame(width: 26 * size.drawn, height: 26 * size.drawn)
            .background(fill, in: Circle())
            .accessibilityHidden(true)
    }
}

/// A check: whether it's recorded as stolen, written off, registered, and whether money owing is recorded on it, each with
/// what that means for a buyer; or, in a sentence, why there's no check. Under it, when the records were read, the end of
/// the VIN they're for, and where to search the PPSR themselves.
struct BackgroundCheckView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let check: Background
    /// What's said under a line instead of the buyer's help (its seller's side), by its key; "" says nothing.
    var notes: [String: String] = [:]
    /// What's said under it, and where to search the PPSR and read about checks (left off for its seller).
    var links = true
    /// On a purchase, where searching the PPSR is said above it.
    var sale = false

    var body: some View {
        if let w = app.words.background {
            VStack(alignment: .leading, spacing: 14) {
                if let why = w.whyNot(check) { Text(why).font(Txt.body).foregroundStyle(Palette.ink) }
                let rows = w.rows(check)
                if !rows.isEmpty {
                    CardGrid(min: 270, gap: 18) { ForEach(rows) { row($0) } }
                }
                if links {
                    let foot = w.foot(check, sale: sale)
                    if !foot.isEmpty {
                        VStack(alignment: .leading, spacing: 4) { ForEach(foot, id: \.self) { Text($0).font(Txt.small).foregroundStyle(Palette.muted) } }
                            .frame(maxWidth: Spread.page.rawValue, alignment: .leading)
                    }
                    if check.state != "waiting" {
                        VStack(alignment: .leading, spacing: 10) {
                            if let url = URL(string: w["ppsrLink"]) {
                                Button(w["ppsr"]) { openURL(url) }.accessibilityIdentifier("background-ppsr")
                            }
                            NavigationLink(value: Route.help(anchor: w["aboutAnchor"])) { Text(w["about"]) }
                        }
                        .font(Txt.strong)
                        .foregroundStyle(Palette.blue)
                        .buttonStyle(LinkStyle())
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func row(_ r: BackgroundRow) -> some View {
        HStack(alignment: .top, spacing: 12) {
            RecordMark(look: r.look)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.label).font(Txt.small).foregroundStyle(Palette.muted)
                WholeWords(r.text, .strong).foregroundStyle(Palette.ink)
                if let more = notes[r.key] ?? r.help, !more.isEmpty { Text(more).font(Txt.muted).foregroundStyle(Palette.ink) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("background-\(r.key)")
    }
}

/// What a check says in a line, where a buyer's about to bid or buy: tapped, it's down to the check itself.
struct BackgroundLine: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    let check: Background
    let see: () -> Void

    var body: some View {
        if let w = app.words.background {
            Button(action: see) {
                HStack(alignment: big ? .top : .center, spacing: 12) {
                    RecordMark(look: w.look(of: check))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(w["title"]).font(Txt.small).foregroundStyle(Palette.muted)
                        WholeWords(w.brief(of: check), .strong).foregroundStyle(Palette.ink)
                        Text(w.brief("see")).font(Txt.label).foregroundStyle(Palette.blue)
                    }
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(16)
                .filled(Palette.panel, radius: 18)
            }
            .buttonStyle(PressStyle())
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("lot-check")
        }
    }
}

/// Recorded as stolen: in place of every way to bid on it, buy it or reach its seller; or, on a purchase, of how to pay.
struct StolenBox<More: View>: View {
    @Environment(AppModel.self) private var app
    let text: String
    @ViewBuilder let more: More

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            WholeWords(app.words.background?["stolenYes"] ?? "", .title).accessibilityAddTraits(.isHeader)
            Text(text).font(Txt.body)
            more
        }
        .foregroundStyle(Palette.badInk)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.badBg, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("lot-stolen")
    }
}

extension StolenBox where More == EmptyView {
    init(text: String) { self.init(text: text) { EmptyView() } }
}

/// One of a seller's vehicles' check on its page in My listings, as the website's SellerBackgroundBox: in a few words,
/// opened to what buyers see and, line by line, what the seller can do about it (put a record right, say what a wrong plate
/// belongs to, add a money owing check); and buying another check, in place (migration 159). Open from the start when there's
/// something to do.
struct SellerBackgroundBox: View {
    @Environment(AppModel.self) private var app
    let lotId: Int64
    let view: SellerBackground
    /// They'd like a money owing check: the plan picker, where it's an extra.
    let add: () -> Void
    /// One's been bought: My listing read again.
    var changed: () async -> Void = {}
    /// How to pay for another shown from the start (a picture of it).
    var paying = false
    /// Opened or closed by the seller; until then it's open when there's something to do.
    @State private var open: Bool?
    /// What the API answered when they bought another, until My listing is read again.
    @State private var asked: SellerBackground?
    @State private var buying: Bool?
    @State private var bought = false

    var body: some View {
        if let w = app.words.background {
            let s = asked ?? view, lines = w.lines(s), another = w.another(s)
            DisclosureGroup(isExpanded: Binding(get: { open ?? (BackgroundWords.needsLook(view) || bought || paying) }, set: { open = $0 })) {
                VStack(alignment: .leading, spacing: 14) {
                    if s.check.state == "done" { Text(w.seller("lead")).font(Txt.muted).foregroundStyle(Palette.muted) }
                    let whole = lines.filter(\.key.isEmpty)
                    // what buyers see, unless what they read isn't for its seller ("Ask the seller for its VIN")
                    if whole.isEmpty {
                        BackgroundCheckView(check: s.check, notes: Dictionary(lines.map { ($0.key, $0.text) }) { a, _ in a }, links: false)
                    }
                    ForEach(whole, id: \.self) { Text($0.text).font(Txt.body).foregroundStyle(Palette.ink) }
                    if s.canAddOwing {
                        PillButton(title: w.seller("owingAddGo"), kind: .soft, wide: true, height: 48, action: add).accessibilityIdentifier("background-add")
                    }
                    if let go = another.go {
                        PillButton(title: go, kind: .soft, wide: true, height: 48) { buying = !(buying ?? paying) }.accessibilityIdentifier("background-buy")
                    }
                    if buying ?? paying, let price = another.price {
                        Text(w.seller("buyNote")).font(Txt.muted).foregroundStyle(Palette.muted)
                        ServicePay(due: price) { try await app.api.buyCheck(lotId, how: $0) } done: { sold in
                            asked = sold.background ?? asked
                            buying = false
                            bought = true
                            await changed()
                        }
                    }
                    if bought {
                        NoticeBox(text: w.seller("bought"), ok: true)
                    } else if let why = another.why {
                        Text(why).font(Txt.muted).foregroundStyle(Palette.muted)
                    }
                }
                .padding(.top, 14)
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    WholeWords(w["title"], .title).foregroundStyle(Palette.ink)
                    Text(w.brief(of: s.check)).font(Txt.muted).foregroundStyle(Palette.muted)
                }
                .multilineTextAlignment(.leading)
            }
            .tint(Palette.ink)
            .padding(18)
            .filled(Palette.panel, radius: Metrics.soft)
            .onChange(of: view) { asked = nil }
            .accessibilityIdentifier("mine-background")
        }
    }
}

/// On a purchase, before it's paid for: search the PPSR with its VIN, and what its background check says. One recorded as
/// stolen isn't to be paid for: that's said instead, and how to pay isn't shown.
struct PurchaseBackground: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let background: SaleBackground

    var body: some View {
        if let w = app.words.background {
            let check = background.check
            if check.isStolen {
                StolenBox(text: w.sale("stolen")) {
                    // in the box's own ink: blue can't be read on it
                    Button("\(w.sale("contact")) ›") { openURL(app.web("/contact")) }.font(Txt.strong).foregroundStyle(Palette.badInk).buttonStyle(LinkStyle())
                }
            }
            VStack(alignment: .leading, spacing: 14) {
                WholeWords(check.isStolen ? w["title"] : w.sale("title"), .h).tracking(-0.4).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                if !check.isStolen { Text(w.sale("lead")).font(Txt.body).foregroundStyle(Palette.ink) }
                if let vin = background.vin, !vin.isEmpty {
                    Ends {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(w.sale("vin")).font(Txt.small).foregroundStyle(Palette.muted)
                            WholeWords(vin, .strong).foregroundStyle(Palette.ink).textSelection(.enabled).accessibilityIdentifier("purchase-vin")
                        }
                    } second: {
                        CopyButton(value: vin, label: w.sale("vin"))
                    }
                } else if !check.isStolen {
                    Text(w.sale("noVin")).font(Txt.body).foregroundStyle(Palette.ink)
                }
                if check.state == "none" {
                    if let url = URL(string: w["ppsrLink"]) { Button(w["ppsr"]) { openURL(url) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()) }
                } else {
                    BackgroundCheckView(check: check, notes: check.isStolen ? ["stolen": ""] : [:], sale: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .filled(Palette.panel, radius: Metrics.soft)
        }
    }
}
