import SwiftUI
import TyrebiterKit

@MainActor
@Observable
final class WatchlistModel {
    var data: Watchlist?
    var failed = false

    func load(_ api: TyrebiterAPI, _ member: MemberSession) async {
        do {
            data = try await api.watchlist()
            failed = false
        } catch {
            if data == nil { failed = true }
            _ = member.words(error)
        }
    }

    /// News of what's on the list. True when one they've bid on has closed.
    func heard(_ docs: [LiveState]) -> Bool {
        var closed = false
        for d in docs { update(d.id) { closed = $0.apply(d) || closed } }
        return closed
    }

    /// Off the list on screen straight away (and back if the API says no).
    func remove(_ id: Int64) -> WatchItem? {
        guard let i = data?.items.firstIndex(where: { $0.id == id }) else { return nil }
        let item = data?.items[i]
        // one they've bid on, or have an offer on that's still going (migration 150), stays
        if item?.myMax == nil && item?.priceOffer == nil { data?.items.remove(at: i) } else { data?.items[i].watched = false }
        return item
    }

    func put(back item: WatchItem) {
        if let i = data?.items.firstIndex(where: { $0.id == item.id }) { data?.items[i] = item } else { data?.items.insert(item, at: 0) }
    }

    func update(_ id: Int64, _ change: (inout WatchItem) -> Void) {
        guard let i = data?.items.firstIndex(where: { $0.id == id }) else { return }
        if var item = data?.items[i] {
            change(&item)
            data?.items[i] = item
        }
    }
}

