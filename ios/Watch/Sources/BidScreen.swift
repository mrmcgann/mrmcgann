import SwiftUI
import TyrebiterKit

/// A bid from a wrist, in the same two steps as the app: how much, turned with the crown or the two buttons (the kit's
/// WristBid: from the least it can be, a step at a time), then what it'd do and what it could cost, checked before it's
/// placed. Nothing on the way here bids by itself.
struct BidScreen: View {
    @Environment(WristModel.self) private var wrist
    @Environment(\.dismiss) private var dismiss
    let listing: Listing
    let model: BidModel
    let who: String?
    let changed: () async -> Void
    @State private var bid: WristBid
    @State private var page: Page = .amount
    @State private var busy = false

    private enum Page: Equatable { case amount, check, went(Say) }

    init(listing: Listing, model: BidModel, who: String?, changed: @escaping () async -> Void) {
        self.listing = listing
        self.model = model
        self.who = who
        self.changed = changed
        _bid = State(initialValue: WristBid(model.side(who)))
    }

    private var side: BidSide { model.side(who) }

    var body: some View {
        Column {
            switch page {
            case .amount:
                BidAmount(bid: $bid, side: side) {
                    bid.hold()
                    page = .check
                }
            case .check:
                BidCheck(listing: listing, bid: $bid, side: side, price: model.box.shownPrice, first: model.myMax == nil, busy: busy, place: place, back: again)
            case let .went(how):
                // someone else is still in front, so it's asked again from the bid that would beat them
                BidWent(how: how, again: how.ok || model.ended || !side.either ? nil : { again() }) { dismiss() }
            }
        }
        // while they're choosing, the least it can be moves with the bidding
        .onChange(of: side) { _, now in bid.set(now) }
        .privacySensitive()
        .sensoryFeedback(trigger: page) { _, now in
            guard case let .went(how) = now else { return nil }
            return how.ok ? .success : .error
        }
    }

    private func again() {
        bid.back(side)
        page = .amount
    }

    private func place() async {
        busy = true
        defer { busy = false }
        let most = bid.amount, auto = bid.auto
        do {
            let answer = try await wrist.api.bid(listing.lot.id, max: most, auto: auto)
            model.placed(answer, max: most, auto: auto)
            let how = wrist.bidding.done(answer, max: most, auto: auto)
            page = .went(Say(ok: how.ok, text: how.text))
        } catch let f as APIFailure where f.isTerms {
            page = .went(Say(ok: false, text: wrist.w.map("stop")["terms"] ?? f.message))
        } catch let f as APIFailure where f.unanswered {
            page = .went(Say(ok: false, text: f.message))
            // their side of it says whether it's in, once it comes
            if let words = wrist.words.steady, let mine = await wrist.api.sideWhenItComes(listing.lot.id), case .went = page {
                page = .went(mine.myMax == most ? Say(ok: true, text: words.bidIn) : Say(ok: false, text: words.bidOut))
            }
        } catch {
            page = .went(Say(ok: false, text: await wrist.why(error)))
        }
        await changed()
    }
}

/// How much, and whether it's an auto-bid.
struct BidAmount: View {
    @Environment(WristModel.self) private var wrist
    @Binding var bid: WristBid
    /// The auction as it is now, with their side of it.
    let side: BidSide
    let next: () -> Void
    @State private var problem: String?

    var body: some View {
        let words = wrist.bidding.words
        VStack(alignment: .leading, spacing: 10) {
            if let front = wrist.bidding.front(side) { Text(front).font(Txt.small).foregroundStyle(Palette.okInk) }
            AmountDial(label: words[bid.auto ? "amountAuto" : "amount"], amounts: bid.amounts, index: bid.index) { bid.turn(to: $0) }
            WideButton(title: wrist.w["next"]) {
                problem = wrist.bidding.problem(side, amount: bid.amount, auto: bid.auto)
                if problem == nil { next() }
            }
            if let problem { Told(text: problem) }
            if side.either {
                Toggle(isOn: Binding(get: { bid.auto }, set: { bid.pick(auto: $0) })) {
                    Text(words["auto"]).font(Txt.strong).foregroundStyle(Palette.ink)
                }
                .tint(Palette.blueFill)
            }
            Text(wrist.bidding.hint(side, auto: bid.auto)).font(Txt.small).foregroundStyle(Palette.muted)
        }
    }
}

/// What it'd do and what it could cost, before it's placed: held as they read it, whatever anyone else bids.
struct BidCheck: View {
    @Environment(WristModel.self) private var wrist
    let listing: Listing
    @Binding var bid: WristBid
    let side: BidSide
    /// The price now.
    let price: Double
    /// Their first bid on it: they say they've read the listing, and where the rest of it is.
    let first: Bool
    let busy: Bool
    let place: () async -> Void
    let back: () -> Void
    @State private var read = false
    @State private var sure = false

