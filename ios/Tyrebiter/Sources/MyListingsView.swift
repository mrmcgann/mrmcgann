import SwiftUI
import TyrebiterKit

/// My listings, the reference site's way (the website's My listings, phase 3 part 3b): buyers' questions to answer, then the
/// seller's listings by where they're at (pending, active, a decision needed, sold, unsold), each opening its own page
/// with what it needs next. Read and changed through the API; every word is the website's (shared.json "words.mine").
struct MyListingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    /// The tab a link asked for (the website's ?tab=).
    let tab: String?

    @State private var listings: [MyListing]?
    @State private var questions: [SellerQuestion] = []
    @State private var failed = false
    @State private var picked: String?

    private var w: MineWords? { app.words.mine }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(w?.words["title"] ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                PillButton(title: w?.words["emptyGo"] ?? "", icon: .plus, wide: true) { nav.push(.listItem(id: nil)) }.frame(maxWidth: Layouts.price)
                if let listings {
                    content(listings)
                } else if failed {
                    CantReach { Task { await load() } }
                } else {
                    LoadingView()
                }
                if listings != nil {
                    // pick-up and shipping under a name, for as many listings as they like (migration 92)
                    Button(app.words.templates?["link"] ?? "") { nav.push(.shippingTemplates) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    Button(w?.words["terms"] ?? "") { nav.go(.legal(doc: "seller-terms", anchor: nil)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.words["eyebrow"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .onAppear { Task { await load() } }
        // bids as they're made; and once one's closed, or sold, the rest of it
        .follows(app.prices, { listings?.map(\.followed) ?? [] }) { docs in
            var more = false
            for d in docs { if let i = listings?.firstIndex(where: { $0.id == d.id }) { more = listings?[i].apply(d) == true || more } }
            if more { Task { await load() } }
        }
    }

    @ViewBuilder
    private func content(_ all: [MyListing]) -> some View {
        if !questions.isEmpty || all.contains(where: { $0.status == "live" }) {
            SellerQuestionsBox(questions: questions, showListing: true) { await load() }
        }
        // offers waiting on the seller (migration 150), the one that runs out soonest first
        let toAnswer = MakeOffer.toAnswer(all.map { (id: $0.id, title: $0.title, state: $0.state, offers: $0.priceOffers) }, zone: { app.shared.zone($0) }, words: w?.offers ?? WordSet())
        if !toAnswer.isEmpty { OffersToAnswerBox(items: toAnswer) }
        // sending it on time (migration 95): what's paid for and still to send, late first
        let toSend = Words.toSendList(all)
        if !toSend.isEmpty { ToSendBox(items: toSend) }
        if all.isEmpty {
            EmptyBox(title: w?.words["empty"] ?? "", sub: w?.words["emptyLine"] ?? "")
        } else {
            let tabs = w?.tabs ?? []
            let counts = w?.counts(all) ?? [:]
            let current = Words.myListingsTab(asked: picked ?? tab, counts: counts, tabs: tabs.map(\.key))
            let choices: [(value: String, label: String)] = tabs.map { (value: $0.key, label: "\($0.label) (\(counts[$0.key] ?? 0))") }
            ChipRow(choices: choices, selected: current, edges: true) { picked = $0 }
            let shown = w?.listings(all, in: current) ?? []
            if shown.isEmpty {
                Text(Words.myNoneInTab(tabs.first { $0.key == current }?.label ?? "")).font(Txt.muted).foregroundStyle(Palette.muted)
            }
            CardGrid(min: 340, rows: 20, even: true) {
                ForEach(shown) { l in
                    NavigationLink(value: Route.myListing(id: l.id)) { MyListingRow(listing: l) }
                        .buttonStyle(PressStyle())
                }
            }
        }
    }

    private func load() async {
        do {
            async let mine = app.api.sellerListings()
            async let asked = app.api.sellerQuestions()
            let (l, q) = try await (mine, asked)
            listings = l
            questions = q
            failed = false
        } catch {
            if listings == nil { failed = true }
        }
    }
}

/// What's paid for and still to send (migration 95; the website's "To send"), late first: each opens its listing's page,
/// where it's marked as sent.
struct ToSendBox: View {
    @Environment(AppModel.self) private var app
    let items: [ToSend]

    var body: some View {
        let w = app.words.mine?.words ?? WordSet()
        VStack(alignment: .leading, spacing: 10) {
            Text("\(w["toSend"]) (\(items.count))").font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w["toSendLead"]).font(Txt.small).foregroundStyle(Palette.muted)
            ForEach(items) { t in
                NavigationLink(value: Route.myListing(id: t.lot)) {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(t.what).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                            Text(t.courier ?? Words.sendByLine(t.sendBy, seller: true, state: t.state) ?? "")
                                .font(t.state == "due" ? Txt.small : Txt.label)
                                .foregroundStyle(t.state == "late" ? Palette.urgent : Palette.ink)
                                .multilineTextAlignment(.leading)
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
    }
}

/// A listing's photo, or its silhouette on its backdrop colour while it has none.
struct MyListingThumb: View {
    @Environment(AppModel.self) private var app
    let listing: MyListing

    var body: some View {
        ZStack {
            Palette.backdrop(listing.backdrop)
            // the API may give the photo's path on the website ("/lot-photos/…")
            if let cover = listing.coverUrl, let url = URL(string: cover.hasPrefix("/") ? app.web(cover).absoluteString : cover) {
                RemotePhoto(url: url.absoluteString)
            } else {
                CarArt(type: listing.vehicleType ?? app.shared.category(listing.category)?.silhouette).padding(8)
            }
        }
        .clipped()
        .accessibilityHidden(true)
    }
}

/// One of the seller's listings in My listings: its photo, title, price and where it's at.
struct MyListingRow: View {
    @Environment(AppModel.self) private var app
    let listing: MyListing

    private var w: MineWords? { app.words.mine }

    var body: some View {
        let st = w?.status(of: listing) ?? StatusWords(label: listing.status, colour: "panel")
        Beside(gap: 14) {
            MyListingThumb(listing: listing)
                .frame(width: 96, height: 72)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            VStack(alignment: .leading, spacing: 5) {
                Text(listing.title.isEmpty ? (app.shared.category(listing.category)?.label ?? "") : listing.title)
                    .font(Txt.strong).foregroundStyle(Palette.ink).lines(2).multilineTextAlignment(.leading)
                Text(line).font(Txt.small).foregroundStyle(Palette.muted).lines(2)
                TagView(label: st.label, colour: Palette.named(st.colour))
            }
            RowArrow()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(12)
        .filled(Palette.bg, radius: 22)
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Palette.line, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// The price as the facts name it ("Current bid $15,000"), or what a draft needs.
    private var line: String {
        let words = w?.words ?? WordSet()
        if listing.status == "draft" { return words[listing.feePaid ? "draftPaid" : "draftNew"] }
        // Buy Now only (migration 89): its price each, and how many have sold
        if listing.buyOnly { return "\(words["buyOnly"]) \(Words.money(listing.shownPrice)) · \(Words.soldOf(listing.quantitySold, max(listing.quantity, 1)))" }
        let label = listing.status == "sold" ? words["soldFor"] : listing.asking ? words["asking"] : listing.bidCount > 0 ? words["currentBid"] : words["startingPrice"]
        // an asking price in one figure: in full, or on application (migration 164)
        if listing.asking && listing.status != "sold" {
            let ask = listing.askingView(app.words.buy)
            return ask.onApplication ? ask.price : "\(label) \(ask.short)"
        }
        return "\(label) \(Words.money(listing.shownPrice))"
    }
}

/// Buyers' questions on the seller's listings, answered here for everyone to see (on My listings, every listing's; on a
/// listing's own page, its own).
struct SellerQuestionsBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.dynamicTypeSize) private var size
    let questions: [SellerQuestion]
    /// Which listing each is on (My listings); a listing's own page leaves it out.
    var showListing = false
    let changed: () async -> Void

    @State private var text: [String: String] = [:]
    @State private var errors: [String: String] = [:]
    @State private var busy: String?

    private var w: WordSet { app.words.mine?.questions ?? WordSet() }

    var body: some View {
        let open = questions.filter(\.open), done = questions.filter { $0.status == "answered" }
        VStack(alignment: .leading, spacing: 14) {
            Text(Words.questionsTitle(open.count)).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if questions.isEmpty { Text(w["none"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            ForEach(open) { q in answerForm(q) }
            if !done.isEmpty {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(done) { q in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(showListing ? "\(q.title): \(q.question)" : q.question).font(Txt.strong).foregroundStyle(Palette.ink)
                                Text(q.answer ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.top, 8)
                } label: {
                    Text(Words.questionsAnswered(done.count)).font(Txt.muted).foregroundStyle(Palette.muted).multilineTextAlignment(.leading)
                }
                .tint(Palette.ink)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func answerForm(_ q: SellerQuestion) -> some View {
        let typed = text[q.id] ?? ""
        return VStack(alignment: .leading, spacing: 8) {
            Text([showListing ? q.title : nil, Words.questionsAsked(Words.askedDay(q.at))].compactMap { $0 }.joined(separator: " · "))
                .font(Txt.small).foregroundStyle(Palette.muted)
            Text(q.question).font(Txt.strong).foregroundStyle(Palette.ink)
            if let warning = q.warning { ScamWarningView(warning: warning) }
            TextEditor(text: Binding(get: { text[q.id] ?? "" }, set: { text[q.id] = String($0.prefix(2000)) }))
                .font(Txt.body)
                .scrollContentBackground(.hidden)
                .padding(8)
                .frame(minHeight: 90 * size.reach * size.reach)
                .filled(Palette.card, radius: 14)
                .fieldEdge()
                .overlay(alignment: .topLeading) {
                    if typed.isEmpty {
                        Text(w["placeholder"]).font(Txt.body).foregroundStyle(Palette.muted).padding(.horizontal, 13).padding(.vertical, 16).allowsHitTesting(false)
                    }
                }
                .accessibilityLabel(w["placeholder"])
            if let e = errors[q.id] { NoticeBox(text: e) }
            PillButton(title: busy == q.id ? w["sending"] : w["answer"], kind: .blue, height: 46) {
                guard busy == nil, typed.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2 else { return }
                Task { await send(q) }
            }
            .disabled(busy != nil || typed.trimmingCharacters(in: .whitespacesAndNewlines).count < 2)
        }
    }

    private func send(_ q: SellerQuestion) async {
        busy = q.id
        errors[q.id] = nil
        defer { busy = nil }
        do {
            try await app.api.answerQuestion(q.id, answer: text[q.id] ?? "")
            text[q.id] = nil
            await changed()
        } catch {
            errors[q.id] = member.words(error)
        }
    }
}