/// Watchlists, the reference site's way: the watchlist (what they watch and everything they've bid on, with each listing's state,
/// its reminder and a private note), their saved searches (how many listings are new on each) and their favourite sellers.
struct WatchlistsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @State private var model = WatchlistModel()
    @State private var part = 0
    @State private var tab = "all"
    @State private var sort = "ending"
    @State private var toast: String?
    @State private var undo: WatchItem?
    @State private var noting: WatchItem?
    @State private var bidding: WatchItem?

    private var words: WatchWords? { app.words.watch }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                WholeWords("Watchlists.", .d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                // (iOS keeps the words on its own switch small, whatever size somebody's are)
                if big {
                    ChipWrap(choices: [(0, "Watchlist"), (1, "Searches"), (2, "Sellers")], selected: part) { part = $0 }
                } else {
                    Picker("Show", selection: $part) {
                        Text("Watchlist").tag(0)
                        Text("Searches").tag(1)
                        Text("Sellers").tag(2)
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: Spread.form.rawValue)
                }
                if let data = model.data {
                    switch part {
                    case 1: searches(data.searches)
                    case 2: sellers(data.sellers)
                    default: watchlist(data)
                    }
                } else if model.failed {
                    CantReach { Task { await model.load(app.api, member) } }
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .toolbar(.hidden, for: .navigationBar)
        .overlay(alignment: .bottom) { toastView }
        .refreshing { await model.load(app.api, member) }
        .task { await model.load(app.api, member) }
        // back in the app: what's new on their saved searches has moved on, and what's closed
        .onReturn { await model.load(app.api, member) }
        // each price as it changes; once one they've bid on closes, what they've bought or can do next is read with the rest
        .follows(app.prices, { model.data?.items.map(\.lot.followed) ?? [] }) { docs in
            if model.heard(docs) { Task { await model.load(app.api, member) } }
        }
        .task { await app.loadAds() }
        .sheet(item: $noting) { item in
            NoteSheet(item: item) { text in model.update(item.id) { $0.note = text.isEmpty ? nil : text } }
        }
        .sheet(item: $bidding) { item in
            // (as it is now: its price moves while they're choosing)
            QuickBidSheet(item: model.data?.items.first { $0.id == item.id } ?? item) { answer, max, auto in
                bidding = nil
                placed(item, answer, max, auto)
            } terms: {
                // the current Terms need accepting first: the listing asks for that
                bidding = nil
                nav.push(.listing(id: item.id))
            } found: {
                // it was never answered, and it's in after all
                if bidding?.id == item.id { bidding = nil }
                say("\(item.lot.title): \(app.words.steady?.bidIn ?? "")")
                Task { await model.load(app.api, member) }
            } close: { bidding = nil }
        }
    }

    /// A bid from the watchlist went in: the listing as it left it, straight away; then the list and counts again.
    private func placed(_ item: WatchItem, _ answer: BidAnswer, _ max: Double, _ auto: Bool) {
        model.update(item.id) { x in
            x.myMax = max
            x.myAuto = auto
            x.mask = answer.mask ?? x.mask
            if let live = answer.live { x.apply(live) }
        }
        say("\(item.lot.title): \(app.bidding.done(answer, max: max, auto: auto).text)")
        Task {
            await member.load()
            await model.load(app.api, member)
        }
    }

    // MARK: the watchlist

    @ViewBuilder
    private func watchlist(_ data: Watchlist) -> some View {
        let board = WatchBoard(items: data.items, now: app.now())
        let counts = board.counts
        Text(board.summary).font(Txt.muted).foregroundStyle(Palette.muted)
        if tab == "all" && !board.outbid.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                WholeWords(Words.outbidOn(board.outbid.count), .title).foregroundStyle(Palette.brightInk)
                ForEach(board.outbid.prefix(3)) { i in
                    NavigationLink(value: Route.listing(id: i.id)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(i.lot.title).font(Txt.strong).foregroundStyle(Palette.brightInk).lines(1)
                            Beside(gap: 4, under: 0) {
                                Text("Now \(Words.money(i.lot.currentBid)) · \(app.bidding.yours(i.myMax ?? 0, auto: i.myAuto)) ·")
                                Countdown(endsAt: i.lot.endsAt)
                            }
                            .font(Txt.small).foregroundStyle(Palette.brightInk)
                        }
                    }
                    .buttonStyle(PressStyle())
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .filled(Palette.berry, radius: Metrics.soft)
        }
        ChipRow(choices: (words?.tabs ?? []).map { (value: $0.value, label: "\($0.label) \(counts[$0.value] ?? 0)") }, selected: tab, edges: true) { tab = $0 }
        HStack {
            Apart()
            Menu {
                ForEach(words?.sorts ?? [], id: \.value) { s in
                    Button(s.label) { sort = s.value }
                }
            } label: {
                HStack(spacing: 4) {
                    Text("Sort: \(words?.sorts.first { $0.value == sort }?.label ?? "")").font(Txt.label).multilineTextAlignment(.leading)
                    Glyph(ico: .filter, size: 16)
                }
                .foregroundStyle(Palette.blue).frame(minHeight: 40).contentShape(Rectangle())
            }
        }
        let live = board.live(tab, sort: sort)
        let finished = board.finished(tab, sort: sort)
        if live.isEmpty && finished.isEmpty {
            if tab == "all" {
                EmptyBox(title: words?.empty.first ?? "", sub: words?.empty.dropFirst().first ?? "") {
                    PillButton(title: "Browse listings") { nav.tab = .discover }
                }
            } else {
                EmptyBox(title: "Nothing here right now.", sub: "Try another tab.")
            }
        }
        CardGrid(min: 320) {
            ForEach(live + finished) { i in
                WatchCard(item: i, board: board, toast: { say($0) }) { remove(i) } note: { noting = i } bid: { bidding = i }
                    .environment(model)
            }
        }
        // the watchlist spot, under the listings they're following, as the website has it (migration 121)
        AdSpotView(spot: "watch")
    }

    private func remove(_ i: WatchItem) {
        guard let item = model.remove(i.id) else { return }
        member.unwatched(i.id)
        Task {
            do {
                try await app.api.watch(i.id, on: false)
                undo = item
                say(Words.removed(item.lot.title))
            } catch {
                model.put(back: item)
                say(words?.failed ?? member.words(error))
            }
        }
    }

    private func putBack() {
        guard let item = undo else { return }
        undo = nil
        model.put(back: item)
        Task {
            if await member.toggleWatch(item.id) == nil { say(words?.back ?? "") }
        }
    }

    private func say(_ text: String) {
        toast = text
        Task {
            try? await Task.sleep(for: .seconds(5))
            if toast == text {
                toast = nil
                undo = nil
            }
        }
    }

    @ViewBuilder
    private var toastView: some View {
        if let toast {
            HStack(spacing: 12) {
                Text(toast).font(Txt.label).foregroundStyle(.white).lines(2)
                Spacer(minLength: 8)
                if undo != nil { Button("Undo") { putBack() }.font(Txt.strong).foregroundStyle(Palette.sun).buttonStyle(LinkStyle()) }
            }
            .padding(16)
            .filled(Palette.night, radius: 18)
            .frame(maxWidth: Layouts.sheet)
            .padding(.horizontal, Metrics.gutter)
            .padding(.bottom, 12)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    // MARK: saved searches

    private func searches(_ list: [SavedSearch]) -> some View {
        SavedSearchList(list: list) { s in
            Task {
                do {
                    try await app.api.deleteSearch(s.id)
                    TyrebiterShortcuts.updateAppShortcutParameters()
                    model.data?.searches.removeAll { $0.id == s.id }
                } catch {
                    say(member.words(error))
                }
            }
        }
    }

    // MARK: favourite sellers

    @ViewBuilder
    private func sellers(_ list: [FavouriteSeller]) -> some View {
        Text(app.words.remind?.favouriteHint ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        if list.isEmpty {
            EmptyBox(title: "No favourite sellers.", sub: words?.sellersEmpty ?? "")
        }
        ForEach(list) { s in
            Beside(gap: 12) {
                NavigationLink(value: Route.member(name: s.name)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.name).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text(Words.feedbackLine(s.summary)).font(Txt.small).foregroundStyle(Palette.muted)
                        Text("\(Words.count(s.live)) listed now").font(Txt.small).foregroundStyle(Palette.muted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(PressStyle())
                Button {
                    Task {
                        do {
                            try await app.api.favourite(s.name, on: false)
                            model.data?.sellers.removeAll { $0.name == s.name }
                        } catch {
                            say(member.words(error))
                        }
                    }
                } label: { Text("Remove").font(Txt.label).foregroundStyle(Palette.blue) }
                .buttonStyle(LinkStyle())
            }
            .padding(.vertical, 8)
            .overlay(alignment: .bottom) { Divider() }
        }
    }
}

/// A listing on the watchlist: its picture, where it stands for this member, the price and time left (or its result),
/// its reminder, their private note, and taking it off the list.
struct WatchCard: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(WatchlistModel.self) private var model
    let item: WatchItem
    let board: WatchBoard
    let toast: (String) -> Void
    let remove: () -> Void
    let note: () -> Void
    let bid: () -> Void

    /// Bidding without leaving the watchlist: signed in, set up, the current Terms accepted, and not their own listing.
    private var canBid: Bool {
        guard let me = member.me, me.user != nil else { return false }
        return me.missing.isEmpty && me.profile?.termsCurrent != false && !item.isSeller
    }

    var body: some View {
        let state = board.state(item)
        let live = board.isLive(item)
        let lot = item.lot
        VStack(alignment: .leading, spacing: 10) {
            NavigationLink(value: Route.listing(id: item.id)) {
                Beside(.top, gap: 14, under: 10) {
                    Stage(lot: lot, artWidth: 0.85)
                        .frame(width: 112, height: 84)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    VStack(alignment: .leading, spacing: 4) {
                        TagView(label: state.t, colour: Palette.tone(state.tone), ink: Palette.onTone(state.tone))
                            .overlay(PillShape(corner: 16).stroke(state.tone == "#FFFFFF" ? Palette.line : Color.clear, lineWidth: 1))
                        Text(lot.title).font(Txt.strong).foregroundStyle(Palette.ink).lines(2).multilineTextAlignment(.leading)
                        if live && lot.isAsking {
                            // an asking price (migration 64): its price, and how long it's listed
                            let w = app.words.buy?.asking ?? WordSet()
                            let ask = lot.askingView(app.words.buy)
                            Text(ask.price).font(Txt.price).foregroundStyle(Palette.ink)
                            // plus GST, the full price is under it, drawn the same (migration 164)
                            if let full = ask.full {
                                Beside(.firstTextBaseline, gap: 6, under: 0) {
                                    Text(full).font(Txt.price).foregroundStyle(Palette.ink)
                                    Text(app.words.buy?.priceWays["includingLabel"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                                }
                            }
                            if !ask.onApplication { Text(lot.nearOffer ? "\(w["label"]), \(w["nearOffer"])" : w["label"]).font(Txt.small).foregroundStyle(Palette.muted) }
                            Text("Listed until \(Words.dateTime(lot.endsAt))").font(Txt.small).foregroundStyle(Palette.muted)
                        } else if live && lot.isBuyOnly {
                            // Buy Now only (migration 89): its price each, how many are left, and when it closes
                            Text(Words.money(lot.price)).font(Txt.price).foregroundStyle(Palette.ink)
                            Text(lot.priceLabel).font(Txt.small).foregroundStyle(Palette.muted)
                            HStack(spacing: 4) {
                                Glyph(ico: .clock, size: 14)
                                Countdown(endsAt: lot.endsAt)
                            }
                            .font(Txt.small)
                            .foregroundStyle(Palette.muted)
                        } else if live {
                            Beside(gap: 6, under: 0) {
                                Text(Words.money(lot.price)).font(Txt.price).foregroundStyle(Palette.ink)
                                if let max = item.myMax { Text(app.bidding.yours(max, auto: item.myAuto)).font(Txt.small).foregroundStyle(Palette.muted) }
                            }
                            HStack(spacing: 4) {
                                Glyph(ico: .clock, size: 14)
                                Countdown(endsAt: lot.endsAt)
                            }
                            .font(Txt.small)
                            .foregroundStyle(Words.instant(lot.endsAt).map { $0.timeIntervalSince(app.now()) < 3_600 } ?? false ? Palette.urgent : Palette.muted)
                        } else {
                            Text(board.result(item)).font(Txt.small).foregroundStyle(Palette.muted)
                            // a seller's Fixed Price Offer still open to them (migration 131)
                            if let line = FixedOffers.watchLine(item.fixedOffer, zone: app.shared.zone(item.fixedOffer?.state ?? lot.state),
                                                                words: app.words.buy?.fixedOffer ?? WordSet()) {
                                Text(line).font(Txt.label).foregroundStyle(Palette.blue).accessibilityIdentifier("watch-fixed-offer")
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .buttonStyle(PressStyle())
            // their offer waiting on its seller, or a counter-offer waiting on them (migration 150)
            if let line = MakeOffer.watchLine(item.priceOffer, zone: app.shared.zone(lot.state), words: app.words.buy?.makeOffer ?? WordSet()) {
                NavigationLink(value: Route.listing(id: item.id)) {
                    Text(line).font(Txt.label).foregroundStyle(Palette.blue).multilineTextAlignment(.leading)
                }
                .buttonStyle(LinkStyle())
                .accessibilityIdentifier("watch-price-offer")
            }
            if live && !lot.isAsking && !lot.isBuyOnly {
                let tag = Words.reserveTag(hasReserve: lot.hasReserve, reserveMet: lot.reserveMet)
                TagView(label: tag.t, colour: Palette.tone(tag.tone))
            }
            if live {
                actions(state)
            } else {
                finishedActions(state)
            }
            if item.watched && live && !lot.isAsking { reminder }
            Ends(gap: 16, under: 12) {
                if item.watched {
                    Button(action: note) {
                        Label { Text(item.note == nil ? (app.words.watch?.noteAdd ?? "") : "Edit note").font(Txt.label) } icon: { Glyph(ico: .doc, size: 16) }
                    }
                    .foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            } second: {
                if item.watched {
                    Button(action: remove) {
                        Label { Text("Remove").font(Txt.label) } icon: { Glyph(ico: .heartOn, size: 16) }
                    }
                    .foregroundStyle(Palette.muted).buttonStyle(LinkStyle())
                }
            }
            .buttonStyle(PressStyle())
            if let text = item.note, item.watched {
                Text(text).font(Txt.small).foregroundStyle(Palette.ink2)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .filled(Palette.sunFaint, radius: 12)
            }
        }
        .padding(14)
        .filled(Palette.bg, radius: Metrics.soft)
        .overlay(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    /// A live listing's button: bid (from here), set or change an auto-bid while winning, or open it to bid there.
    @ViewBuilder
    private func actions(_ state: (k: String, t: String, tone: String)) -> some View {
        if item.isSeller {
            Text("Your listing").font(Txt.small).foregroundStyle(Palette.muted)
        } else if item.lot.isAsking {
            NavigationLink(value: Route.listing(id: item.id)) {
                Text(app.words.buy?.asking["contact"] ?? "").font(Txt.strong).foregroundStyle(.white).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 44)
                    .background(Palette.blueFill, in: PillShape())
            }
            .buttonStyle(PressStyle())
        } else if item.lot.isBuyOnly {
            // bought on the listing, as many as they want (migration 89)
            if item.lot.left > 0 {
                NavigationLink(value: Route.listing(id: item.id)) {
                    Text(app.words.buy?.buyOnly["buy"] ?? "").font(Txt.strong).foregroundStyle(.white).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 44)
                        .background(Palette.blueFill, in: PillShape())
                }
                .buttonStyle(PressStyle())
            }
        } else if !canBid {
            NavigationLink(value: Route.listing(id: item.id)) {
                Text("Place bid").font(Txt.strong).foregroundStyle(.white).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 44).background(Palette.blueFill, in: PillShape())
            }
            .buttonStyle(PressStyle())
        } else if state.k == "winning" {
            PillButton(title: app.bidding.button(item.side, auto: true), kind: .white, height: 44, action: bid)
                .overlay(PillShape().stroke(Palette.line, lineWidth: 1))
        } else {
            PillButton(title: "Bid \(Words.money(Words.nextBid(currentBid: item.lot.currentBid ?? 0, bidCount: item.lot.bidCount, startPrice: item.lot.startPrice ?? 0)))",
                       height: 44, action: bid)
        }
    }

    /// A finished listing's button: the purchase once it's theirs, offers while they're open.
    @ViewBuilder
    private func finishedActions(_ state: (k: String, t: String, tone: String)) -> some View {
        if state.k == "won" {
            NavigationLink(value: item.invoiceId.map { Route.purchase(id: $0) } ?? Route.purchases) {
                Text(app.words.buy?.seePurchase ?? "").font(Txt.strong).foregroundStyle(Palette.onInk).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 42)
                    .background(Palette.ink, in: PillShape())
            }
            .buttonStyle(PressStyle())
        } else if state.k == "offers" {
            NavigationLink(value: Route.listing(id: item.id)) {
                Text("Make an offer").font(Txt.strong).foregroundStyle(.white).padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 42).background(Palette.blueFill, in: PillShape())
            }
            .buttonStyle(PressStyle())
        }
    }

    /// The reminder before it closes: off, 1, 12 or 24 hours; and "Always use this" for every new watch.
    private var reminder: some View {
        let w = app.words.remind
        let current = item.reminder ?? 0
        return VStack(alignment: .leading, spacing: 6) {
            Text(w?.label ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            ChipRow(choices: (w?.short ?? []).map { (value: $0.hours ?? 0, label: $0.label) }, selected: current, colour: Palette.sky, onColour: Palette.brightInk) { h in
                set(h == 0 ? nil : h, always: false)
            }
            Button(w?.always ?? "") { set(item.reminder, always: true) }.font(Txt.small).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
        }
    }

    private func set(_ hours: Int?, always: Bool) {
        let before = item
        model.update(item.id) {
            $0.remind = hours != nil
            if let hours { $0.remindHours = hours }
        }
        Task {
            do {
                try await app.api.remind(item.id, hours: hours, always: always)
                if always { toast(app.words.remind?.alwaysSaved ?? "") }
            } catch {
                model.put(back: before)
                toast(app.words.remind?.failed ?? member.words(error))
            }
        }
    }
}

/// A private note on a watched listing: only they see it.
struct NoteSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.dismiss) private var dismiss
    let item: WatchItem
    let saved: (String) -> Void
    @State private var text: String
    @State private var error: String?
    @State private var busy = false

    init(item: WatchItem, saved: @escaping (String) -> Void) {
        self.item = item
        self.saved = saved
        _text = State(initialValue: item.note ?? "")
    }

    var body: some View {
        let max = app.words.remind?.noteMax ?? 500
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                WholeWords(item.lot.title, .title).foregroundStyle(Palette.ink)
                TextEditor(text: $text)
                    .font(Txt.body)
                    .frame(minHeight: 140)
                    .padding(8)
                    .scrollContentBackground(.hidden)
                    .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .fieldEdge()
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text(app.words.watch?.notePlaceholder ?? "").font(Txt.body).foregroundStyle(Palette.muted).padding(16).allowsHitTesting(false)
                        }
                    }
                    .onChange(of: text) { _, now in if now.count > max { text = String(now.prefix(max)) } }
                    .accessibilityLabel("Note")
                    .accessibilityHint(text.isEmpty ? app.words.watch?.notePlaceholder ?? "" : "")
                Text(app.words.watch?.noteHint["idle"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                if let error { NoticeBox(text: error) }
                PillButton(title: busy ? (app.words.watch?.noteHint["saving"] ?? "Saving…") : "Save note", wide: true) {
                    Task { await save() }
                }
                .disabled(busy)
                Spacer()
            }
            .padding(Metrics.gutter)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
        }
        .sheetPage(.medium)
        .presentationDetents([.medium, .large])
    }

    private func save() async {
        busy = true
        defer { busy = false }
        do {
            try await app.api.note(item.id, text)
            saved(text.trimmingCharacters(in: .whitespacesAndNewlines))
            dismiss()
        } catch {
            self.error = app.words.watch?.noteHint["error"] ?? member.words(error)
        }
    }
}

/// Bidding from the watchlist without leaving it: a bid or an auto-bid (migration 154), then the same confirm step as the
/// listing's. The listing's own rules (place_bid) decide.
struct QuickBidSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let item: WatchItem
    /// It went in: the answer, the amount and whether it was an auto-bid.
    let done: (BidAnswer, Double, Bool) -> Void
    let terms: () -> Void
    /// Nobody answered when it was placed, and it's in after all.
    let found: () -> Void
    let close: () -> Void
    @State private var draft = BidDraft()
    @State private var confirming = false
    @State private var error: String?

    private var side: BidSide { item.side }

    /// "Current bid $400, your auto-bid $900."
    private var now: String {
        let bid = app.words.buy?.bid ?? WordSet()
        let price = side.bids > 0 ? "\(bid["current"]) \(Words.money(side.bid))" : "\(bid["start"]) \(Words.money(side.start))"
        return "\(price)\(side.max.map { ", \(app.bidding.yours($0, auto: side.auto))" } ?? "")."
    }

    var body: some View {
        // an amount bidding's passed gives way to the next one (never while they're confirming it)
        pages.onChange(of: side) { _, now in draft.keep(now) }
    }

    @ViewBuilder
    private var pages: some View {
        if confirming {
            ConfirmBidSheet(title: item.lot.title, sellerType: item.sellerType, side: side, typed: draft.typed(side), auto: draft.auto(side)) {
                await place()
            } makeAuto: { draft.pick(true) } close: { unconfirm() }
        } else {
            let button = app.bidding.button(side, auto: draft.auto(side))
            SheetPage(title: button, close: close) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(now)
                    Countdown(endsAt: item.lot.endsAt)
                    Text("left.")
                }
                .font(Txt.muted).foregroundStyle(Palette.muted)
                Text(item.lot.title).font(Txt.strong).foregroundStyle(Palette.ink)
                BidAmountView(draft: $draft, side: side)
                if let error { NoticeBox(text: error) }
                PillButton(title: button, wide: true) { review() }
                PillButton(title: "Cancel", kind: .soft, wide: true, action: close)
            }
        }
    }

    private func review() {
        error = app.bidding.problem(side, amount: draft.typed(side), auto: draft.auto(side))
        guard error == nil else { return }
        draft.hold(side)
        confirming = true
    }

    private func unconfirm() {
        confirming = false
        draft.back(side)
    }

    private func place() async {
        let max = draft.typed(side), auto = draft.auto(side)
        do {
            let answer = try await app.api.bid(item.id, max: max, auto: auto)
            done(answer, max, auto)
        } catch let f as APIFailure where f.isTerms {
            terms()
        } catch {
            self.error = member.words(error)
            unconfirm()
            // never answered: their side of it says whether it's in, once it comes (unless they've gone on to something else since)
            let said = self.error
            if (error as? APIFailure)?.unanswered == true, let mine = await app.api.sideWhenItComes(item.id), self.error == said, !confirming {
                if mine.myMax == max { found() } else { self.error = app.words.steady?.bidOut }
            }
        }
    }
}
