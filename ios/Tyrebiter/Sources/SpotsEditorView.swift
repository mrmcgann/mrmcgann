import SwiftUI
import TyrebiterKit
import UIKit

// A listing's hotspots, for its business (migration 144; the website's SpinSpotsEditor, in the app since build 17): what buyers
// should look at on its spin or its inside, each placed with a tap, followed round if they like, and said in their own words
// with a photo or a video.

@MainActor
@Observable
final class SpotsModel {
    let lot: Int64
    private(set) var page: SpotsPage?
    private(set) var failed = false
    /// The spin, or the inside.
    private(set) var place = "outside"
    /// The picture the spin's turned to, and its pictures once they're loading.
    var frame = 0
    private(set) var pictures: SpinPictures?
    /// Where the inside's being looked at.
    let looking = InsideLooking()
    /// The one being added or changed.
    var draft: SpotDraft?
    var asking: Int?
    /// What placing it last said, when it couldn't be.
    private var placing: String?
    private(set) var busy = false
    var error: String?
    private(set) var said: String?

    /// `page`: its hotspots, when they've been read already (a picture of the screen).
    init(lot: Int64, page: SpotsPage? = nil) {
        self.lot = lot
        self.page = page
        pictures = page?.spin.map { SpinPictures(addresses: $0.urls) }
    }

    var here: [DealerSpot] { (page?.spots ?? []).filter { $0.place == place } }
    func count(_ at: String) -> Int { (page?.spots ?? []).filter { $0.place == at }.count }

    func load(_ api: TyrebiterAPI, _ member: MemberSession) async {
        failed = false
        do {
            let p = try await api.dealerSpots(lot)
            page = p
            if let spin = p.spin, pictures == nil { pictures = SpinPictures(addresses: spin.urls) }
            if p.spin == nil, p.inside != nil { place = "inside" }
        } catch {
            _ = member.words(error)
            failed = page == nil
        }
    }

    private func quiet() {
        said = nil
        error = nil
        placing = nil
        asking = nil
    }

    func choose(_ at: String) {
        quiet()
        place = at
    }

    func add() {
        quiet()
        draft = SpotDraft(place: place)
    }

    /// One of theirs to change, the spin (or the inside) turned to where it was placed.
    func change(_ s: DealerSpot, _ rules: InsideRules) {
        quiet()
        draft = SpotDraft(s)
        if let at = s.frame { frame = at }
        if let yaw = s.yaw {
            var look = Inside.start(heading: yaw, rules: rules)
            look.pitch = s.pitch ?? 0
            looking.look = look
        }
    }

    func cancel() {
        draft = nil
        quiet()
    }

    /// Tapped on the spin's picture: where it is.
    func tapped(_ x: Double, _ y: Double, _ w: SpinMakeWords) {
        guard var d = draft, let frames = page?.spin?.frames else { return }
        switch d.placed(at: frame, x: x, y: y, frames: frames, limits: w.spot) {
        case .placed: placing = nil
        case .far: placing = w.spots["far"]
        case .full: placing = w.spots["full"]
        }
        draft = d
    }

    /// Tapped on the inside: the way it is.
    func facing(_ yaw: Double, _ pitch: Double, _ w: SpinMakeWords) {
        placing = nil
        draft?.yaw = yaw
        draft?.pitch = min(w.spot.pitchMax, max(-w.spot.pitchMax, pitch))
    }

    func unplace() {
        placing = nil
        draft?.unplace()
    }

    /// What its place says: tap where it is, or that it's placed (on how many pictures).
    func placed(_ d: SpotDraft, _ w: SpinMakeWords) -> String {
        if let placing { return placing }
        if !d.isPlaced { return w.spots["needPlace"] }
        return d.isOutside ? "\(w.spots["placed"]) \(w.points(d.track.count))." : w.spots["placed"]
    }

    private func act(_ done: String, _ member: MemberSession, _ call: @MainActor () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        error = nil
        said = nil
        do {
            try await call()
            said = done
            UIAccessibility.post(notification: .announcement, argument: done)
        } catch {
            self.error = member.words(error)
        }
        busy = false
    }

