import SwiftUI
import TyrebiterKit

/// The watch app's first screen: where they've been outbid, what's waiting for their answer, what closes next, their own
/// listings and their latest alerts, each a tap away.
struct HomeView: View {
    @Environment(WristModel.self) private var wrist
    @Environment(\.scenePhase) private var phase

    var body: some View {
        @Bindable var wrist = wrist
        NavigationStack(path: $wrist.path) {
            Group {
                if let glance = wrist.glance { BoardList(glance: glance) } else { NothingYet() }
            }
            .navigationTitle("Tyrebiter")
            .navigationDestination(for: WristPlace.self) { place in PlaceView(place: place) }
        }
        // read again each minute while it's looked at, and as soon as it's raised again
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                await wrist.load()
                try? await Task.sleep(for: .seconds(60))
            }
        }
        // and each price as it changes
        .follows(wrist.prices, { wrist.glance?.followed ?? [] }) { wrist.heard($0) }
    }
}

/// Why there's nothing to show: it's on its way, nobody's logged in on the iPhone, or it can't be reached.
struct NothingYet: View {
    @Environment(WristModel.self) private var wrist

    var body: some View {
        let w = wrist.w
        switch wrist.state {
        case .loggedOut: Blank(title: w["logIn"], line: w["logInLine"]) { await wrist.load() }
        case .away: Blank(title: w["away"], line: w["awayLine"]) { await wrist.load() }
        case .offline: Blank(title: w["offline"]) { await wrist.load() }
        case .loading, .ready: Waiting()
        }
    }
}

/// The screen for a place, once it's known who's looking.
struct PlaceView: View {
    @Environment(WristModel.self) private var wrist
    let place: WristPlace

    var body: some View {
        if wrist.glance == nil {
            NothingYet()
        } else {
            switch place {
            // opened at a step from an alert, it's a page of its own: never one that's open with the step skipped
            case let .listing(id, step): LotScreen(id: id, step: step).id(place)
            case let .offer(id, step): OfferScreen(id: id, step: step).id(place)
            case let .question(id): QuestionScreen(id: id)
            case let .chat(id): ChatScreen(id: id)
            case let .alert(notice): AlertScreen(notice: notice)
            }
        }
    }
}

private struct BoardList: View {
    @Environment(WristModel.self) private var wrist
    let glance: Glance

    var body: some View {
        let w = wrist.w
        let board = GlanceBoard(glance, now: wrist.now())
        List {
            if let stop = wrist.stopped { Told(text: stop, kind: .note).listRowBackground(Color.clear).listRowInsets(EdgeInsets()) }
            if board.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(w["nothing"]).font(Txt.title).foregroundStyle(Palette.ink)
                    Text(w["nothingLine"]).font(Txt.small).foregroundStyle(Palette.muted)
                }
                .listRowBackground(Color.clear)
            }
            part(w["outbid"], board.outbid) { i in LotRow(lot: i.lot, state: "outbid") } to: { .listing(id: $0.id) }
            part(w["answer"], board.toAnswer) { AnswerRow(row: $0) } to: { WristPlace($0) }
            part(w["closing"], board.closing) { i in LotRow(lot: i.lot, state: board.state(i)) } to: { .listing(id: $0.id) }
            part(w["latest"], Array(glance.notices.prefix(6))) { AlertRow(notice: $0) } to: { WristPlace($0) }
            if glance.selling.live > 0 { selling }
            if let read = updated { Text(read).font(Txt.small).foregroundStyle(Palette.muted).listRowBackground(Color.clear) }
        }
        .refreshable { await wrist.load() }
    }

    /// One part of the list, each row leading somewhere; nothing at all when it's empty.
    @ViewBuilder
    private func part<Row: Identifiable, Content: View>(_ title: String, _ rows: [Row], @ViewBuilder row: @escaping (Row) -> Content,
                                                       to: @escaping (Row) -> WristPlace) -> some View {
        if !rows.isEmpty {
            Section {
                ForEach(rows) { r in NavigationLink(value: to(r)) { row(r) }.listRowBackground(platter) }
            } header: { head(title) }
        }
    }

    private var platter: some View { RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.panel) }

    private func head(_ title: String) -> some View { Text(title).font(Txt.label).foregroundStyle(Palette.muted).textCase(nil) }

    /// Their own listings: how many are up, and the next to close (the rest of it's on the iPhone).
    private var selling: some View {
        let s = glance.selling
        return Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(Words.fill(wrist.w[s.bidOn > 0 ? "withBids" : "live"], ["n": "\(s.live)", "b": "\(s.bidOn)"])).font(Txt.strong).foregroundStyle(Palette.ink)
                if let next = s.next { LotRow(lot: next, state: "") }
            }
            .listRowBackground(platter)
        } header: { head(wrist.w["selling"]) }
    }

    private var updated: String? {
        wrist.at.map { at in
            let when = Words.ago(ISO8601DateFormatter().string(from: at), now: wrist.now())
            // in the middle of a line: "Updated just now"
            return Words.fill(wrist.w["updated"], ["when": when.prefix(1).lowercased() + when.dropFirst()])
        }
    }
}

