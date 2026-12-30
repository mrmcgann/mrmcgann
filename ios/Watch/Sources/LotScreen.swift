import SwiftUI
import TyrebiterKit

/// A listing on a watch: its photo, the price and how long's left, how they're going on it, and what can be done about it from
/// a wrist: bid, Buy Now, answer an offer, watch it. The rest (every photo, the description, the questions) is on their
/// iPhone, a lift away (Handoff).
struct LotScreen: View {
    @Environment(WristModel.self) private var wrist
    let id: Int64
    /// What an alert's button asked for: a bid, or an offer's answer.
    var step: AlertStep?
    @State private var listing: Listing?
    /// It isn't there, or it couldn't be read.
    @State private var gone = false
    @State private var failed: String?

    var body: some View {
        Group {
            if let listing {
                LotPage(listing: listing, step: step?.press, now: wrist.now()) { await load() }
            } else if gone {
                Blank(title: wrist.w["gone"])
            } else if let failed {
                Blank(title: failed) { await load() }
            } else {
                Waiting()
            }
        }
        .task { if listing == nil { await load() } }
    }

    private func load() async {
        do {
            listing = try await wrist.api.lot(id)
        } catch APIError.notFound {
            gone = listing == nil
        } catch {
            if listing == nil { failed = await wrist.why(error) }
        }
    }
}

/// What opens over a listing: a bid, or buying it one way or another.
enum LotSheet: Identifiable, Hashable {
    case bid, buy(Buying)

    var id: Self { self }
}

/// The ways it's bought from a wrist, at the price they were shown: Buy Now, a Buy Now only listing's price each, a seller's
/// Fixed Price Offer, or their counter-offer.
enum Buying: Hashable {
    case now(Double), only(Double), fixed(FixedOfferView), counter(PriceOffer)
}

private struct LotPage: View {
    @Environment(WristModel.self) private var wrist
    @Environment(\.scenePhase) private var phase
    let listing: Listing
    let reload: () async -> Void
    @State private var bid: BidModel
    @State private var sheet: LotSheet?
    @State private var watched: Bool?
    @State private var busy = false
    /// An offer's "No thanks", asked before it's sent.
    @State private var declining = false
    @State private var said: Say?

    init(listing: Listing, step: AlertPress?, now: Date, reload: @escaping () async -> Void) {
        self.listing = listing
        self.reload = reload
        _bid = State(initialValue: BidModel(listing, now: now, step: step, bids: false))
    }

    private var lot: CardLot { listing.lot }
    private var live: LiveState { bid.box.live }
    private var buy: BuyWords? { wrist.words.buy }
    private var side: BidSide { bid.side }
    private var open: Bool { live.status == "live" && !bid.ended }
    private var stolen: Bool { open && listing.background?.isStolen == true }
    private var watching: Bool { watched ?? bid.me?.watched ?? wrist.glance?.items.first { $0.id == lot.id }?.watched ?? false }