    func save(_ w: SpinMakeWords, _ video: VideoWords?, _ api: TyrebiterAPI, _ member: MemberSession) async {
        guard let d = draft else { return }
        let link = d.video.trimmingCharacters(in: .whitespacesAndNewlines)
        error = w.problem(d) ?? (d.isPlaced ? nil : w.spots["needPlace"]) ?? (link.isEmpty || video?.id(link) != nil ? nil : video?["notYouTube"])
        guard error == nil else { return }
        await act(w.spots["saved"], member) {
            let kept = try await api.saveSpot(lot, d)
            if let at = page?.spots.firstIndex(where: { $0.id == d.id }) { page?.spots[at] = kept } else { page?.spots.append(kept) }
            draft = nil
        }
    }

    func remove(_ s: DealerSpot, _ w: SpinMakeWords, _ api: TyrebiterAPI, _ member: MemberSession) async {
        await act(w.spots["removed"], member) {
            try await api.removeSpot(lot, id: s.id)
            page?.spots.removeAll { $0.id == s.id }
            asking = nil
        }
    }
}

/// The editor: the spin (or the inside) with its dots, then the one being placed, or the list of them. `done` goes back to the
/// listing's page.
struct SpotsEditorView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    @Environment(\.appWindow) private var window
    let w: SpinMakeWords
    let done: () -> Void
    @State private var model: SpotsModel

    init(lot: Int64, w: SpinMakeWords, model: SpotsModel? = nil, done: @escaping () -> Void) {
        self.w = w
        self.done = done
        _model = State(initialValue: model ?? SpotsModel(lot: lot))
    }

    private var s: WordSet { w.spots }

    var body: some View {
        ScrollView {
            Group {
                if let page = model.page {
                    // with room for two, the spin stays in sight beside the form
                    TwoColumns(looking: window, spacing: 16) {
                        part { head(page) }
                        part { view(page) }.staysInSight(window.paired)
                        part { rest(page) }
                    }
                } else if model.failed {
                    EmptyBox(title: s["failed"], sub: "") { PillButton(title: s["again"]) { Task { await model.load(app.api, member) } } }
                } else {
                    LoadingView()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .coordinateSpace(.named(TwoColumns.page))
            // side by side it has all the room there is, not just the listing's own page's
            .padding(.horizontal, Metrics.gutter + window.margin(.full) - window.margin(.page))
            .padding(.vertical, 20)
        }
        .coordinateSpace(.named(TwoColumns.screen))
        .background(Palette.bg)
        .task { if model.page == nil { await model.load(app.api, member) } }
    }

    private func part(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 16) { content() }.frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Whose they are, and which of them: on the spin or inside.
    @ViewBuilder
    private func head(_ page: SpotsPage) -> some View {
        Text(Words.fill(s["title"], ["title": page.title])).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
        if model.draft == nil { Text(s["lede"]).font(Txt.muted).foregroundStyle(Palette.muted) }
        if page.inside != nil {
            ChipRow(choices: [("outside", "\(s["onSpin"]) (\(model.count("outside")))"), ("inside", "\(s["onInside"]) (\(model.count("inside")))")], selected: model.place, edges: true) {
                model.choose($0)
            }
            .disabled(model.draft != nil)
        }
    }

    /// What's under the spin, or beside it: the one being placed, or the list of them.
    @ViewBuilder
    private func rest(_ page: SpotsPage) -> some View {
        if let said = model.said { NoticeBox(text: said, ok: true) }
        if model.draft != nil {
            form(page)
        } else {
            if let error = model.error { NoticeBox(text: error) }
            mine(page)
            PillButton(title: s["done"], kind: .soft, wide: true, action: done)
            ForEach(s.list("rules"), id: \.self) { Text("• " + $0).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }

    /// The hotspots shown on the view: the others where they are, and the one being placed.
    private func shown(_ page: SpotsPage) -> [ListingSpot] {
        let d = model.draft
        return model.here.filter { $0.id != d?.id }.map { $0.view(page.photos) } + (d?.isPlaced == true ? [d?.view].compactMap { $0 } : [])
    }

    /// The spin or the inside with its dots: tapped where a hotspot is while one's being placed.
    @ViewBuilder
    private func view(_ page: SpotsPage) -> some View {
        let placing = model.draft != nil
        if model.place == "inside", let inside = page.inside {
            InsidePane(inside: inside.view, title: page.title, looking: model.looking, spots: shown(page), picked: placing ? 0 : nil, bare: true,
                       tapped: placing ? { model.facing($0, $1, w) } : nil)
                .onBright()
                .aspectRatio(4 / 3, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
            if placing {
                link(s["placeMiddle"]) {
                    let now = model.looking.now(inside.heading, app.shared.words.insides)
                    model.facing(tenth(now.yaw), tenth(now.pitch), w)
                }
            }
        } else if let spin = page.spin, let pictures = model.pictures {
            SpinTurn(pictures, frame: $model.frame, reverse: spin.reverse, title: page.title, ratio: CGFloat(spin.width) / CGFloat(max(spin.height, 1)),
                     tapped: placing ? { model.tapped($0, $1, w) } : nil) { size in
                if pictures.ready {
                    ForEach(Array(shown(page).enumerated()), id: \.element.id) { n, spot in
                        if let at = Spots.at(spot, at: model.frame, frames: spin.frames) {
                            SpotDot(spot: spot, number: n + 1, on: placing && spot.id == 0, open: nil).position(x: at.x * size.width, y: at.y * size.height)
                        }
                    }
                }
            }
            // on the picture they're the same day and night, as buyers see them
            .onBright()
            .aspectRatio(CGFloat(spin.width) / CGFloat(max(spin.height, 1)), contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
            .task { await pictures.load() }
            if pictures.failed {
                link(app.shared.words.spin("again")) { Task { await pictures.load() } }
            } else if !pictures.ready {
                Text(app.shared.words.spin("loading", ["pct": "\(pictures.part)"])).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if placing { link(s["placeMiddle"]) { model.tapped(0.5, 0.5, w) } }
        } else {
            Text(s["noSpin"]).font(Txt.muted).foregroundStyle(Palette.muted)
        }
    }

    private func tenth(_ v: Double) -> Double { (v * 10 + 0.5).rounded(.down) / 10 }

    private func link(_ title: String, colour: Color = Palette.blue, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).font(Txt.strong).foregroundStyle(colour)
    }

    /// The hotspots here, each with Change and Take it off, and adding another.
    @ViewBuilder
    private func mine(_ page: SpotsPage) -> some View {
        let here = model.here
        if here.isEmpty { Text(s["none"]).font(Txt.muted).foregroundStyle(Palette.muted) }
        ForEach(Array(here.enumerated()), id: \.element.id) { n, h in
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 12) {
                    Text("\(n + 1)").font(Txt.jakarta("ExtraBold", 13, .caption)).foregroundStyle(.white)
                        .frame(width: 28, height: 28).background(spotColour(h.view()), in: Circle())
                        .onBright()
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(h.label).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text([app.shared.words.spots?.name(h.kind) ?? "", h.note ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
                if model.asking == h.id {
                    Text(Words.fill(s["removeAsk"], ["label": h.label])).font(Txt.strong).foregroundStyle(Palette.ink)
                    HStack(spacing: 10) {
                        PillButton(title: s["removeYes"], kind: .danger, wide: true, height: 46) { Task { await model.remove(h, w, app.api, member) } }
                        PillButton(title: s["removeNo"], kind: .white, wide: true, height: 46) { model.asking = nil }
                    }
                    .disabled(model.busy)
                } else {
                    HStack(spacing: 10) {
                        if page.can { PillButton(title: s["change"], kind: .white, wide: true, height: 46) { model.change(h, app.shared.words.insides) } }
                        PillButton(title: s["remove"], kind: .white, wide: true, height: 46) { model.asking = h.id }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .filled(Palette.panel, radius: Metrics.soft)
        }
        if page.can, model.place == "inside" || page.spin != nil {
            if here.count < w.spot.max {
                PillButton(title: s["add"], wide: true) { model.add() }
            } else {
                Text(Words.fill(s["most"], ["n": "\(w.spot.max)"])).font(Txt.muted).foregroundStyle(Palette.muted)
            }
        }
    }

    /// The one being added or changed: where it is, what it shows, and a photo or a video of it.
    @ViewBuilder
    private func form(_ page: SpotsPage) -> some View {
        if let d = model.draft {
            let video = app.words.video
            Text(s[d.isOutside ? "placeOutside" : "placeInside"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(model.placed(d, w)).font(Txt.muted).foregroundStyle(Palette.muted)
                .onChange(of: model.placed(d, w)) { _, now in UIAccessibility.post(notification: .announcement, argument: now) }
            if d.isPlaced { link(s["placeAgain"]) { model.unplace() } }
            if d.isOutside, d.isPlaced { Text(s["follow"]).font(Txt.small).foregroundStyle(Palette.muted) }
            Text(s["kind"]).font(Txt.label).foregroundStyle(Palette.ink)
            ChipWrap(choices: (app.shared.words.spots?.kinds ?? []).map { ($0.key, $0.name) }, selected: d.kind) { model.draft?.kind = $0 }
            FieldBox(label: s["label"], text: typed(\.label), hint: s["labelHint"])
            LongText(label: s["note"], hint: "\(d.note.trimmingCharacters(in: .whitespacesAndNewlines).count) / \(w.spot.noteMax)", text: typed(\.note))
            if !page.photos.isEmpty { photos(page, d) }
            FieldBox(label: s["video"], text: typed(\.video), hint: s["videoHint"], kind: .url, placeholder: video?["placeholder"] ?? "")
            Text(s["videoRules"]).font(Txt.small).foregroundStyle(Palette.muted)
            if let id = video?.id(d.video.trimmingCharacters(in: .whitespacesAndNewlines)), let url = VideoWords.watch(id) { link(s["videoOn"] + " ›") { openURL(url) } }
            if let error = model.error { NoticeBox(text: error) }
            PillButton(title: s["save"], wide: true) { Task { await model.save(w, video, app.api, member) } }.disabled(model.busy)
            PillButton(title: s["cancel"], kind: .soft, wide: true) { model.cancel() }.disabled(model.busy)
        }
    }

    /// One of the draft's own words, as it's typed.
    private func typed(_ part: WritableKeyPath<SpotDraft, String>) -> Binding<String> {
        Binding(get: { model.draft?[keyPath: part] ?? "" }, set: { model.draft?[keyPath: part] = $0 })
    }

    /// One of the listing's photos to go with it, or none.
    private func photos(_ page: SpotsPage, _ d: SpotDraft) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(s["photo"]).font(Txt.label).foregroundStyle(Palette.ink)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 10) {
                    photo(s["noPhoto"], nil, on: d.photo == nil) { model.draft?.photo = nil }
                    ForEach(Array(page.photos.enumerated()), id: \.element.id) { n, p in
                        photo(p.angle ?? Words.fill(s["photoNumber"], ["n": "\(n + 1)"]), p.url, on: d.photo == p.id) { model.draft?.photo = p.id }
                    }
                }
            }
            .scrollClipDisabled()
        }
    }

    private func photo(_ name: String, _ url: String?, on: Bool, _ pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            VStack(alignment: .leading, spacing: 4) {
                RemotePhoto(url: url, placeholder: Palette.panel2)
                    .frame(width: 112, height: 84)
                    .background(Palette.panel2)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? Palette.blue : .clear, lineWidth: 3))
                Text(name).font(Txt.small).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
            }
            .frame(width: 112, alignment: .leading)
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(name)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