/// A listing in a list: its name, its price with how they're going on it, and how long is left.
struct LotRow: View {
    @Environment(WristModel.self) private var wrist
    let lot: CardLot
    /// "outbid", "winning", "watch", or empty for one of their own.
    let state: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(lot.title).font(Txt.strong).foregroundStyle(Palette.ink).lineLimit(2)
            HStack(spacing: 6) {
                Text(lot.isAsking ? lot.askingView(wrist.words.buy).short : Words.money(lot.price)).font(Txt.price).foregroundStyle(Palette.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                switch state {
                case "outbid": Tag(label: wrist.w["outbid"], colour: Palette.berry)
                case "winning": Tag(label: wrist.w["winning"], colour: Palette.mint)
                default: EmptyView()
                }
            }
            Left(ends: Words.instant(lot.endsAt)).font(Txt.small).foregroundStyle(soon ? Palette.urgent : Palette.muted)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    /// Its last hour.
    private var soon: Bool { Words.instant(lot.endsAt).map { $0.timeIntervalSince(wrist.now()) < 3_600 } ?? false }
}

/// Something waiting for their answer: an offer to them, an offer on their listing, a question.
private struct AnswerRow: View {
    @Environment(WristModel.self) private var wrist
    let row: ToAnswer

    var body: some View {
        let said = lines
        VStack(alignment: .leading, spacing: 3) {
            Text(said.0).font(Txt.strong).foregroundStyle(Palette.ink).lineLimit(3)
            Text(said.1).font(Txt.small).foregroundStyle(Palette.muted).lineLimit(3)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    /// What it is, then the listing it's about.
    private var lines: (String, String) {
        let buy = wrist.words.buy
        switch row {
        case let .fixed(i):
            return (FixedOffers.watchLine(i.fixedOffer, zone: wrist.shared.zone(i.lot.state), words: buy?.fixedOffer ?? WordSet()) ?? "", i.lot.title)
        case let .counter(i):
            return (MakeOffer.watchLine(i.priceOffer, zone: wrist.shared.zone(i.lot.state), words: buy?.makeOffer ?? WordSet()) ?? "", i.lot.title)
        case let .offer(o):
            let v = MakeOffer.seller(o.offer, zone: wrist.shared.zone(o.state), words: wrist.words.mine?.offers ?? WordSet())
            return ("\(v.price) · \(v.who)", o.title)
        case let .question(q):
            return (q.question, q.title)
        }
    }
}

/// One of their latest alerts.
private struct AlertRow: View {
    @Environment(WristModel.self) private var wrist
    let notice: Notice

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(notice.title).font(notice.readAt == nil ? Txt.strong : Txt.body).foregroundStyle(Palette.ink).lineLimit(3)
            Text(Words.ago(notice.createdAt, now: wrist.now())).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