    var body: some View {
        let w = wrist.words.buy?.confirm ?? WordSet()
        let c = wrist.bidding.check(bid.side, name: listing.lot.title, amount: bid.amount, auto: bid.auto)
        // bidding's gone past it since
        let late = !busy && wrist.bidding.problem(side, amount: bid.amount, auto: bid.auto) != nil
        VStack(alignment: .leading, spacing: 10) {
            Text(c.title).font(Txt.title).foregroundStyle(Palette.ink)
            Text(c.lead).font(Txt.body).foregroundStyle(Palette.ink2)
            Text(w["binding"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Total(label: c.pay, amount: Words.money(bid.amount))
            Text(w["payNote"]).font(Txt.small).foregroundStyle(Palette.muted)
            if let spare = c.spare { instead(spare) }
            if let line = c.sure { Tick(on: $sure, text: line, urgent: true) }
            if first {
                Text(wrist.w["readLine"]).font(Txt.small).foregroundStyle(Palette.muted)
                Tick(on: $read, text: w.list("ack").joined())
            }
            Text("\(wrist.words.buy?.rightsLine(listing.trade.sellerType) ?? "").").font(Txt.small).foregroundStyle(Palette.muted)
            if late { Told(text: Words.fill(wrist.w["changed"], ["price": Words.money(price)])) }
            WideButton(title: busy ? wrist.w["sending"] : c.go) { Task { await place() } }
                .disabled(busy || late || (first && !read) || (c.sure != nil && !sure))
            WideButton(title: wrist.w["back"], kind: .quiet, action: back).disabled(busy)
        }
    }

    /// A plain bid above the next one, made an auto-bid instead.
    private func instead(_ line: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(line).font(Txt.small).foregroundStyle(Palette.ink)
            WideButton(title: wrist.bidding.words["makeAuto"], kind: .quiet) {
                bid.back(side)
                bid.pick(auto: true)
                bid.hold()
                sure = false
            }
        }
        .padding(10)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// How it went: in front or not, and another go at it.
struct BidWent: View {
    @Environment(WristModel.self) private var wrist
    let how: Say
    var again: (() -> Void)?
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Told(text: how.text, kind: how.ok ? .done : .problem)
            if let again { WideButton(title: wrist.words.acts?.of(.again).first?.label ?? wrist.w["back"], action: again) }
            WideButton(title: wrist.w["done"], kind: again == nil ? .blue : .quiet, action: done)
        }
    }
}

/// An amount turned with the crown, or a step at a time with the two buttons (held, they keep going).
struct AmountDial: View {
    @Environment(WristModel.self) private var wrist
    let label: String
    let amounts: [Double]
    let index: Int
    let turn: (Int) -> Void
    @State private var crown = 0.0
    @FocusState private var turning: Bool

    private var last: Int { max(amounts.count - 1, 0) }
    private var amount: String { amounts.indices.contains(index) ? Words.money(amounts[index]) : "" }

    var body: some View {
        VStack(spacing: 4) {
            Text(label).font(Txt.small).foregroundStyle(Palette.muted)
            Text(amount).font(Txt.big).monospacedDigit().foregroundStyle(Palette.ink)
                .lineLimit(1).minimumScaleFactor(0.5)
                .contentTransition(.numericText())
                .frame(maxWidth: .infinity)
                .padding(.vertical, 2)
                .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(turning ? Palette.blue : Palette.line, lineWidth: 2) }
                .focusable(last > 0)
                .focused($turning)
                .digitalCrownRotation($crown, from: 0, through: Double(max(last, 1)), by: 1, sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
            HStack(spacing: 8) {
                step("minus", wrist.w["less"], to: index - 1)
                step("plus", wrist.w["more"], to: index + 1)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(amount)
        .accessibilityHint(wrist.w["turn"])
        .accessibilityAdjustableAction { way in
            switch way {
            case .increment: turn(index + 1)
            case .decrement: turn(index - 1)
            @unknown default: break
            }
        }
        .onAppear {
            crown = Double(index)
            turning = true
        }
        .onChange(of: crown) { _, now in turn(Int(now.rounded())) }
        // moved by a button, or by the bidding: the crown goes on from there
        .onChange(of: index) { _, now in if Int(crown.rounded()) != now { crown = Double(now) } }
    }

    private func step(_ symbol: String, _ name: String, to next: Int) -> some View {
        Button { turn(next) } label: { Image(systemName: symbol).font(Txt.title).frame(maxWidth: .infinity) }
            .buttonStyle(.bordered)
            .buttonRepeatBehavior(.enabled)
            .disabled(next < 0 || next > last)
            .accessibilityLabel(name)
    }
}

/// What it comes to: the words, and the amount.
struct Total: View {
    let label: String
    let amount: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 6) { words; Spacer(minLength: 4); figure }
            VStack(alignment: .leading, spacing: 0) { words; figure }
        }
        .foregroundStyle(Palette.ink)
        .accessibilityElement(children: .combine)
    }

    private var words: some View { Text(label).font(Txt.small) }
    private var figure: some View { Text(amount).font(Txt.price) }
}

/// A tick before something's done: the whole of it is pressed.
struct Tick: View {
    @Binding var on: Bool
    let text: String
    var urgent = false

    var body: some View {
        Button { on.toggle() } label: {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(Txt.title).foregroundStyle(on ? Palette.blue : Palette.muted)
                Text(text).font(Txt.small).foregroundStyle(urgent ? Palette.badInk : Palette.ink).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(10)
            .background(urgent ? Palette.badBg : Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation { Toggle(isOn: $on) { Text(text) } }
    }
}
