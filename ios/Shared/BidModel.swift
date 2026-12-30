import Foundation
import Observation
import SwiftUI
import TyrebiterKit

// A listing's bidding as it's shown on a screen: the iPhone and iPad's (BidPanel.swift) and the watch's (LotScreen.swift).

/// A line under the bid box: done (green) or a problem (red).
struct Say: Equatable {
    let ok: Bool
    let text: String
}

/// What opens over a listing while bidding: confirming a bid, Buy Now, what's left before bidding, the new Terms.
enum BidSheet: Identifiable, Equatable {
    case confirm, buyNow(Double), gate, terms

    var id: String {
        switch self {
        case .confirm: "confirm"
        case let .buyNow(price): "buy\(price)"
        case .gate: "gate"
        case .terms: "terms"
        }
    }
}

/// A listing's bidding, kept current (the website's bid panel): the price and time left from the edge's one-second copy,
/// asked every few seconds and faster near the close, never from an older copy; the member's own side of it; the bids.
@MainActor
@Observable
final class BidModel {
    let lotId: Int64
    var box: BidBox
    var history: [BidRow]
    /// The member's own side of it (nil: signed out, or not asked yet).
    var me: LotMe? = nil
    var now: Date
    /// The amount they're putting in, and whether it's an auto-bid (migration 154).
    var draft = BidDraft()
    var offerAmount = ""
    var msg: Say? = nil
    var busy = false
    var sheet: BidSheet? = nil
    var withdrawing = false
    var offerAsk = false
    /// Whether this member leads, from their own bid's answer, until the next copy from the edge.
    var leaderIsMe: Bool? = nil
    /// The most the member's bid (or will: an auto-bid): from their side of it, then from their own bids.
    var myMax: Double? = nil
    var myAuto = false
    /// A step of it an alert's button asked for (migration 174): held till the price and their side of it are read, then asked
    /// for once, of the box it's in (which takes it).
    var asked: AlertPress? = nil
    private var wanted: AlertPress?
    /// Which unanswered bid is being looked for, by its turn.
    private var looking = 0
    /// Whether the bids are read again as they come in (the watch doesn't show them).
    private let bids: Bool
    private var lastCount: Int

    init(_ listing: Listing, now: Date, step: AlertPress? = nil, bids: Bool = true) {
        lotId = listing.lot.id
        box = BidBox(live: LiveState(listing.lot, listing.trade), startPrice: listing.lot.startPrice ?? 0)
        history = listing.history
        lastCount = listing.lot.bidCount
        self.now = now
        self.bids = bids
        wanted = step
        suggestOffer()
    }

    /// The step an alert's button is for, once everything it goes by is current: a bid's checked at the price now. The box
    /// it's in takes it there and then, or nobody does (it's closed since, or they're in front again).
    func ask(_ api: TyrebiterAPI) async {
        guard let step = wanted else { return }
        wanted = nil
        await sync(api)
        asked = step
        try? await Task.sleep(for: .seconds(1))
        asked = nil
    }

    /// The auction as it is now, with this member's side of it.
    func side(_ userId: String?) -> BidSide { box.side(leading: leading(userId), max: myMax, auto: myAuto) }
    var ended: Bool { box.ended(now: now) }

    func leading(_ userId: String?) -> Bool { leaderIsMe ?? box.leading(userId: userId) }
    func mine(_ userId: String?) -> Bool { box.mine(userId: userId, invoiceId: me?.invoiceId) }

    static func digits(_ s: String) -> Double { BidDraft.digits(s) }

    /// The listing read again (it closed, or changed): its parts, never from an older copy.
    func seed(_ listing: Listing) {
        box.apply(LiveState(listing.lot, listing.trade), now: now)
        if !listing.history.isEmpty { history = listing.history }
        suggestOffer()
    }

    /// An offer (once it closes below its reserve) starts a step above their last, or the bid.
    private func suggestOffer() {
        if offerAmount.isEmpty {
            let base = me?.lastOffer?.amount ?? box.live.currentBid
            offerAmount = Words.plain(base + Words.bidIncrement(base))
        }
    }

    /// Every few seconds while it's on screen (faster in the last two minutes), then every 30 seconds once it's closed.
    func run(_ api: TyrebiterAPI, clock: @escaping @Sendable () -> Date) async {
        while !Task.isCancelled {
            await sync(api)
            now = clock()
            let left = box.endsAt.map { $0.timeIntervalSince(clock()) } ?? .infinity
            let wait: Double = box.live.status == "live" ? (left < 120 ? 2 : 5) : 30
            try? await Task.sleep(for: .seconds(wait))
        }
    }

    /// The listing's changing parts from the edge (it keeps them a second).
    func sync(_ api: TyrebiterAPI) async {
        guard let next = try? await api.live(lotId) else { return }
        // a copy from before their bid doesn't say who leads now
        if !box.older(next) { leaderIsMe = nil }
        box.apply(next, now: Date())
        await counted(api)
    }

    /// The bids again when the count changes (the edge keeps them two seconds).
    private func counted(_ api: TyrebiterAPI) async {
        guard bids, box.live.bidCount != lastCount else { return }
        lastCount = box.live.bidCount
        try? await Task.sleep(for: .milliseconds(600))
        if let rows = try? await api.history(lotId) { history = rows }
    }

    /// The member's own side of it: their bid or auto-bid, watch, questions and purchase (signed in only).
    func loadMe(_ api: TyrebiterAPI, signedIn: Bool) async {
        guard signedIn else {
            me = nil
            myMax = nil
            myAuto = false
            return
        }
        do {
            let state = try await api.lotState(lotId)
            me = state
            myMax = state?.myMax
            myAuto = state?.myAuto ?? false
            suggestOffer()
        } catch {
            // offline for a moment: the page works without it
        }
    }

    /// A bid nobody answered: their side of the listing is asked for until it comes, and says whether it's in.
    func find(_ api: TyrebiterAPI, max: Double, words: SteadyWords?) {
        looking += 1
        let mine = looking
        Task {
            guard let state = await api.sideWhenItComes(lotId), mine == looking else { return }
            let isIn = state.myMax == max
            me = state
            myMax = state.myMax
            myAuto = state.myAuto
            if isIn { draft = BidDraft() }
            if let words { msg = Say(ok: isIn, text: isIn ? words.bidIn : words.bidOut) }
            await sync(api)
        }
    }

    /// They're on to another one, so the last one's end isn't said over it.
    func stopLooking() { looking += 1 }

    /// A bid went in: the listing exactly as it left it, and who leads, straight away.
    func placed(_ answer: BidAnswer, max: Double, auto: Bool) {
        myMax = max
        myAuto = auto
        if let live = answer.live { box.apply(live, now: Date()) }
        leaderIsMe = answer.leading
        draft = BidDraft()
    }

    /// Their bid came off: the listing as that left it.
    func withdrawn(_ live: LiveState?) {
        myMax = nil
        myAuto = false
        if let live { box.apply(live, now: Date()) }
        leaderIsMe = false
        withdrawing = false
    }
}
