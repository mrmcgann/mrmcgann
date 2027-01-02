import QuickLook
import SwiftUI
import TyrebiterKit

/// One of the seller's own listings (the website's My listings, one listing at a time): its facts, then what it needs
/// next: finishing it or paying to list it, editing it until the first bid, promoting it, the reserve, a decision below
/// the reserve or on an offer, the sale and the buyer's details, feedback, taking it down, and listing it again. An asking
/// price (migration 64) shows its price, is marked sold or taken down by its seller, and is renewed when it runs its time.
struct MyListingView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    let id: Int64
    /// An offer's answer asked for from its alert (migration 174).
    @State private var asked: AlertStep?

    @State private var listing: MyListing?
    @State private var missing = false
    @State private var failed = false
    @State private var questions: [SellerQuestion] = []
    @State private var days = SellingDays()
    @State private var busy = false
    @State private var said: Said?
    @State private var planOpen = false
    /// The plan picker opened for a money owing check (migration 157), ticked as it opens.
    @State private var forOwing = false
    @State private var deleting = false
    @State private var ending: String?
    @State private var deciding: Decision?
    @State private var bidsOpen: Bool?
    /// A tax invoice, downloaded to show (Quick Look).
    @State private var invoiceFile: URL?
    @State private var fetching: Int64?

    /// What the last action said: done (green) or a problem (red).
    struct Said: Equatable {
        var ok: Bool
        var text: String
    }

    /// Accepting or declining, asked on the page first (never a pop-up).
    struct Decision: Equatable {
        var action: String
        var offerId: String?
        var text: String
    }

    init(id: Int64, step: AlertStep? = nil) {
        self.id = id
        _asked = State(initialValue: step)
    }

    private var w: MineWords? { app.words.mine }
    private var words: WordSet { w?.words ?? WordSet() }

    var body: some View {
        Group {
            if let listing {
                page(listing)
            } else if missing {
                ScrollView { EmptyBox(title: w?.edit["edit_not_yours"] ?? "", sub: "").padding(Metrics.gutter) }
            } else if failed {
                ScrollView { CantReach { Task { await load() } }.padding(Metrics.gutter) }
            } else {
                LoadingView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Palette.bg)
        .navigationTitle(words["eyebrow"])
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { Task { await load() } }
        // its bids as they're made; and once it's closed, or some have sold, the rest of it
        .follows(app.prices, bids: true, { listing.map { [$0.followed] } ?? [] }) { docs in
            var more = false
            for d in docs { more = listing?.apply(d) == true || more }
            if more { Task { await load() } }
        }
        .quickLookPreview($invoiceFile)
    }

    private func page(_ l: MyListing) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header(l)
                    if l.status != "draft" { facts(l) }
                    ForEach(Array(l.fees.enumerated()), id: \.offset) { k, fee in
                        // on the business's account (migration 82): the month's invoice, once it's issued
                        let onAccount = fee.account ? app.words.invoicing : nil
                        if let onAccount, fee.invoice == nil {
                            Text(onAccount["nextInvoice"]).font(Txt.label).foregroundStyle(Palette.muted)
                        } else {
                            Button(fetching == fee.id ? "…" : onAccount?.onInvoice(fee.invoice ?? "") ?? Words.myFeeInvoice(raised: fee.raised, upgrade: k > 0, refunded: fee.status == "refunded")) {
                                Task { await openInvoice(fee.id) }
                            }
                            .font(Txt.label).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                        }
                    }
                    ForEach(l.given, id: \.self) { g in Text(Words.myGiven(plan: g.name, why: g.why, words: words)).font(Txt.label).foregroundStyle(Palette.ink) }
                    if let said { NoticeBox(text: said.text, ok: said.ok) }
                    if (l.status == "live" || l.status == "scheduled") && l.hasReserve {
                        ReserveBox(lotId: l.id, currentBid: l.currentBid, bidCount: l.bidCount) { await load() }
                    }
                    // the offers on it (migration 150): whether it takes them, the ones to answer, and the earlier ones
                    if let offers = l.priceOffers { SellerOffersBox(listing: l, offers: offers, asked: $asked) { await load() }.id("offers") }
                    // a vehicle's background check (migration 157): what buyers see, and what its seller can do about it
                    if l.status == "live" || l.status == "scheduled", let check = l.background {
                        SellerBackgroundBox(lotId: l.id, view: check) {
                            forOwing = true
                            planOpen = true
                            withAnimation { reader.scrollTo("upgrade", anchor: .top) }
                        } changed: { await load() }
                    }
                    next(l)
                    // a closed auction or Buy Now listing: a Fixed Price Offer to its bidders and watchers (migration 131)
                    if let fo = l.fixedOffer { FixedOfferSendBox(listing: l, brief: fo) { await load() } }
                    let mineAsked = questions.filter { $0.lotId == l.id }
                    if !mineAsked.isEmpty {
                        SellerQuestionsBox(questions: mineAsked) { await load() }
                    }
                    if l.buyOnly && !l.sales.isEmpty { salesBox(l) }
                    if !l.bids.isEmpty { bidsBox(l) }
                    if !l.buyOnly, let fb = l.feedback {
                        FeedbackBox(invoiceId: fb.invoice, view: fb.view, other: "the buyer") { await load() }
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
            // the offers box has taken what an alert's button asked for: down to it
            .onChange(of: asked) { was, _ in if was != nil { withAnimation { reader.scrollTo("offers", anchor: .top) } } }
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshing { await load() }
    }

    // MARK: the parts

    private func header(_ l: MyListing) -> some View {
        let st = w?.status(of: l) ?? StatusWords(label: l.status, colour: "panel")
        return VStack(alignment: .leading, spacing: 12) {
            Beside(.top, gap: 14, under: 12) {
                MyListingThumb(listing: l)
                    .frame(width: 120, height: 90)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                VStack(alignment: .leading, spacing: 8) {
                    Text(l.title.isEmpty ? (app.shared.category(l.category)?.label ?? "") : l.title)
                        .font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    TagView(label: st.label, colour: Palette.named(st.colour))
                }
            }
            if l.status != "draft" {
                Button(app.words.sell?.list["seeIt"] ?? "") { nav.push(.listing(id: l.id)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
        }
    }

    /// The numbers, the website's facts: the price, bids, who's watching, views, and when it ends or its reserve.
    private func facts(_ l: MyListing) -> some View {
        var rows: [(String, String)] = []
        if l.asking {
            // sold by an offer (migration 150): for how much, from the sale, beside what was asked
            if l.status == "sold", let price = l.sale?.price { rows.append((words["soldFor"], Words.money(price))) }
            rows.append((words["asking"], l.askingText(app.words.buy)))
            rows.append((words["watching"], String(l.watchers)))
            rows.append((words["views"], Words.count(l.views)))
            let ended: String? = l.status == "cancelled" ? (l.withdrawnAt ?? l.endsAt) : l.endsAt
            rows.append((l.status == "live" ? words["runsUntil"] : words["endedOn"], Words.dateTime(ended)))
        } else if l.buyOnly {
            // Buy Now only (migration 89): its price each, and how many have sold
            rows.append((words["buyOnly"], Words.money(l.shownPrice)))
            rows.append((words["quantity"], Words.soldOf(l.quantitySold, max(l.quantity, 1))))
            rows.append((words["watching"], String(l.watchers)))
            rows.append((words["views"], Words.count(l.views)))
            let ended: String? = l.status == "cancelled" ? (l.withdrawnAt ?? l.endsAt) : l.endsAt
            rows.append((l.status == "live" ? words["ends"] : words["endedOn"], Words.dateTime(ended)))
        } else {
            let priceLabel = l.status == "sold" ? words["soldFor"] : l.bidCount > 0 ? words["currentBid"] : words["startingPrice"]
            rows.append((priceLabel, Words.money(l.shownPrice)))
            rows.append((words["bids"], String(l.bidCount)))
            rows.append((words["watching"], String(l.watchers)))
            rows.append((words["views"], Words.count(l.views)))
            if l.status == "live" {
                rows.append((words["ends"], Words.dateTime(l.endsAt)))
            } else {
                rows.append((words["reserve"], Words.myReserveMet(l.hasReserve ? l.reserveMet : nil)))
            }
        }
        return CardGrid(min: 130, gap: 8, even: true, most: 2) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.0).font(Txt.small).foregroundStyle(Palette.muted)
                    Text(row.1).font(Txt.price).foregroundStyle(Palette.ink).lines(2).minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity, minHeight: 58, maxHeight: .infinity, alignment: .leading)
                .padding(12)
                .filled(Palette.panel, radius: 16)
                .accessibilityElement(children: .combine)
            }
        }
    }

    /// What the listing needs next, by where it's at.
    @ViewBuilder
    private func next(_ l: MyListing) -> some View {
        switch l.status {
        case "draft": draftBox(l)
        case "scheduled": scheduledBox(l)
        case "live": liveBox(l)
        case "referred":
            box {
                Text(Words.myReferred(l.currentBid, by: l.decisionBy)).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(words["referredLine"]).font(Txt.body).foregroundStyle(Palette.ink)
                decide(l, kind: "referral", amount: l.currentBid, offer: nil)
            }
        case "offers":
            box {
                Text(Words.myOffers(by: l.decisionBy)).font(Txt.strong).foregroundStyle(Palette.ink)
                if l.pendingOffers.isEmpty { Text(words["noOffers"]).font(Txt.body).foregroundStyle(Palette.ink) }
                ForEach(l.pendingOffers) { o in
                    Text(Words.decideOfferAt(o.amount, when: o.createdAt)).font(Txt.strong).foregroundStyle(Palette.ink)
                    decide(l, kind: "offer", amount: o.amount, offer: o)
                }
            }
        case "passed": if l.buyOnly { relistRest(l) } else { passedBox(l) }
        case "cancelled":
            if let by = l.ended {
                Text(words[by == "sold" ? "endedSold" : by == "taken" ? "endedTaken" : by == "package" ? "endedPackage" : "endedStaff"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
        case "sold":
            if l.buyOnly {
                // each purchase is under Sales; what's left after it closed can be listed again
                if l.left > 0 { relistRest(l) }
            } else if let sale = l.sale {
                SaleBox(sale: sale, category: l.category) { await load() }
            }
        default: EmptyView()
        }
    }

    private func draftBox(_ l: MyListing) -> some View {
        box(fill: Palette.panel) {
            Text(words[l.feePaid ? "draftPaid" : "draftNew"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(words[l.feePaid ? "draftPaidLine" : "draftNewLine"]).font(Txt.muted).foregroundStyle(Palette.muted)
            PillButton(title: words[l.feePaid ? "checkAndList" : "finish"], wide: true) { nav.push(.listItem(id: l.id)) }
            if !l.feePaid {
                if deleting {
                    AskedHere(words["deleteAsk"], font: Txt.body)
                    PillButton(title: busy ? words["deleting"] : words["deleteYes"], kind: .danger, wide: true) {
                        Task { await act(ok: nil) { try await app.api.deleteListing(l.id) } after: { dismiss() } }
                    }
                    PillButton(title: words["keep"], kind: .white, wide: true) { deleting = false }
                } else {
                    PillButton(title: words["deleteDraft"], kind: .white, wide: true) { deleting = true }
                }
            }
        }
    }

    @ViewBuilder
    private func scheduledBox(_ l: MyListing) -> some View {
        if l.feePaid {
            VStack(alignment: .leading, spacing: 12) {
                Button {
                    togglePlan()
                } label: {
                    (Text(Words.myPaidFor(plan: planName(l), run: run(l)) + " ").foregroundColor(Palette.muted) + Text(words["change"]).foregroundColor(Palette.blue).bold())
                        .font(Txt.body).multilineTextAlignment(.leading)
                }
                .buttonStyle(PressStyle())
                .id("upgrade")
                if planOpen { picker(l) }
            }
        } else {
            box(fill: Palette.panel) {
                Text(words[l.relistedFrom != nil ? "relisting" : "oneStep"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(words["oneStepLine"]).font(Txt.muted).foregroundStyle(Palette.muted)
                picker(l)
            }
        }
    }

    @ViewBuilder
    private func liveBox(_ l: MyListing) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            let edit = l.editState(now: app.now())
            if edit == "open" {
                PillButton(title: words["edit"], kind: .soft, wide: true) { nav.push(.listItem(id: l.id)) }
            } else if edit == "bids" || edit == "sold" {
                Text(w?.edit[edit == "sold" ? "edit_sold" : "edit_bids"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
            }
            Button {
                togglePlan()
            } label: {
                (Text(planName(l) + ". ").foregroundColor(Palette.muted) + Text(words["promote"]).foregroundColor(Palette.blue).bold())
                    .font(Txt.body).multilineTextAlignment(.leading)
            }
            .buttonStyle(PressStyle())
            .id("upgrade")
            if planOpen { picker(l) }
            if l.asking { Text(words["enquiriesNote"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            if l.asking || l.bidCount == 0 { endBox(l) }
        }
    }

    /// Taking a live listing down: an asking price once it's sold (or isn't for sale any more), or an auction before
    /// its first bid. Asked on the page first; it comes down straight away.
    @ViewBuilder
    private func endBox(_ l: MyListing) -> some View {
        if let reason = ending {
            box(fill: Palette.panel) {
                AskedHere(reason == "sold" ? words["soldAsk"] : l.asking || l.buyOnly ? words["takeDownAsk"] : words["takeDownAuction"], font: Txt.body)
                PillButton(title: busy ? "…" : reason == "sold" ? words["soldIt"] : words["takeDown"], wide: true) {
                    Task {
                        await act(ok: Words.myTakenDown(sold: reason == "sold")) { try await app.api.endListing(lotId: l.id, reason: reason) } after: { ending = nil }
                    }
                }
                PillButton(title: w?.decide["no"] ?? "", kind: .white, wide: true) { ending = nil }
            }
        } else {
            if l.asking { PillButton(title: words["soldIt"], wide: true) { ending = "sold" } }
            PillButton(title: words["takeDown"], kind: .soft, wide: true) { ending = "not_selling" }
        }
    }

    @ViewBuilder
    private func passedBox(_ l: MyListing) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if l.asking {
                // sold by an offer, then cancelled (migrations 142 and 150): the refund owed, then listing it again
                if let sale = l.sale { SaleBox(sale: sale, category: l.category) { await load() } }
                if let again = l.relist {
                    relistedLink(again)
                } else {
                    let inTime = days.renewable(endsAt: l.endsAt, now: app.now())
                    Text(inTime ? Words.myEnded(window: days.renewWindow, days: days.renew) : words["endedLate"]).font(Txt.muted).foregroundStyle(Palette.muted)
                    PillButton(title: words[inTime ? "renew" : "listAgain"]) { Task { await relist(l) } }
                }
            } else {
                // a sale the buyer or our team cancelled (migration 96): the refund owed, then relisting it
                if let sale = l.sale {
                    SaleBox(sale: sale, category: l.category) { await load() }
                } else {
                    Text((l.bidCount > 0 ? Words.myPassedBids(l.currentBid) : words["passedNone"]) + (l.relist == nil ? " " + (w?.relistLine ?? "") : ""))
                        .font(Txt.muted).foregroundStyle(Palette.muted)
                }
                if let again = l.relist {
                    relistedLink(again)
                } else {
                    PillButton(title: words["listAgain"]) { Task { await relist(l) } }
                }
            }
        }
    }

    /// Buy Now only (migration 89): what's left once it's closed, listed again with that many.
    private func relistRest(_ l: MyListing) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if l.quantitySold == 0 { Text(words["noneBought"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            if let again = l.relist {
                relistedLink(again)
            } else {
                PillButton(title: Words.relistLeft(l.left)) { Task { await relist(l) } }
            }
        }
    }

    /// Each purchase from a Buy Now only listing, newest first, a sale of its own: the buyer, their payment, the feedback.
    private func salesBox(_ l: MyListing) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(Words.salesTitle(l.sales.count)).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ForEach(l.sales) { x in
                VStack(alignment: .leading, spacing: 10) {
                    Text(Words.saleLine(x.quantity, x.price, x.at)).font(Txt.strong).foregroundStyle(Palette.ink)
                    if let sale = x.sale {
                        SaleBox(sale: sale, category: l.category) { await load() }
                    } else {
                        Text(words["saleCancelled"]).font(Txt.muted).foregroundStyle(Palette.muted)
                    }
                    if let fb = x.feedback {
                        FeedbackBox(invoiceId: fb.invoice, view: fb.view, other: "the buyer") { await load() }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Palette.line, lineWidth: 2))
            }
        }
    }

    /// "It's listed again: see it."
    private func relistedLink(_ again: Relisted) -> some View {
        let parts = words.list("listedAgain")
        return Button {
            // a draft is finished here, in My listings; once it's listed, buyers' page
            nav.push(again.status == "draft" ? .myListing(id: again.id) : .listing(id: again.id))
        } label: {
            (Text(parts.first ?? "").foregroundColor(Palette.ink) + Text(parts.count > 1 ? parts[1] : "").foregroundColor(Palette.blue).bold()
                + Text(parts.count > 2 ? parts[2] : "").foregroundColor(Palette.ink))
                .font(Txt.body)
        }
        .buttonStyle(PressStyle())
    }

    /// Accept or decline: the top bid below the reserve, or an offer, asked on the page first.
    @ViewBuilder
    private func decide(_ l: MyListing, kind: String, amount: Double, offer: SellerOffer?) -> some View {
        let d = w?.decide ?? WordSet()
        Beside {
            PillButton(title: Words.decideAccept(amount, referral: kind == "referral"), height: 44) {
                deciding = Decision(action: "accept_\(kind)", offerId: offer?.id, text: Words.decideAcceptAsk(amount))
            }
            PillButton(title: d["decline"], kind: .white, height: 44) {
                deciding = Decision(action: "decline_\(kind)", offerId: offer?.id, text: Words.decideDeclineAsk(amount))
            }
        }
        if let ask = deciding, ask.offerId == offer?.id {
            VStack(alignment: .leading, spacing: 8) {
                AskedHere(ask.text, font: Txt.body)
                Beside {
                    PillButton(title: busy ? "…" : d["yes"], height: 44) {
                        Task {
                            await act(ok: nil) { try await app.api.decide(lotId: l.id, action: ask.action, offerId: ask.offerId) } after: { deciding = nil }
                        }
                    }
                    PillButton(title: d["no"], kind: .white, height: 44) { deciding = nil }
                }
            }
            .padding(12)
            .filled(Palette.card, radius: 14)
        }
    }

    private func bidsBox(_ l: MyListing) -> some View {
        // open while it's live, as on the website
        DisclosureGroup(isExpanded: Binding(get: { bidsOpen ?? (l.status == "live") }, set: { bidsOpen = $0 })) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(l.bids.enumerated()), id: \.offset) { _, b in
                    BidLine(bidder: b.bidder, auto: b.isAuto, amount: b.amount, time: Words.dateTime(b.createdAt))
                        .padding(.vertical, 8)
                        .overlay(alignment: .bottom) { Divider() }
                }
                Text(words["bidsHint"]).font(Txt.small).foregroundStyle(Palette.muted).padding(.top, 8)
            }
            .padding(.top, 6)
        } label: {
            Text(Words.myBidsTitle(l.bids.count)).font(Txt.title).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
        }
        .tint(Palette.ink)
    }

    private func togglePlan() {
        planOpen.toggle()
        forOwing = false
    }

    private func picker(_ l: MyListing) -> some View {
        PlanPickerView(lotId: l.id, want: forOwing ? Plans.checkExtra : nil) { live, message in
            said = Said(ok: live, text: message)
            planOpen = false
            forOwing = false
            Task { await load() }
        }
    }

    /// A box of what to do, the website's notice (sun yellow, or grey).
    private func box<Content: View>(fill: Color = Palette.sunSoft, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) { content() }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .filled(fill, radius: 18)
    }

    private func planName(_ l: MyListing) -> String {
        guard let sell = app.words.sell else { return l.package }
        return Words.planName(l.plan, words: sell)
    }

    /// How it runs: an asking price's days, or an auction's days and closing hour.
    private func run(_ l: MyListing) -> String {
        if l.asking { return Words.myListedFor(days.classified) }
        return Words.runLine(days: l.runDays, hour: l.endHour, defaultDays: app.words.sell?.defaultRunDays ?? 14, defaultHour: app.words.sell?.defaultEndHour ?? 19)
    }

    // MARK: the calls

    private func load() async {
        do {
            async let mine = app.api.sellerListings()
            async let asked = app.api.sellerQuestions()
            let (all, q) = try await (mine, asked)
            listing = all.first { $0.id == id }
            missing = listing == nil
            questions = q
            failed = false
        } catch {
            if listing == nil { failed = true }
        }
        days = await app.api.sellingDays()
    }

    /// Does it, says how it went, and reads the listing again.
    private func act(ok: String?, _ work: () async throws -> Void, after: () -> Void = {}) async {
        guard !busy else { return }
        busy = true
        said = nil
        defer { busy = false }
        do {
            try await work()
            after()
            if let ok { said = Said(ok: true, text: ok) }
            await load()
        } catch {
            said = Said(ok: false, text: member.words(error))
        }
    }

    /// A listing fee's tax invoice (the member's own), shown with Quick Look.
    private func openInvoice(_ id: Int64) async {
        guard fetching == nil else { return }
        fetching = id
        defer { fetching = nil }
        do {
            let data = try await app.api.listingFeeInvoice(id)
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("Tyrebiter tax invoice \(id).pdf")
            try data.write(to: file, options: .atomic)
            invoiceFile = file
        } catch {
            said = Said(ok: false, text: member.words(error))
        }
    }

    private func relist(_ l: MyListing) async {
        guard !busy else { return }
        busy = true
        said = nil
        defer { busy = false }
        do {
            let again = try await app.api.relistListing(lotId: l.id)
            await load()
            if let again { nav.push(.myListing(id: again)) }
        } catch {
            said = Said(ok: false, text: member.words(error))
        }
    }
}

/// The seller's side of a sale on the marketplace: who bought it, confirming the money's in, or a sale that fell through.
struct SaleBox: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    let sale: SellerSale
    /// What was sold: nobody registers parts or gear.
    let category: String?
    let changed: () async -> Void

    @State private var reporting = false
    @State private var reason = ""
    @State private var note = ""
    @State private var busy = false
    @State private var error: String?
    /// Shipping the seller prices after the sale (migration 90): the cost and a note, sent until it's paid.
    @State private var sending = false
    @State private var amount = ""
    @State private var shipNote = ""
    @State private var marking = false
    @State private var courier = ""
    @State private var number = ""

    private var w: WordSet { app.words.mine?.sale ?? WordSet() }
    private var dw: WordSet { app.words.buy?.delivery ?? WordSet() }
    private var arrange: WordSet { app.words.mine?.arrange ?? WordSet() }
    /// Telling us the sale has fallen through (migration 142, the reference site's way)
    private var ft: WordSet { app.words.mine?.fellThrough ?? WordSet() }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            disputeLine
            if sale.cancelled { cancelledBox } else { saleBox }
        }
    }

    /// Its dispute report (migration 96): what the buyer says, and the report to give their side.
    @ViewBuilder private var disputeLine: some View {
        let dw = app.words.buy?.dispute ?? DisputeWords()
        if let report = sale.dispute, let line = Words.disputeLine(report, seller: true, words: dw) {
            VStack(alignment: .leading, spacing: 6) {
                if report.open { NoticeBox(text: line) } else { Text(line).font(Txt.body).foregroundStyle(Palette.ink) }
                Button(report.open ? dw["answer"] : dw["see"]) { nav.push(.dispute(id: report.id)) }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
        }
    }

    /// Cancelled by the buyer (it wasn't sent) or our team (migration 96): the refund owed, and saying it's done.
    private var cancelledBox: some View {
        let cw = app.words.buy?.cancel ?? WordSet()
        return VStack(alignment: .leading, spacing: 10) {
            Text(cw["cancelledTitle"]).font(Txt.title).foregroundStyle(Palette.ink)
            Text(FellThrough.cancelledLine(sale.problem, day: sale.cancelledDay, seller: true, words: ft)
                 ?? Words.cancelledLine(day: sale.cancelledDay, by: sale.cancelledBy, seller: true, reason: sale.cancelReason))
                .font(Txt.body).foregroundStyle(Palette.ink)
            // one that fell through before it was paid (migration 142): listed again free, as a draft
            if sale.problem?.status == "approved", let relist = sale.problem?.relist {
                Text(ft["relisted"]).font(Txt.body).foregroundStyle(Palette.ink)
                Button(ft["relistOpen"]) { nav.open(link: "/sell/new?id=\(relist)") }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            if let b = sale.buyer {
                (Text(w["buyer"] + " ") + Text(b.company ?? b.name).bold() + Text(b.company != nil ? " (\(b.name))" : ""))
                    .font(Txt.body).foregroundStyle(Palette.ink)
                if let email = b.email, !email.isEmpty { Text(email).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled) }
                if let mobile = b.mobile, !mobile.isEmpty { Text(Words.phoneShown(mobile)).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled) }
            }
            if let refund = Words.refundLine(total: sale.refundDue, refundedDay: sale.refundedDay, seller: true) {
                if sale.refundedDay == nil { NoticeBox(text: refund) } else { Text(refund).font(Txt.body).foregroundStyle(Palette.ink) }
            }
            if sale.refundDue != nil && sale.refundedDay == nil {
                Text(cw["onItsWay"]).font(Txt.small).foregroundStyle(Palette.muted)
                PillButton(title: busy ? cw["refunding"] : cw["refunded"], kind: .dark, wide: true) {
                    Task { await act { try await app.api.markRefunded(sale.invoice) } }
                }
            }
            if let error { NoticeBox(text: error) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.badBg, radius: 18)
    }

    private var saleBox: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(sale.paid ? (sale.delivery.map { $0.kind != "pickup" } == true ? w["paidShip"] : w["paid"])
                 : sale.buyOnly ? Words.soldSome(sale.quantity, sale.price, sale.dueAt) : Words.saleSold(sale.price, by: sale.dueAt))
                .font(Txt.title).foregroundStyle(Palette.ink)
            if let b = sale.buyer {
                (Text(w["buyer"] + " ") + Text(b.company ?? b.name).bold() + Text(b.company != nil ? " (\(b.name))" : ""))
                    .font(Txt.body).foregroundStyle(Palette.ink)
                if let mobile = b.mobile, !mobile.isEmpty {
                    Button(Words.phoneShown(mobile)) {
                        if let url = URL(string: "tel:" + mobile.filter { $0.isNumber || $0 == "+" }) { openURL(url) }
                    }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
                if let email = b.email, !email.isEmpty { Text(email).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled) }
            }
            delivery
            if !sale.paid && sale.shipsLater {
                if let shipping = sale.shipping, !sending {
                    Text(Words.deliverySent(shipping)).font(Txt.body).foregroundStyle(Palette.ink)
                    Button(dw["change"]) { amount = Words.plain(shipping); shipNote = sale.shipNote ?? ""; sending = true }
                        .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(dw["sendTitle"]).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text(dw["sendLead"]).font(Txt.small).foregroundStyle(Palette.muted)
                        FieldBox(label: dw["amount"], text: $amount, kind: .decimal, placeholder: "$")
                        FieldBox(label: dw["note"], text: $shipNote, placeholder: dw["notePlaceholder"])
                        PillButton(title: busy ? dw["sending"] : dw["send"], kind: .dark, wide: true) { Task { await sendCost() } }
                    }
                }
            }
            // a courier for it (migration 162): booked from here, and followed; it marks it as sent once it's picked up
            SaleCourier(invoice: sale.invoice, courier: sale.courier, can: sale.courierCan, seller: true)
            // sending it (migration 93): once it's paid, by the day it's due, then marked as sent with its tracking
            if sale.paid && sale.sends && sale.courier?.carrying != true {
                if sale.sentAt != nil && !marking {
                    (Text(dw["sentSeller"]).bold() + Text(Words.trackingLine(courier: sale.sentCourier, number: sale.sentNumber).map { " " + $0 } ?? ""))
                        .font(Txt.body).foregroundStyle(Palette.ink)
                    Button(dw["editTracking"]) { courier = sale.sentCourier ?? ""; number = sale.sentNumber ?? ""; marking = true }
                        .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        if sale.sentAt == nil { Text(dw["markTitle"]).font(Txt.strong).foregroundStyle(Palette.ink) }
                        if let by = Words.sendByLine(sale.sendBy, seller: true, state: sale.sendState) {
                            // due today, or late (migration 95)
                            if sale.sendState == "late" { NoticeBox(text: by) } else {
                                Text(by).font(sale.sendState == "today" ? Txt.strong : Txt.body).foregroundStyle(Palette.ink)
                            }
                        }
                        // late: from when the buyer can cancel it (migration 96)
                        if sale.sentAt == nil, sale.sendState == "late", let line = Words.cancelLine(from: sale.cancelFrom, can: sale.canCancel, seller: true) {
                            Text(line).font(Txt.body).foregroundStyle(Palette.ink)
                        }
                        Text(dw["markLead"]).font(Txt.small).foregroundStyle(Palette.muted)
                        FieldBox(label: dw["courier"], text: $courier, placeholder: dw["courierPlaceholder"])
                        FieldBox(label: dw["number"], text: $number)
                        PillButton(title: busy ? dw["marking"] : sale.sentAt != nil ? dw["saveTracking"] : dw["mark"], kind: .dark, wide: true) { Task { await markSent() } }
                    }
                }
            }
            // the two of them arrange how it's paid (migration 150): an asking price sold by an offer, or neither a bank
            // transfer nor PayID taken
            if !sale.paid, sale.buyerSaysPaidAt != nil { NoticeBox(text: sale.arrange ? arrange["saysPaid"] : w["saysPaid"], ok: true) }
            let steps = Words.sellerSteps(sale.arrange ? arrange.list("steps") : app.words.mine?.paidSteps ?? [], parts: app.shared.category(category)?.parts == true, paid: sale.paid)
            ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                Text(steps.count == 1 ? step : "\(i + 1). \(step)").font(Txt.muted).foregroundStyle(Palette.ink)
            }
            // the sale has fallen through (migration 142, the reference site's way): where telling us is up to, and taking it back
            if let line = FellThrough.sellerLine(sale.problem, words: ft) {
                if sale.problemOpen { NoticeBox(text: line) } else { Text(line).font(Txt.body).foregroundStyle(Palette.ink) }
                if sale.problemOpen, let id = sale.problem?.id {
                    PillButton(title: busy ? ft["withdrawing"] : ft["withdraw"], kind: .white, wide: true) {
                        Task { await act { try await app.api.withdrawFellThrough(problemId: id) } }
                    }
                }
            }
            if !sale.paid {
                PillButton(title: busy ? "…" : sale.arrange ? arrange["confirmPaid"] : w["confirmPaid"], wide: true) { Task { await act { try await app.api.confirmPaid(invoiceId: sale.invoice) } } }
            }
            if sale.fallThrough?.canTell == true {
                PillButton(title: w["fellThrough"], kind: .white, wide: true) { startTelling() }
            }
            if sale.fallThrough?.late == true {
                Text(Words.fill(ft["late"], ["days": "\(FellThrough.applyDays)"])).font(Txt.small).foregroundStyle(Palette.muted)
                Button(ft["contact"]) { nav.open(link: "/contact") }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            if reporting, let o = sale.fallThrough, o.canTell {
                Text(ft["title"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(o.paid ? ft["leadPaid"] : ft["lead"]).font(Txt.body).foregroundStyle(Palette.ink)
                Text(ft["why"]).font(Txt.label).foregroundStyle(Palette.ink)
                ForEach(FellThrough.choices(o, labels: app.words.mine?.failedReasons ?? [], words: ft), id: \.reason) { c in
                    RadioRow(label: c.from.map { "\(c.label) (\($0))" } ?? c.label, on: reason == c.reason) { if c.from == nil { reason = c.reason } }
                        .opacity(c.from == nil ? 1 : 0.55)
                        .disabled(c.from != nil)
                }
                LongText(label: ft["note"], text: $note)
                PillButton(title: busy ? ft["sending"] : ft["send"], wide: true) { Task { await tell() } }
                Text(w[sale.buyOnly ? "tellHintSome" : "tellHint"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if let error { NoticeBox(text: error) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.sunSoft, radius: 18)
    }

    /// How the buyer's getting it (migration 90): the way, its shipping, where it goes and the total they pay; or that
    /// they're still to choose (an auction's winner chooses on their purchase).
    private var delivery: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(dw["sellerHeading"]).font(Txt.strong).foregroundStyle(Palette.ink)
            if let d = sale.delivery {
                Text(d.label).font(Txt.body).foregroundStyle(Palette.ink)
                if let cell = Words.shippingCell(d, shipping: sale.shipping, quantity: sale.quantity, note: sale.shipNote, words: dw) {
                    (Text("\(dw["shipping"]): ").foregroundStyle(Palette.muted) + Text(cell).bold().foregroundStyle(Palette.ink)).font(Txt.body)
                }
                if let to = sale.shipTo {
                    (Text("\(dw["sendTo"]): ").foregroundStyle(Palette.muted) + Text(Words.shipToLine(to)).foregroundStyle(Palette.ink)).font(Txt.body)
                        .textSelection(.enabled)
                }
                if let total = sale.total, total != sale.price {
                    (Text("\(dw["sellerTotal"]): ").foregroundStyle(Palette.muted) + Text(Words.moneyAuto(total)).bold().foregroundStyle(Palette.ink)).font(Txt.body)
                }
            } else {
                Text(dw["waiting"]).font(Txt.body).foregroundStyle(Palette.muted)
            }
        }
    }

    /// Opens telling us, with the first reason that can be chosen now picked.
    private func startTelling() {
        if !reporting {
            reason = FellThrough.choices(sale.fallThrough, labels: app.words.mine?.failedReasons ?? [], words: ft).first { $0.from == nil }?.reason ?? ""
            note = ""
        }
        reporting.toggle()
    }

    /// The sale has fallen through (the website's tell()): we ask the buyer to confirm.
    private func tell() async {
        guard !reason.isEmpty else { return }
        if let problem = FellThrough.noteProblem(note, words: app.words.buy?.fellThrough ?? WordSet()) { error = problem; return }
        let n = note.trimmingCharacters(in: .whitespacesAndNewlines), why = reason
        await act { try await app.api.reportFailedSale(invoiceId: sale.invoice, reason: why, note: n) }
    }

    /// The shipping cost sent to the buyer (the website's sendCost()): from $0 to $20,000, to the cent.
    private func sendCost() async {
        let typed = amount.trimmingCharacters(in: .whitespaces)
        let n = Double(typed.filter { ("0"..."9").contains($0) || $0 == "." })
        guard !typed.isEmpty, let n, n.isFinite, n >= 0, n <= 20000 else { error = dw["amountProblem"]; return }
        let cost = (n * 100).rounded() / 100, line = shipNote.trimmingCharacters(in: .whitespacesAndNewlines)
        await act { try await app.api.sendShipping(sale.invoice, amount: cost, note: line) }
        if error == nil { sending = false }
    }

    /// Marked as sent, with its courier and tracking number if there are (the website's markSent()).
    private func markSent() async {
        if let problem = Words.sentProblem(courier: courier, number: number, words: dw) { error = problem; return }
        let c = courier.trimmingCharacters(in: .whitespaces), n = number.trimmingCharacters(in: .whitespaces)
        await act { try await app.api.markSent(sale.invoice, courier: c, number: n) }
        if error == nil { marking = false }
    }

    private func act(_ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await work()
            reporting = false
            await changed()
        } catch {
            self.error = member.words(error)
        }
    }
}

/// The reserve while it's live: lowered, met by selling at the current bid, or removed, until it closes. Never raised.
struct ReserveBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let lotId: Int64
    let currentBid: Double
    let bidCount: Int
    let changed: () async -> Void

    @State private var reserve: Double?
    @State private var amount = ""
    @State private var busy = false
    @State private var ask: Ask?
    @State private var said: MyListingView.Said?

    struct Ask: Equatable {
        var to: Double?
        var text: String
    }

    private var w: WordSet { app.words.mine?.reserve ?? WordSet() }
    private var typed: Double { BidModel.digits(amount) }

    var body: some View {
        Group {
            if let r = reserve {
                VStack(alignment: .leading, spacing: 10) {
                    Text(Words.reserveTitle(r, met: currentBid >= r)).font(Txt.strong).foregroundStyle(Palette.ink)
                    Text(w["line"]).font(Txt.muted).foregroundStyle(Palette.ink)
                    MoneyField(label: w["placeholder"], text: $amount, fill: Palette.card)
                    PillButton(title: w["lower"], kind: .blue, wide: true) {
                        guard typed > 0, typed < r else { return }
                        ask = Ask(to: typed, text: Words.reserveLowerAsk(typed))
                    }
                    .disabled(!(typed > 0 && typed < r))
                    if bidCount > 0 && currentBid > 0 && currentBid < r {
                        PillButton(title: Words.reserveSellAt(currentBid), kind: .soft, wide: true) { ask = Ask(to: currentBid, text: Words.reserveSellAsk(currentBid)) }
                    }
                    PillButton(title: w["remove"], kind: .white, wide: true) { ask = Ask(to: nil, text: w["removeAsk"]) }
                    if let ask {
                        VStack(alignment: .leading, spacing: 8) {
                            AskedHere(ask.text, font: Txt.body)
                            Beside {
                                PillButton(title: busy ? "…" : (app.words.mine?.decide["yes"] ?? ""), height: 44) { Task { await change(ask.to) } }
                                PillButton(title: app.words.mine?.decide["no"] ?? "", kind: .white, height: 44) { self.ask = nil }
                            }
                        }
                        .padding(12)
                        .filled(Palette.card, radius: 14)
                    }
                    if let said { NoticeBox(text: said.text, ok: said.ok) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .filled(Palette.sunSoft, radius: 18)
            }
        }
        .task(id: lotId) { reserve = try? await app.api.sellerReserve(lotId: lotId) }
    }

    private func change(_ to: Double?) async {
        guard !busy else { return }
        busy = true
        said = nil
        defer { busy = false }
        do {
            let met = try await app.api.setReserve(lotId: lotId, reserve: to)
            ask = nil
            amount = ""
            // removed: there's no reserve to show, so the box goes and the listing says "None"
            said = MyListingView.Said(ok: true, text: to.map { Words.reserveLowered($0, met: met) } ?? w["removed"])
            reserve = to
            await changed()
        } catch {
            said = MyListingView.Said(ok: false, text: member.words(error))
        }
    }
}
