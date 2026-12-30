import Accessibility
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

/// A listing's bidding, as it is now (the website's bid panel): told of each bid as it's made (LivePrices), never from an older
/// copy, and closed on the second by our clock; the member's own side of it; the bids.
@MainActor
@Observable
final class BidModel {
    let lotId: Int64
    private(set) var box: BidBox
    private(set) var history: [BidRow]
    /// The member's own side of it (nil: signed out, or not asked yet).
    var me: LotMe? = nil
    /// Not open any more: closed, or past its close by our clock.
    private(set) var ended: Bool
    /// Goes up each time the price moves, to light it up.
    private(set) var moves = 0
    /// The amount they're putting in, and whether it's an auto-bid (migration 154).
    var draft = BidDraft()
    var offerAmount = ""
    var msg: Say? = nil
    var busy = false
    var sheet: BidSheet? = nil
    var withdrawing = false
    var offerAsk = false
    /// The made-up name their own bids go by on it: from their side of it, or from their own bid's answer.
    private(set) var mask: String? = nil
    /// The most the member's bid (or will: an auto-bid): from their side of it, then from their own bids.
    var myMax: Double? = nil
    var myAuto = false
    /// A step of it an alert's button asked for (migration 174): held till the price and their side of it are read, then asked
    /// for once, of the box it's in (which takes it).
    var asked: AlertPress? = nil
    private var wanted: AlertPress?
    /// Which unanswered bid is being looked for, by its turn.
    private var looking = 0
    /// Whether the bids come with it (the watch doesn't show them).
    private let bids: Bool
    private let method: String?
    /// The most of theirs seen that this screen didn't place.
    @ObservationIgnored private var elsewhere = 0.0
    @ObservationIgnored private var saying: Task<Void, Never>?
    @ObservationIgnored private var saidAt = ContinuousClock.now - .seconds(60)
    /// What VoiceOver says as bids come in: made by the screen, which has the words.
    @ObservationIgnored var spoken: (@MainActor (LiveState) -> String)?

    init(_ listing: Listing, now: Date, step: AlertPress? = nil, bids: Bool = true) {
        lotId = listing.lot.id
        method = listing.lot.method
        let box = BidBox(live: LiveState(listing.lot, listing.trade), startPrice: listing.lot.startPrice ?? 0)
        self.box = box
        history = listing.history
        ended = box.ended(now: now)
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
    var side: BidSide { box.side(leading: leading, max: myMax, auto: myAuto) }
    /// Whether they're in front, and whether it went to them.
    var leading: Bool { box.leading(mask: mask) }
    var mine: Bool { box.mine(mask: mask, invoiceId: me?.invoiceId) }

    static func digits(_ s: String) -> Double { BidDraft.digits(s) }

    /// The listing read again (it closed, or changed): its parts, never from an older copy.
    func seed(_ listing: Listing, now: Date) {
        box.apply(LiveState(listing.lot, listing.trade))
        if !listing.history.isEmpty, listing.lot.rev >= box.live.rev { history = listing.history }
        check(now)
        suggestOffer()
    }

    /// An offer (once it closes below its reserve) starts a step above their last, or the bid.
    private func suggestOffer() {
        if offerAmount.isEmpty {
            let base = me?.lastOffer?.amount ?? box.live.currentBid
            offerAmount = Words.plain(base + Words.bidIncrement(base))
        }
    }

    /// While it's looked at: told of each bid as it's made, and closed on the second it closes. Until its task is cancelled.
    func run(_ prices: LivePrices?, _ api: TyrebiterAPI, clock: @escaping @Sendable () -> Date) async {
        async let closing: Void = keepTime(clock)
        await prices?.follow(own: true, bids: bids, lots: { [Followed(id: lotId, rev: box.live.rev, status: box.live.status, method: method, endsAt: box.endsAt)] },
                             news: { docs in for d in docs { heard(d, api, now: clock()) } })
        await closing
    }

    /// Looked at each second (a late bid moves its close), and exactly as it closes.
    private func keepTime(_ clock: @escaping @Sendable () -> Date) async {
        while !Task.isCancelled {
            let now = clock()
            check(now)
            let left = box.endsAt.map { $0.timeIntervalSince(now) } ?? 1
            try? await Task.sleep(for: .seconds(left > 0 ? min(left, 1) : 1))
        }
    }

    private func check(_ now: Date) {
        let over = box.ended(now: now)
        if over != ended { ended = over }
    }

    /// News of it: never a copy from before the one shown, which would take the price back, or who leads.
    private func heard(_ next: LiveState, _ api: TyrebiterAPI?, now: Date) {
        guard next.id == lotId, !box.older(next) else { return }
        let was = box.live
        box.apply(next)
        check(now)
        if next.currentBid != was.currentBid { moves += 1 }
        if bids, let last = next.bids { history = LiveRules.bidsNow(last, had: history) }
        // they've bid from somewhere else (their watch, with this open on their iPad): their side of it is asked for again, once
        let top = LiveRules.theirs(next.bids, mask: mask)
        if let api, !busy, top > Swift.max(myMax ?? 0, elsewhere) {
            elsewhere = top
            Task { await loadMe(api, signedIn: true) }
        }
        if next.status == "live", next.bidCount != was.bidCount { say() }
    }

    /// The price as it is now, for who can't see it move: soon, and not over itself.
    private func say() {
        saying?.cancel()
        saying = Task {
            let since = ContinuousClock.now - saidAt
            try? await Task.sleep(for: Swift.max(.milliseconds(300), .seconds(10) - since))
            guard !Task.isCancelled, !ended, let words = spoken?(box.live), !words.isEmpty else { return }
            saidAt = .now
            AccessibilityNotification.Announcement(words).post()
        }
    }

    /// The listing as it is now, asked for: before a step that goes by its price, or after it's been refused.
    func sync(_ api: TyrebiterAPI) async {
        guard let next = try? await api.live(lotId) else { return }
        heard(next, api, now: api.clock.now)
    }

    /// The member's own side of it: their bid or auto-bid, watch, questions and purchase (signed in only).
    func loadMe(_ api: TyrebiterAPI, signedIn: Bool) async {
        guard signedIn else {
            me = nil
            mask = nil
            myMax = nil
            myAuto = false
            return
        }
        do {
            let state = try await api.lotState(lotId)
            me = state
            mask = state?.mask ?? mask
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
            mask = state.mask ?? mask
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
    func placed(_ answer: BidAnswer, max: Double, auto: Bool, now: Date) {
        myMax = max
        myAuto = auto
        mask = answer.mask ?? mask
        if let live = answer.live { heard(live, nil, now: now) }
        draft = BidDraft()
    }

    /// Their bid came off: the listing as that left it.
    func withdrawn(_ live: LiveState?, now: Date) {
        myMax = nil
        myAuto = false
        elsewhere = 0
        if let live { heard(live, nil, now: now) }
        withdrawing = false
    }
}