    var body: some View {
        Column {
            Cover(lot: lot).frame(height: 84).clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            Text(lot.title).font(Txt.title).foregroundStyle(Palette.ink)
            price
            if let m = said ?? bid.msg { Told(text: m.text, kind: m.ok ? .done : .problem) }
            offers
            actions
            if bid.me?.isSeller != true {
                WideButton(title: wrist.w[watching ? "unwatch" : "watch"], kind: .quiet) { Task { await watch() } }.disabled(busy)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(wrist.w["phone"]).font(Txt.label).foregroundStyle(Palette.ink)
                Text(wrist.w["phoneLine"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
            .padding(.top, 6)
        }
        // picked up on their iPhone, which opens our app at it
        .userActivity(NSUserActivityTypeBrowsingWeb) { activity in
            activity.title = lot.title
            activity.webpageURL = wrist.web("/lot/\(lot.id)")
        }
        // each bid as it's made, while it's looked at (nobody bids on an asking price)
        .task(id: phase == .active) { if phase == .active, !lot.isAsking { await bid.run(wrist.prices, wrist.api, clock: wrist.now) } }
        .onAppear {
            let words = buy?.bid ?? WordSet(), bidding = wrist.bidding
            bid.spoken = { [weak model = bid] v in
                model.map { Words.bidSaid(words["current"], bid: v.currentBid, bids: v.bidCount, tag: bidding.tag($0.side)) } ?? ""
            }
        }
        .onChange(of: listing.lot) { bid.seed(listing, now: wrist.now()) }
        // closed, or sold: the listing again, and their side of it (what they've bought)
        .onChange(of: live.status) { Task { await changed() } }
        .task {
            await bid.loadMe(wrist.api, signedIn: true)
            await bid.ask(wrist.api)
        }
        // the step an alert's button is for: a bid ready to check, or an offer's answer asked
        .onChange(of: bid.asked, initial: true) { _, step in take(step) }
        .sheet(item: $sheet) { which in
            switch which {
            case .bid: BidScreen(listing: listing, model: bid) { await changed() }
            case let .buy(way): BuyScreen(listing: listing, model: bid, way: way) { await changed() }
            }
        }
    }

    // MARK: the price

    @ViewBuilder
    private var price: some View {
        if lot.isAsking, live.status == "live" {
            // in full; plus GST with the full price under it, just as big (register section 118); or on application
            let ask = lot.askingView(buy)
            figures(ask.onApplication ? "" : buy?.asking["label"] ?? "", ask.price, under: ask.full == nil && !ask.onApplication ? near : nil)
            if let full = ask.full { figures(buy?.priceWays["includingLabel"] ?? "", full, under: near) }
        } else if lot.isBuyOnly {
            figures(buy?.buyOnly["label"] ?? "", "\(Words.money(live.buyNowPrice ?? lot.price))\(lot.quantity > 1 ? " \(buy?.buyOnly["each"] ?? "")" : "")",
                    under: open ? Words.availableLine(live.left) : nil)
        } else if live.status == "sold", bid.box.shownPrice <= 0 {
            // sold by an offer: what it went for is between the two of them
            Text(buy?.soldByOffer["short"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
        } else {
            figures(buy?.bid[live.status == "sold" ? "soldFor" : live.bidCount > 0 ? "current" : "start"] ?? "", Words.money(bid.box.shownPrice),
                    under: open ? reserve : nil)
        }
        if open {
            Left(ends: bid.box.endsAt).font(Txt.strong).foregroundStyle(Palette.urgent)
            if !lot.isAsking, !lot.isBuyOnly, let tag = wrist.bidding.tag(side) {
                Text(tag).font(Txt.label).foregroundStyle(side.leading ? Palette.brightInk : .white).padding(.horizontal, 10).padding(.vertical, 5)
                    .background(side.leading ? Palette.mint : Palette.berry, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .privacySensitive()
            }
        } else {
            Text(wrist.w["closed"]).font(Txt.strong).foregroundStyle(Palette.muted)
            if bid.mine, !lot.isBuyOnly { bought }
        }
    }

    /// It'd go for less.
    private var near: String? { lot.nearOffer ? buy?.asking["nearOffer"] : nil }

    private func figures(_ label: String, _ amount: String, under: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !label.isEmpty { Text(label).font(Txt.small).foregroundStyle(Palette.muted) }
            // smaller before it's broken over two lines, and never cut short
            ViewThatFits(in: .horizontal) {
                Text(amount).font(Txt.jakarta("ExtraBold", 26, .title))
                Text(amount).font(Txt.jakarta("ExtraBold", 21, .title))
            }
            .foregroundStyle(Palette.ink)
            if let under { Text(under).font(Txt.small).foregroundStyle(Palette.muted) }
        }
        .accessibilityElement(children: .combine)
    }

    private var reserve: String {
        let w = wrist.w.map("reserve")
        return w[!lot.hasReserve ? "none" : live.reserveMet ? "met" : live.reserveNear ? "near" : "unmet"] ?? ""
    }

    private var bought: some View {
        Told(text: "\(wrist.w["bought"]). \(wrist.w[BuyScreen.arranged(listing) ? "arrangeLine" : "boughtLine"])", kind: .done)
    }

    // MARK: what they can do

    @ViewBuilder
    private var actions: some View {
        if stolen {
            Told(text: "\(wrist.words.background?["stolenYes"] ?? ""). \(wrist.words.background?["stolenHelp"] ?? "")")
        } else if bid.me?.isSeller == true {
            Text(wrist.w["yours"]).font(Txt.small).foregroundStyle(Palette.muted)
        } else if open, !lot.isAsking {
            if let stop = wrist.stopped {
                Told(text: stop, kind: .note)
            } else if lot.isBuyOnly {
                if live.left > 0 { WideButton(title: buy?.buyOnly["buy"] ?? "") { start(.buy(.only(live.buyNowPrice ?? lot.price))) } }
            } else {
                WideButton(title: wrist.bidding.button(side, auto: side.isAuto(picked: nil))) { start(.bid) }
                if let now = bid.box.buyNow {
                    WideButton(title: "\(buy?.bid["buyNow"] ?? "") \(Words.money(now))", kind: .quiet) { start(.buy(.now(now))) }
                }
            }
        }
    }

    /// An offer to them on it: the seller's Fixed Price Offer, or a counter-offer to theirs.
    @ViewBuilder
    private var offers: some View {
        if let o = bid.me?.fixedOffer, fixed(o).open {
            let w = buy?.fixedOffer ?? WordSet(), v = fixed(o)
            OfferBox(title: w["title"], line: v.line, until: v.until, accept: Words.fill(w["accept"], ["price": Words.money(o.price)]), decline: w["decline"],
                     ask: w["declineAsk"], yes: w["declineYes"], keep: w["keep"], busy: busy, declining: $declining) {
                start(.buy(.fixed(o)))
            } no: {
                await no { try await wrist.api.declineFixedOffer(lot.id) }
            }
        } else if let m = bid.me?.priceOffer, let o = m.offer, o.status == "countered",
                  let v = MakeOffer.mine(m, zone: wrist.shared.zone(lot.state), words: buy?.makeOffer ?? WordSet()) {
            let w = buy?.makeOffer ?? WordSet(), counter = ["counter": MakeOffer.money(o.counter ?? 0, o.quantity)]
            OfferBox(title: v.title, line: v.line, until: v.until ?? "", accept: Words.fill(w["accept"], counter), decline: w["decline"],
                     ask: Words.fill(w["declineAsk"], counter), yes: w["declineYes"], keep: w["cancel"], busy: busy, declining: $declining) {
                start(.buy(.counter(o)))
            } no: {
                await no { try await wrist.api.replyToOffer(lot.id, op: "decline") }
            }
        }
    }

    private func fixed(_ o: FixedOfferView) -> FixedOfferLines {
        FixedOffers.lines(o, zone: wrist.shared.zone(o.state ?? lot.state), words: buy?.fixedOffer ?? WordSet())
    }

    // MARK: what the buttons do

    private func start(_ next: LotSheet) {
        said = nil
        bid.msg = nil
        declining = false
        sheet = next
    }

    private func take(_ step: AlertPress?) {
        guard let step else { return }
        bid.asked = nil
        switch step {
        case .bid:
            if open, !lot.isAsking, !lot.isBuyOnly, !stolen, wrist.stopped == nil, bid.me?.isSeller != true { start(.bid) }
        case .accept:
            if let o = bid.me?.fixedOffer, fixed(o).open { start(.buy(.fixed(o))) }
            else if let o = bid.me?.priceOffer?.offer, o.status == "countered" { start(.buy(.counter(o))) }
        case .decline:
            declining = true
        case .counter, .write:
            break
        }
    }

    private func no(_ send: () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do {
            try await send()
            said = Say(ok: true, text: wrist.w["declined"])
        } catch {
            said = Say(ok: false, text: await wrist.why(error))
        }
        declining = false
        await changed()
    }

    private func watch() async {
        let on = !watching
        busy = true
        defer { busy = false }
        watched = on
        do {
            try await wrist.api.watch(lot.id, on: on)
            await wrist.load()
        } catch {
            watched = !on
            said = Say(ok: false, text: await wrist.why(error))
        }
    }

    /// They bid, bought or answered: their side of it, the listing, and the first screen's lists.
    private func changed() async {
        await bid.loadMe(wrist.api, signedIn: true)
        await reload()
        await wrist.load()
    }
}

/// An offer waiting for their answer: what it is and until when, and yes or no, the no asked before it's sent.
struct OfferBox: View {
    let title: String
    let line: String
    let until: String
    let accept: String
    let decline: String
    let ask: String
    let yes: String
    let keep: String
    let busy: Bool
    @Binding var declining: Bool
    let go: () -> Void
    let no: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Txt.label).foregroundStyle(Palette.muted)
            Text(line).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(until).font(Txt.small).foregroundStyle(Palette.muted)
            if declining {
                Text(ask).font(Txt.body).foregroundStyle(Palette.ink)
                WideButton(title: yes, kind: .danger) { Task { await no() } }.disabled(busy)
                WideButton(title: keep, kind: .quiet) { declining = false }
            } else {
                WideButton(title: accept, action: go).disabled(busy)
                WideButton(title: decline, kind: .quiet) { declining = true }.disabled(busy)
            }
        }
        .padding(10)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}
