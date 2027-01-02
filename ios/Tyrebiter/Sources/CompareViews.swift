import SwiftUI
import TyrebiterKit
import UIKit

/// The listings picked to compare (src/lib/compare.ts), kept on this phone only, as the website keeps them in the
/// browser: nothing is sent anywhere until the compare screen opens.
@MainActor
@Observable
final class Comparing {
    /// The same key as the websites' (each keeps its own list: this one is the phone's).
    static let key = "tb-compare"
    private let store: UserDefaults?
    let max: Int
    private(set) var picks: [ComparePick]

    init(store: UserDefaults? = .standard, max: Int = 4) {
        self.store = store
        self.max = max
        let saved = store?.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(JSON.self, from: $0) }
        picks = Compare.cleanPicks(saved, max: max)
    }

    func set(_ list: [ComparePick]) {
        var seen = Set<Int64>()
        picks = Array(list.filter { $0.id > 0 && seen.insert($0.id).inserted }.prefix(max))
        store?.set(try? JSONEncoder().encode(picks), forKey: Self.key)
    }

    func has(_ id: Int64) -> Bool { picks.contains { $0.id == id } }

    /// Ticks a listing in or out: false when four are already picked (it isn't added).
    @discardableResult
    func flip(_ id: Int64, title: String) -> Bool {
        if has(id) {
            set(picks.filter { $0.id != id })
            return true
        }
        guard picks.count < max else { return false }
        set(picks + [ComparePick(id: id, title: title)])
        return true
    }
}

/// "Compare" on a listing: ticks it into the phone's list (four at most).
struct CompareTick: View {
    @Environment(AppModel.self) private var app
    @Environment(Comparing.self) private var comparing
    let id: Int64
    let title: String
    @State private var full = false

    var body: some View {
        let w = app.words.compare
        let on = comparing.has(id)
        VStack(alignment: .leading, spacing: 6) {
            Button {
                full = !comparing.flip(id, title: title)
            } label: {
                HStack(spacing: 6) {
                    if on { Glyph(ico: .check, size: 16) }
                    Text(w?["tick"] ?? "").font(Txt.label)
                }
                .foregroundStyle(on ? Palette.onInk : Palette.ink)
                .padding(.horizontal, 16)
                .frame(minHeight: 40)
                .soft(on ? Palette.ink : nil, in: PillShape())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(w?.tickLabel(title) ?? title)
            .accessibilityAddTraits(on ? .isSelected : [])
            if full { ProblemLine(text: w?["full"] ?? "") }
        }
        .onChange(of: comparing.picks) { if comparing.picks.count < comparing.max { full = false } }
    }
}

/// The bar at the foot of the screen while listings are picked: how many, clear them, and compare (two or more).
struct CompareTray: View {
    @Environment(AppModel.self) private var app
    @Environment(Comparing.self) private var comparing
    @Environment(Navigator.self) private var nav

