import SwiftUI
import TyrebiterKit

/// What a business's service tile on its listing asks (migration 107): an email about it ("Hi, I'd like to ask about
/// finance."), or its trade-in form. Each is new (`id`), so asking about the same thing twice still takes the member there.
struct AskRequest: Equatable {
    let id = UUID()
    let kind: String
    let text: String
}

/// An asking-price listing's box (migration 64), the reference site's way: its price, and the seller's contact instead of a
/// bid box. Their number shows only to a signed-in member who asks for it, and "Email the seller" sends the message, the
/// member's name and email to the seller, who replies direct. A business with a store on show can take viewing requests
/// at a day and time it offers, and trade-ins (migration 79), and be asked about its finance while the listing shows its finance
/// offer (migration 163): the email is then about one of those, with the member's checked mobile and a copy if they choose. A
/// member who got the business's offer to the members watching it (migration 84) sees it here while it runs, and "Ask about this
/// offer" starts the email about it. The words are the website's (ASKING_WORDS, ENQUIRY_WORDS, WATCH_OFFER).
struct AskingBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let listing: Listing
    /// The member's own side of it (whether it's theirs), once it's read.
    let me: LotMe?
    let now: Date
    /// A business's service tile asking about it (migration 107): the email, or its trade-in form, ready to write.
    var ask: AskRequest?
    @State private var phone: (phone: String, tel: String)?
    @State private var phoneBusy = false
    @State private var phoneError: String?
    @State private var text = ""
    @State private var busy = false
    @State private var msg: Say?
    @State private var watchError: String?
    @State private var kind = "general"
    @State private var day = ""
    @State private var time = ""
    @State private var trade = TradeIn()
    @State private var sendPhone = false
    @State private var copy = false
    /// the email's box, so "Ask about this offer" can take the member there
    @FocusState private var writing: Bool

    private var lot: CardLot { listing.lot }
    private var w: WordSet { app.words.buy?.asking ?? WordSet() }
    /// How its price shows (migration 164).
    private var ways: WordSet { app.words.buy?.priceWays ?? WordSet() }
    private var e: WordSet { app.words.buy?.enquiry ?? WordSet() }
    /// the business's forms, while its store is on show
    private var forms: EnquiryForms? { listing.seller?.store?.forms }
    /// the kinds this listing takes: an email always, a viewing and a trade-in when the business has them on, and finance while
    /// its offer shows
    private var kinds: [Choice<String>] {
        (app.words.buy?.enquiryKinds ?? []).filter { $0.value == "general" || ($0.value == "viewing" && forms?.viewing == true) || ($0.value == "trade_in" && forms?.tradeIn == true)
            || ($0.value == "finance" && listing.offers?.finance != nil) }
    }
    private var times: [String] { forms?.days.first { $0.day == day }?.times ?? [] }
    /// the business's offer to the members watching it, for a member who got it, while the listing's live (migration 84)
    private var offer: (lines: WatchOfferLines, words: WordSet)? {
        guard lot.status == "live", me?.isSeller != true, let o = me?.watchOffer, let words = app.words.buy?.watchOffer else { return nil }
        return (Words.watchOfferLines(o, city: app.shared.zone(o.state).name, words: words), words)
    }
    /// the member's checked mobile, to send if they choose
    private var mobile: String? {
        guard let p = member.profile, p.mobileVerified, let m = p.mobile, !m.isEmpty else { return nil }
        return Words.phoneShown(m)
    }
    private var ready: Bool {
        switch kind {
        case "viewing": !day.isEmpty && !time.isEmpty
        case "trade_in": trade.problem(e) == nil
        // that they'd like to know is enough
        case "finance": true
        default: text.trimmingCharacters(in: .whitespacesAndNewlines).count >= 10
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                // in full; plus GST with the full price under it, just as big (the law asks for that: register section 118); or on
                // application
                let ask = lot.askingView(app.words.buy)
                if !ask.onApplication { Text(w["label"]).font(Txt.label).foregroundStyle(Palette.muted) }
                figure(ask.price).accessibilityIdentifier("asking-price")
                if let full = ask.full {
                    Text(ways["includingLabel"]).font(Txt.label).foregroundStyle(Palette.muted).padding(.top, 4)
                    figure(full).accessibilityIdentifier("asking-full")
                }
                if ask.onApplication { Text(ways["poaLead"]).font(Txt.muted).foregroundStyle(Palette.muted) }
                if lot.nearOffer && !ask.onApplication { Text(w["nearOffer"]).font(Txt.strong).foregroundStyle(Palette.ink2) }
                // a store's sale (migration 67): the price it was for the 28 days before, how much off, and its end
                let sale = lot.sale(now: now)
                if let sale {
                    HStack(spacing: 8) {
                        Text(sale.was).font(Txt.muted).foregroundStyle(Palette.muted)
                        if let off = sale.off { TagView(label: off, colour: Palette.sun) }
                    }
                    .accessibilityIdentifier("asking-was")
                }
                if lot.status == "live" {
                    let listed = Words.listedAgo(lot.startsAt, now: now)
                    if !listed.isEmpty { Text(listed).font(Txt.small).foregroundStyle(Palette.muted) }
                }
                if let sale { Text(sale.ends).font(Txt.small).foregroundStyle(Palette.muted).accessibilityIdentifier("asking-sale-ends") }
            }
            if let offer { offerBox(offer.lines, words: offer.words) }
            if lot.status == "sold" {
                soldBox
            } else if lot.status != "live" {
                Text(w["closed"]).font(Txt.strong).foregroundStyle(Palette.ink)
            } else if me?.isSeller == true {
                NoticeBox(text: w["own"], ok: true)
            } else {
                contact
            }
            let watching = member.watched.contains(lot.id)
            PillButton(title: app.words.buy?.lot[watching ? "watching" : "watch"] ?? "", kind: .soft, icon: watching ? .heartOn : .heart, wide: true) {
                guard member.signedIn else {
                    nav.signIn(then: .listing(id: lot.id))
                    return
                }
                Task { watchError = await member.toggleWatch(lot.id) }
            }
            if let watchError { NoticeBox(text: watchError) }
        }
        .padding(20)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
        .onChange(of: ask) { _, next in if let next { asked(next) } }
    }

    /// Its price: every one the box shows is drawn the same.
    private func figure(_ price: String) -> some View { Text(price).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink) }

    /// Its seller accepted an offer (migration 150): what it sold for stays between the two of them.
    private var soldBox: some View {
        let sold = app.words.buy?.soldByOffer ?? WordSet()
        return VStack(alignment: .leading, spacing: 10) {
            if let invoice = me?.invoiceId {
                Text(Words.soldLine(mine: true, price: nil)).font(Txt.strong).foregroundStyle(Palette.ink)
                NavigationLink(value: Route.purchase(id: invoice)) {
                    Text(app.words.buy?.seePurchase ?? "").font(Txt.strong).foregroundStyle(Palette.onInk).padding(.horizontal, 20).frame(height: 48)
                        .background(Palette.ink, in: Capsule())
                }
                .buttonStyle(PressStyle())
            } else {
                Text(sold["title"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(sold["line"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(me?.invoiceId != nil ? Palette.mint : Palette.panel, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("asking-sold")
    }

    /// A business's service on its listing (migration 107), or one of its offers (migration 163): its trade-in form when it takes
    /// them, a finance enquiry while it shows a finance offer, else an email asking about it, ready to send.
    private func asked(_ a: AskRequest) {
        msg = nil
        if a.kind == "trade_in", kinds.contains(where: { $0.value == "trade_in" }) {
            kind = "trade_in"
            return
        }
        if a.kind == "finance", kinds.contains(where: { $0.value == "finance" }) {
            kind = "finance"
            writing = true
            return
        }
        kind = "general"
        text = a.text
        writing = true
    }

    @ViewBuilder
    private var contact: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(w["contact"]).font(Txt.title).foregroundStyle(Palette.ink)
            // on application: the email asking for it, ready to send
            if onApplication { PillButton(title: ways["poaAsk"], kind: .dark, wide: true) { askAbout(ways["poaAskText"]) }.accessibilityIdentifier("asking-ask-price") }
            if lot.showPhone {
                if let phone {
                    PillButton(title: phone.phone, wide: true) {
                        if let url = URL(string: "tel:\(phone.tel)") { openURL(url) }
                    }
                } else {
                    PillButton(title: phoneBusy ? "…" : member.signedIn ? w["phone"] : w["phoneSignIn"], wide: true) { Task { await showPhone() } }
                        .disabled(phoneBusy)
                }
                Text(w["phoneNote"]).font(Txt.small).foregroundStyle(Palette.muted)
                if let phoneError { NoticeBox(text: phoneError) }
            } else {
                Text(w["emailOnly"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
            if kinds.count > 1 {
                ChipWrap(choices: kinds.map { (value: $0.value, label: $0.label) }, selected: kind) { kind = $0 }
                    .onChange(of: kind) { _, next in
                        msg = nil
                        if next == "viewing", day.isEmpty, let first = forms?.days.first { pickDay(first.day) }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel(e["about"])
                    .accessibilityIdentifier("enquiry-kinds")
            }
            if kind == "viewing" { viewing }
            if kind == "trade_in" { tradeIn }
            if kind == "finance" { Text(e["financeLead"]).font(Txt.small).foregroundStyle(Palette.muted) }
            Text(kind == "general" ? w["email"] : e["more"]).font(Txt.label).foregroundStyle(Palette.ink)
            TextEditor(text: $text)
                .font(Txt.body)
                .frame(minHeight: kind == "general" ? 110 : 72)
                .padding(8)
                .scrollContentBackground(.hidden)
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .fieldEdge()
                .overlay(alignment: .topLeading) {
                    if text.isEmpty && kind == "general" { Text(onApplication ? ways["poaHint"] : w["emailHint"]).font(Txt.body).foregroundStyle(Palette.muted).padding(16).allowsHitTesting(false) }
                }
                .onChange(of: text) { _, now in if now.count > 2000 { text = String(now.prefix(2000)) } }
                .focused($writing)
                .accessibilityLabel(kind == "general" ? w["email"] : e["more"])
            Text(w["emailLead"]).font(Txt.small).foregroundStyle(Palette.muted)
            if member.signedIn, let mobile {
                Toggle(isOn: $sendPhone) { Text(e["phone"].replacingOccurrences(of: "{mobile}", with: mobile)).font(Txt.small).foregroundStyle(Palette.ink) }
                    .tint(Palette.blueFill)
            }
            if member.signedIn {
                Toggle(isOn: $copy) { Text(e["copy"]).font(Txt.small).foregroundStyle(Palette.ink) }
                    .tint(Palette.blueFill)
            }
            if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
            let notReady = member.signedIn && !ready
            PillButton(title: busy ? "Sending…" : member.signedIn ? sendLabel : w["emailSignIn"], height: 48) { Task { await send() } }
                .disabled(busy || notReady)
        }
    }

    /// The business's offer (the website's WatchOfferView): its price and how much off the asking price it is now, or
    /// what's included; when it ends; what it is; and "Ask about this offer".
    private func offerBox(_ o: WatchOfferLines, words: WordSet) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(o.title).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let price = o.price {
                Text(words["price"]).font(Txt.label).foregroundStyle(Palette.ink).padding(.top, 4)
                Text(price).font(Txt.jakarta("ExtraBold", 26, .title2)).tracking(-0.5).foregroundStyle(Palette.ink)
                    .accessibilityIdentifier("watch-offer-price")
                if let off = o.off { Text(off).font(Txt.strong).foregroundStyle(Palette.ink) }
            } else {
                Text(o.extraLabel).font(Txt.label).foregroundStyle(Palette.ink).padding(.top, 4)
                if let extra = o.extra { Text(extra).font(Txt.title).foregroundStyle(Palette.ink).accessibilityIdentifier("watch-offer-extra") }
            }
            Text(o.ends).font(Txt.muted).foregroundStyle(Palette.ink).padding(.top, 4)
            Text(words["note"]).font(Txt.small).foregroundStyle(Palette.ink2)
            PillButton(title: words["ask"], kind: .dark, height: 44) { askAbout(o.ask) }
                .padding(.top, 8)
                .accessibilityIdentifier("watch-offer-ask")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.mint, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("watch-offer")
    }

    private var onApplication: Bool { lot.askingView(app.words.buy).onApplication }

    /// "Ask about this offer", or for the price: an email about it, ready to send.
    private func askAbout(_ said: String) {
        kind = "general"
        msg = nil
        text = said
        writing = true
    }

    private var sendLabel: String {
        switch kind {
        case "viewing": e["sendViewing"]
        case "trade_in": e["sendTrade"]
        case "finance": e["sendFinance"]
        default: w["send"]
        }
    }

    /// A viewing request: what the business's form says, the days and times it offers, on its own clock.
    @ViewBuilder
    private var viewing: some View {
        if let note = forms?.note, !note.isEmpty {
            Text(note).font(Txt.small).foregroundStyle(Palette.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        Text(e["viewingLead"]).font(Txt.small).foregroundStyle(Palette.muted)
        if let days = forms?.days, !days.isEmpty {
            Text(e["day"]).font(Txt.label).foregroundStyle(Palette.ink)
            Picker(e["day"], selection: Binding(get: { day }, set: { pickDay($0) })) {
                ForEach(days, id: \.day) { Text(Words.enquiryDay($0.day)).tag($0.day) }
            }
            .pickerStyle(.menu)
            .tint(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8)
            .frame(minHeight: 52)
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .fieldEdge()
            .accessibilityIdentifier("enquiry-day")
            Text(e["time"]).font(Txt.label).foregroundStyle(Palette.ink)
            Picker(e["time"], selection: $time) {
                ForEach(times, id: \.self) { Text(Words.enquiryTime($0)).tag($0) }
            }
            .pickerStyle(.menu)
            .tint(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8)
            .frame(minHeight: 52)
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .fieldEdge()
            .accessibilityIdentifier("enquiry-time")
            Text(e["zone"].replacingOccurrences(of: "{city}", with: app.shared.zone(forms?.state).name))
                .font(Txt.small).foregroundStyle(Palette.muted)
        } else {
            NoticeBox(text: e["noTimes"])
        }
    }

    /// A trade-in: the year, make and model, and its kilometres and rego if they like.
    @ViewBuilder
    private var tradeIn: some View {
        Text(e["tradeLead"]).font(Txt.small).foregroundStyle(Palette.muted)
        HStack(alignment: .top, spacing: 10) {
            FieldBox(label: e["year"], text: $trade.year, kind: .number).frame(width: 96)
            FieldBox(label: e["make"], text: $trade.make)
        }
        FieldBox(label: e["model"], text: $trade.model)
        FieldBox(label: e["km"], text: $trade.km, kind: .number)
        FieldBox(label: e["rego"], text: $trade.rego)
    }

    private func pickDay(_ d: String) {
        day = d
        let offered = forms?.days.first { $0.day == d }?.times ?? []
        if !offered.contains(time) { time = offered.first ?? "" }
    }

    private func showPhone() async {
        guard member.signedIn else {
            nav.signIn(then: .listing(id: lot.id))
            return
        }
        phoneBusy = true
        defer { phoneBusy = false }
        phoneError = nil
        do {
            phone = try await app.api.sellerPhone(lot.id)
        } catch {
            phoneError = member.words(error)
        }
    }

    private func send() async {
        guard member.signedIn else {
            nav.signIn(then: .listing(id: lot.id))
            return
        }
        if kind == "trade_in", let problem = trade.problem(e) {
            msg = Say(ok: false, text: problem)
            return
        }
        busy = true
        defer { busy = false }
        msg = nil
        do {
            let t = TradeIn(year: trade.year.trimmingCharacters(in: .whitespaces), make: trade.make.trimmingCharacters(in: .whitespaces),
                            model: trade.model.trimmingCharacters(in: .whitespaces), km: trade.km.filter { $0 != "," && $0 != " " },
                            rego: trade.rego.trimmingCharacters(in: .whitespaces))
            let sent = try await app.api.emailSeller(lot.id, message: text, kind: kind, viewing: kind == "viewing" ? (day: day, time: time) : nil,
                                                     trade: kind == "trade_in" ? t : nil, phone: sendPhone && mobile != nil, copy: copy)
            let said = kind == "viewing" ? e["sentViewing"] : kind == "trade_in" ? e["sentTrade"] : kind == "finance" ? e["sentFinance"] : w["sent"]
            msg = Say(ok: true, text: sent.watched ? "\(said) \(e["watched"])" : said)
            text = ""
            if kind == "trade_in" { trade = TradeIn() }
            if sent.watched { await member.load() }
        } catch {
            msg = Say(ok: false, text: member.words(error))
        }
    }
}

/// Buying safely, for an asking price: the sale is between the buyer and the seller.
struct AskingSafe: View {
    @Environment(AppModel.self) private var app
    let lotId: Int64

    var body: some View {
        let w = app.words.buy?.asking ?? WordSet()
        VStack(alignment: .leading, spacing: 6) {
            Text(w["safeTitle"]).font(Txt.title).foregroundStyle(Palette.ink)
            Text(w["buying"]).font(Txt.small).foregroundStyle(Palette.muted)
            Bullets(lines: w.list("safety"))
            ReportButton(lotId: lotId)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }
}