    var body: some View {
        let w = app.words.compare
        let list = comparing.picks
        if !list.isEmpty {
            Beside(gap: 12) {
                Text("\(list.count) \(w?.tray(list.count) ?? "")").font(Txt.label).foregroundStyle(.white)
                Button { comparing.set([]) } label: { WholeWords(w?["clear"] ?? "", .strong).foregroundStyle(.white.opacity(0.8)) }
                    .buttonStyle(LinkStyle())
                if list.count >= 2 {
                    PillButton(title: w?["open"] ?? "", height: 40) { nav.go(.compare(ids: list.map(\.id))) }
                }
            }
            .padding(.leading, 18)
            .padding(.trailing, 6)
            .frame(minHeight: 52)
            .background(Palette.night, in: PillShape())
            .padding(12)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(w?["trayLabel"] ?? "")
        }
    }
}

@MainActor
@Observable
final class CompareModel {
    enum State { case loading, ready([CardLot], [JSON]), failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI, _ ids: [Int64]) async {
        do {
            let answer = try await api.compareCards(ids)
            state = .ready(answer.cards, answer.facts)
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// Compare (the website's /compare): up to four listings side by side, from the link or the phone's picks.
struct CompareView: View {
    @Environment(AppModel.self) private var app
    @Environment(Comparing.self) private var comparing
    @Environment(Navigator.self) private var nav
    @Environment(\.appWindow) private var window
    @Environment(\.dynamicTypeSize) private var size
    /// what each row is goes on a line over it, not in a column of its own
    @Environment(\.bigWords) private var over
    let ids: [Int64]
    @State private var model = CompareModel()
    @State private var removed: [Int64] = []

    private var wanted: [Int64] { ids.isEmpty ? comparing.picks.map(\.id) : ids }

    var body: some View {
        let page = app.words.compare?.page ?? [:]
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .failed:
                CantReach { Task { await model.load(app.api, wanted) } }.padding(Metrics.gutter)
            case let .ready(cards, facts):
                let keep = cards.indices.filter { !removed.contains(cards[$0].id) }
                table(keep.map { cards[$0] }, keep.compactMap { facts.indices.contains($0) ? facts[$0] : nil }, page)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationTitle(page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api, wanted) }
        .task { await model.load(app.api, wanted) }
    }

    /// How wide each listing's column is: its share of the room there is, or on a phone going on past the edge.
    private func column(_ n: Int) -> CGFloat {
        let room = window.pane - 2 * (Metrics.gutter + window.margin(.full)) - label
        return min(max(room / CGFloat(max(n, 1)) - 12, over ? 250 : 190), 300) * (over ? max(1, size.reach / 1.4) : 1)
    }

    /// How wide the column is that says what each row is.
    private var label: CGFloat { over ? 0 : 120 * size.reach }

    private func table(_ cards: [CardLot], _ facts: [JSON], _ page: [String: String]) -> some View {
        let one = column(cards.count)
        return ScrollView {
            if cards.count < 2 {
                VStack(alignment: .leading, spacing: 16) {
                    ScreenHead(title: page["emptyHeading"] ?? "", sub: page["empty"])
                    PillButton(title: page["browse"] ?? "") {
                        nav.go(.results(query: "", title: app.words.search?["everything"] ?? ""))
                    }
                }
                .padding(Metrics.gutter)
            } else {
                // when each closes, in the reader's own time zone ("Thu, 24 Dec, 6:00 pm"), as the website's compare page shows it
                let rows = app.words.compare.map { words in
                    Compare.rows(facts, when: { iso in Words.dateTime(iso, zone: .current) }, words: words, shared: app.shared)
                } ?? []
                VStack(alignment: .leading, spacing: 8) {
                    WholeWords(page["heading"] ?? "", .d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        .padding(.horizontal, Metrics.gutter)
                    ScrollView(.horizontal, showsIndicators: true) {
                        Grid(alignment: .topLeading, horizontalSpacing: 12, verticalSpacing: 0) {
                            GridRow {
                                if !over { Color.clear.frame(width: label, height: 1) }
                                ForEach(cards) { l in
                                    VStack(alignment: .leading, spacing: 8) {
                                        NavigationLink(value: Route.listing(id: l.id)) {
                                            VStack(alignment: .leading, spacing: 8) {
                                                Stage(lot: l).aspectRatio(4.0 / 3.0, contentMode: .fit)
                                                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                                WholeWords(l.title, .strong).foregroundStyle(Palette.ink).lines(3)
                                            }
                                        }
                                        .buttonStyle(PressStyle())
                                        Button {
                                            removed.append(l.id)
                                            comparing.set(comparing.picks.filter { $0.id != l.id })
                                        } label: {
                                            WholeWords(page["remove"] ?? "", .strong).foregroundStyle(Palette.blue)
                                        }
                                        .buttonStyle(LinkStyle())
                                    }
                                    .frame(width: one, alignment: .leading)
                                }
                            }
                            ForEach(rows) { r in
                                Divider().gridCellUnsizedAxes(.horizontal).padding(.vertical, 10)
                                if over {
                                    // (it stays where it is while the line under it goes along)
                                    Text(r.label).font(Txt.label).foregroundStyle(Palette.ink).padding(.bottom, 4)
                                        .visualEffect { text, geo in text.offset(x: max(0, (geo.bounds(of: .scrollView(axis: .horizontal))?.minX ?? 0) + Metrics.gutter)) }
                                        .gridCellUnsizedAxes(.horizontal)
                                }
                                GridRow {
                                    if !over { Text(r.label).font(Txt.label).foregroundStyle(Palette.ink).frame(width: label, alignment: .leading) }
                                    ForEach(r.cells.indices, id: \.self) { i in
                                        let c = r.cells[i] ?? ""
                                        Text(c.isEmpty ? page["notSupplied"] ?? "" : c).font(Txt.body)
                                            .foregroundStyle(c.isEmpty ? Palette.muted : Palette.ink)
                                            .frame(width: one, alignment: .leading)
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, Metrics.gutter)
                    }
                    Text(page["note"] ?? "").font(Txt.small).foregroundStyle(Palette.muted).padding(Metrics.gutter)
                }
                .padding(.bottom, 96)
            }
        }
    }
}
