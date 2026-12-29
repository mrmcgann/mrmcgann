import SwiftUI
import TyrebiterKit
import UIKit

// A business's 360° spins in the app (build 17; register section 121): its open listings with each one's spin, its inside and
// its hotspots, the spins taken with this device that haven't been sent yet, and what can be done with each. The website's page
// (/dealer/spins) with a camera: the same words, the same calls.

/// What a page of spins is doing: the button that's working, the one asked about, and what was said about it and where.
@MainActor
@Observable
final class SpinsModel {
    /// Which part of the page something's about, so it's said beside what was pressed.
    enum Part { case page, outside, inside }

    struct Said: Equatable {
        let part: Part
        let ok: Bool
        let text: String
    }

    private(set) var failed = false
    /// They aren't a business's, or their part on its team doesn't make spins: the API's words.
    private(set) var refused: String?
    private(set) var busy: String?
    var asking: String?
    private(set) var said: Said?

    func said(_ part: Part) -> Said? { said?.part == part ? said : nil }

    /// What was done, or went wrong, beside what was pressed; VoiceOver says it too.
    func say(_ part: Part, ok: Bool, _ text: String) {
        said = Said(part: part, ok: ok, text: text)
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    func quiet() { said = nil }

    func load(_ work: SpinWork, _ member: MemberSession) async {
        do {
            try await work.read()
            failed = false
            refused = nil
        } catch {
            if Task.isCancelled { return }
            let words = member.words(error)
            if let f = error as? APIFailure, !f.isOffline, (400..<500).contains(f.status) { refused = words } else if work.page == nil { failed = true }
        }
    }

    func again(_ work: SpinWork, _ member: MemberSession) async {
        failed = false
        await load(work, member)
    }

    /// One of its buttons: done, then the page as it is now, and what's been done.
    func act(_ name: String, _ part: Part, done: String, _ work: SpinWork, _ member: MemberSession, _ call: @MainActor () async throws -> Void) async {
        guard busy == nil else { return }
        busy = name
        said = nil
        do {
            try await call()
            asking = nil
            await load(work, member)
            say(part, ok: true, done)
        } catch {
            say(part, ok: false, member.words(error))
        }
        busy = nil
    }
}

/// What's opened over a page of spins: the camera, the spin to look at, its inside to face another way, or a photo for it.
private enum Over: Identifiable {
    case take(SpinOf), look, face, inside

    var id: String {
        switch self {
        case let .take(of): "take \(of.id)"
        case .look: "look"
        case .face: "face"
        case .inside: "inside"
        }
    }
}

/// The camera over a page, for a listing or a stock number: what they take is kept on this device, and on its way.
private struct Take: View {
    @Environment(SpinWork.self) private var work
    let of: SpinOf
    let w: SpinMakeWords
    let model: SpinsModel
    let close: () -> Void

    var body: some View {
        SpinCameraView(of: of, blur: work.page?.blur.ready == true ? work.page?.blur.on : nil, w: w, folder: { try work.store.taking() }, use: { taken in
            try await work.keep(of, taken)
            model.quiet()
        }, close: close)
        .onDisappear { work.store.taken() }
    }
}

// MARK: The business's page

struct DealerSpinsView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(SpinWork.self) private var work
    @Environment(\.openURL) private var openURL
    @State private var model = SpinsModel()
    @State private var over: Over?
    @State private var find = ""
    /// The stock number of something that isn't listed yet.
    @State private var typing = false
    @State private var stock = ""
    @State private var problem: String?

    private var w: SpinMakeWords? { app.words.spinMake }

    var body: some View {
        ScrollView {
            if let w {
                LazyVStack(alignment: .leading, spacing: 16) {
                    Text(w.app["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
                    if let refused = model.refused {
                        NoticeBox(text: refused)
                    } else if let page = work.page {
                        content(page, w)
                    } else if model.failed {
                        EmptyBox(title: w.page["failed"], sub: "") { PillButton(title: w.page["again"]) { Task { await model.again(work, member) } } }
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(w?.page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(work, member) }
        .task {
            await work.wake()
            await model.load(work, member)
        }
        .onChange(of: work.sender.sent) { _, sent in
            // one's just gone on its listing: said, and the listings as they are now
            guard let sent, let w else { return }
            model.say(.page, ok: true, w.app("sent", ["title": sent.title]))
            Task { await model.load(work, member) }
        }
        .fullScreenCover(item: $over) { over in
            if case let .take(of) = over, let w { Take(of: of, w: w, model: model) { self.over = nil } }
        }
    }

    @ViewBuilder
    private func content(_ page: DealerSpins, _ w: SpinMakeWords) -> some View {
        let p = w.page
        if !work.sender.waiting.isEmpty { waiting(w) }
        if let said = model.said(.page) { NoticeBox(text: said.text, ok: said.ok) }
        if !page.live {
            EmptyBox(title: p["notLive"], sub: "")
        } else if !page.can {
            EmptyBox(title: p["noPackage"], sub: page.isOwner ? "" : p["noPackageTeam"]) {
                if page.isOwner { PillButton(title: p["noPackageOwner"], wide: true) { openURL(app.web("/account/store")) } }
            }
        } else {
            making(page, w)
            notListed(page, w)
        }
        if page.listings.isEmpty {
            Text(p["none"]).font(Txt.muted).foregroundStyle(Palette.muted)
        } else {
            if page.listings.count > 6 { FieldBox(label: w.app["find"], text: $find, kind: .plate) }
            let found = page.listings.filter { $0.matches(find) }
            if found.isEmpty { Text(w.app["noMatch"]).font(Txt.muted).foregroundStyle(Palette.muted) }
            ForEach(found) { l in NavigationLink(value: Route.dealerSpin(id: l.id)) { row(l, w) }.buttonStyle(PressStyle()) }
        }
        VStack(alignment: .leading, spacing: 6) {
            ForEach(p.list("rules"), id: \.self) { Text("• " + $0).font(Txt.small).foregroundStyle(Palette.muted) }
        }
        .padding(.top, 8)
    }

    /// The spins on this device that haven't been sent.
    private func waiting(_ w: SpinMakeWords) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(w.app["waitingTitle"]).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w.app["onlyHere"] + " " + w.app["whileOpen"]).font(Txt.body).foregroundStyle(Palette.ink2)
            ForEach(work.sender.waiting) { Waiting(spin: $0, named: true, w: w, model: model) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.sun, radius: Metrics.soft)
    }

    /// How new spins are made: their background blurred or not, and sent on Wi-Fi only.
    private func making(_ page: DealerSpins, _ w: SpinMakeWords) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if page.blur.ready {
                if page.blur.set {
                    Toggle(isOn: Binding(get: { page.blur.on }, set: { on in
                        Task { await model.act("blur-new", .page, done: w.blur[on ? "settingOn" : "settingOff"], work, member) { try await app.api.blurNewSpins(on) } }
                    })) { Text(w.blur["setting"]).font(Txt.strong).foregroundStyle(Palette.ink) }
                        .tint(Palette.blueFill)
                        .disabled(model.busy != nil)
                    Text(w.blur["settingHint"]).font(Txt.small).foregroundStyle(Palette.muted)
                } else {
                    Text(w.blur[page.blur.on ? "settingOn" : "settingOff"] + " " + w.blur["settingTeam"]).font(Txt.muted).foregroundStyle(Palette.muted)
                }
                Divider().padding(.vertical, 6)
            }
            Toggle(isOn: Binding(get: { work.device.wifiOnly }, set: { work.only(onWifi: $0) })) { Text(w.app["wifiOnly"]).font(Txt.strong).foregroundStyle(Palette.ink) }
                .tint(Palette.blueFill)
            Text(w.app["wifiHint"]).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    /// One of something that isn't listed yet, by its stock number.
    @ViewBuilder
    private func notListed(_ page: DealerSpins, _ w: SpinMakeWords) -> some View {
        if typing {
            VStack(alignment: .leading, spacing: 12) {
                Text(w.app["notListed"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                FieldBox(label: w.app["stock"], text: $stock, error: problem, hint: w.app["stockHint"], kind: .plate)
                PillButton(title: w.app["take"], wide: true) { take(page, w) }
                PillButton(title: w.app["cancel"], kind: .white, wide: true) {
                    typing = false
                    problem = nil
                }
            }
            .padding(18)
            .filled(Palette.panel, radius: Metrics.soft)
            .onChange(of: stock) { problem = nil }
        } else {
            Button(w.app["notListed"]) { typing = true }.font(Txt.strong).foregroundStyle(Palette.blue)
        }
    }

    private func take(_ page: DealerSpins, _ w: SpinMakeWords) {
        problem = w.stockProblem(stock)
        guard problem == nil else { return }
        let number = stock.trimmingCharacters(in: .whitespacesAndNewlines)
        // one that's listed after all is that listing's
        let listed = page.listings.first { ($0.stockRef ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == number.lowercased() }
        over = .take(listed.map { SpinOf(lot: $0.id, title: $0.title) } ?? SpinOf(lot: nil, title: Words.fill(w.page["stock"], ["stock": number]), stock: number))
        typing = false
        stock = ""
    }

    /// One of the listings: its photo, its stock number, and the spin it has.
    private func row(_ l: SpinListing, _ w: SpinMakeWords) -> some View {
        HStack(spacing: 14) {
            RemotePhoto(url: l.coverURL, placeholder: Palette.panel2)
                .frame(width: 104, height: 78)
                .background(Palette.panel2)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(l.title).font(Txt.strong).foregroundStyle(Palette.ink).lineLimit(2)
                let facts = w.facts(l)
                if !facts.isEmpty { Text(facts).font(Txt.small).foregroundStyle(Palette.muted) }
                Text(l.spin.map(w.line) ?? w.page["noSpin"]).font(Txt.small).foregroundStyle(l.spin == nil ? Palette.muted : Palette.ink2)
                if l.spots.all > 0 { Text(w.line(l.spots)).font(Txt.small).foregroundStyle(Palette.ink2) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            Glyph(ico: .chevron, size: 16).foregroundStyle(Palette.muted)
        }
        .contentShape(Rectangle())
    }
}

extension SpinMakeWords {
    /// "Stock number H123 · Draft"
    fileprivate func facts(_ l: SpinListing) -> String {
        let stock = l.stockRef.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : Words.fill(page["stock"], ["stock": $0]) }
        let status: String? = l.status == "draft" ? page["draft"] : l.status == "scheduled" ? page["scheduled"] : nil
        return [stock, status].compactMap { $0 }.joined(separator: " · ")
    }
}

/// One spin on this device: what it's of, where it's up to, and what can be done about it.
private struct Waiting: View {
    @Environment(SpinWork.self) private var work
    let spin: WaitingSpin
    /// Whether it says what it's of (a listing's own page has said).
    let named: Bool
    let w: SpinMakeWords
    let model: SpinsModel

    private var a: WordSet { w.app }
    private var now: SpinSender.Now? { work.sender.now?.id == spin.id ? work.sender.now : nil }
    private var ask: String { "drop \(spin.id)" }

    private func line(_ state: SpinJob.State) -> String {
        if let now { return now.isBlurring ? a["blurring"] : w.app("sending", ["pct": "\(Int(now.gone * 100))"]) }
        return switch state {
        case .listing: w.app("waitsListing", ["stock": spin.stock ?? ""])
        case .stopped: spin.sent ? Words.fill(w.blur["notBlurred"], ["why": spin.why ?? ""]) : spin.why ?? ""
        case .offline: a["waitsOnline"]
        case .wifi: a["waitsWifi"]
        case .send, .blur: a["next"]
        }
    }

    var body: some View {
        let state = work.sender.state(spin).state
        VStack(alignment: .leading, spacing: 8) {
            if named { Text(spin.title ?? Words.fill(w.page["stock"], ["stock": spin.stock ?? ""])).font(Txt.strong).foregroundStyle(Palette.ink) }
            Text(line(state)).font(Txt.body).foregroundStyle(Palette.ink).accessibilityAddTraits(.updatesFrequently)
            if let now {
                ProgressView(value: now.isBlurring ? 1 : now.gone).tint(Palette.ink).accessibilityHidden(true)
            } else if model.asking == ask {
                Text(a["removeAsk"]).font(Txt.strong).foregroundStyle(Palette.ink)
                HStack(spacing: 10) {
                    PillButton(title: a["removeYes"], kind: .danger, wide: true, height: 46) { drop() }
                    PillButton(title: a["removeNo"], kind: .white, wide: true, height: 46) { model.asking = nil }
                }
            } else {
                HStack(spacing: 10) {
                    if state == .stopped || state == .wifi {
                        PillButton(title: a[state == .wifi ? "now" : "retry"], kind: .dark, wide: true, height: 46) { Task { await work.again(spin) } }
                    }
                    if spin.sent {
                        PillButton(title: a["leaveBlur"], kind: .white, wide: true, height: 46) { drop() }
                    } else {
                        PillButton(title: a["remove"], kind: .white, wide: true, height: 46) { model.asking = ask }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func drop() {
        Task {
            await work.sender.remove(spin)
            model.asking = nil
        }
    }
}

// MARK: One listing's

/// A listing's page: its spin of the outside, its photo of the inside, and its hotspots.
struct DealerSpinView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(SpinWork.self) private var work
    let id: Int64
    @State private var model = SpinsModel()
    @State private var over: Over?
    /// Its hotspots are open to change, in the page's place.
    @State private var spots = false

    private var w: SpinMakeWords? { app.words.spinMake }
    private var l: SpinListing? { work.page?.listings.first { $0.id == id } }

    var body: some View {
        Group {
            if let w {
                if spots, l != nil {
                    SpotsEditorView(lot: id, w: w) { leaveSpots() }
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) { content(w) }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Metrics.gutter)
                            .padding(.vertical, 20)
                    }
                }
            }
        }
        .background(Palette.bg)
        .navigationTitle(w?.page["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        // back from the hotspots is to the listing's page, which they were opened from
        .navigationBarBackButtonHidden(spots)
        .toolbar {
            if spots { ToolbarItem(placement: .topBarLeading) { Button(w?.spots["done"] ?? "") { leaveSpots() } } }
        }
        .refreshing { await model.load(work, member) }
        .task { if work.page == nil { await model.load(work, member) } }
        .onChange(of: work.sender.sent) { _, sent in
            guard let sent, let w else { return }
            if sent.lot == id { model.say(.outside, ok: true, w.app("sent", ["title": sent.title])) }
            Task { await model.load(work, member) }
        }
        .fullScreenCover(item: $over) { over in
            if let w, let l { opened(over, l, w) }
        }
    }

    private func leaveSpots() {
        spots = false
        Task { await model.load(work, member) }
    }

    @ViewBuilder
    private func opened(_ over: Over, _ l: SpinListing, _ w: SpinMakeWords) -> some View {
        let close = { self.over = nil }
        switch over {
        case let .take(of):
            Take(of: of, w: w, model: model, close: close)
        case .look:
            if let spin = l.spin { SpinViewer(spin: spin.view(inside: l.inside), title: l.title) }
        case .face:
            if let inside = l.inside {
                InsideFacing(inside: inside.view, title: l.title, w: w, busy: model.busy != nil, face: { heading in
                    Task {
                        await model.act("face", .inside, done: w.insides["turned"], work, member) { _ = try await app.api.turnInside(id, heading: heading) }
                        close()
                    }
                }, close: close)
            }
        case .inside:
            InsideMakerView(listing: l, w: w, sent: { text in
                await model.load(work, member)
                model.say(.inside, ok: true, text)
            }, close: close)
        }
    }

    @ViewBuilder
    private func content(_ w: SpinMakeWords) -> some View {
        if let refused = model.refused {
            NoticeBox(text: refused)
        } else if let l, let page = work.page {
            ScreenHead(title: l.title, sub: w.facts(l))
            outside(l, page, w)
            inside(l, page, w)
            if l.spin != nil || l.inside != nil { hotspots(l, w) }
        } else if work.page != nil {
            EmptyBox(title: w.page["none"], sub: "")
        } else if model.failed {
            CantReach { Task { await model.again(work, member) } }
        } else {
            LoadingView()
        }
    }

    private func box<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func act(_ name: String, _ part: SpinsModel.Part, _ done: String, _ call: @escaping @MainActor () async throws -> Void) {
        Task { await model.act(name, part, done: done, work, member, call) }
    }

    /// The spin of the outside: look at it, take it (again), turn it the other way, blur it, take it off.
    private func outside(_ l: SpinListing, _ page: DealerSpins, _ w: SpinMakeWords) -> some View {
        let p = w.page, busy = model.busy != nil
        return box(w.app["outside"]) {
            ForEach(work.sender.waiting.filter { $0.lot == l.id }) { Waiting(spin: $0, named: false, w: w, model: model) }
            if let said = model.said(.outside) { NoticeBox(text: said.text, ok: said.ok) }
            if let spin = l.spin {
                look(spin, w)
                Text(w.line(spin)).font(Txt.muted).foregroundStyle(Palette.muted)
                if spin.isBlurred { Text(w.blur["blurred"]).font(Txt.label).foregroundStyle(Palette.ink) }
            } else {
                Text(p["noSpin"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
            if page.can {
                PillButton(title: w.app[l.spin == nil ? "take" : "again"], kind: l.spin == nil ? .blue : .dark, wide: true) { over = .take(SpinOf(lot: l.id, title: l.title)) }.disabled(busy)
            }
            if let spin = l.spin {
                if model.asking == "remove" {
                    Text(p["removeAsk"]).font(Txt.strong).foregroundStyle(Palette.ink)
                    PillButton(title: p["removeYes"], kind: .danger, wide: true) { act("remove", .outside, p["removed"]) { try await app.api.removeSpin(id) } }.disabled(busy)
                    PillButton(title: p["removeNo"], kind: .white, wide: true) { model.asking = nil }.disabled(busy)
                } else {
                    if page.can {
                        PillButton(title: p["turn"], kind: .white, wide: true) { act("turn", .outside, p["turned"]) { try await app.api.turnSpin(id, reverse: !spin.reverse) } }.disabled(busy)
                    }
                    if spin.isBlurred {
                        PillButton(title: w.blur["off"], kind: .white, wide: true) { act("unblur", .outside, w.blur["offDone"]) { try await app.api.unblurSpin(id) } }.disabled(busy)
                    } else if page.can && page.blur.ready {
                        PillButton(title: w.blur["blur"], kind: .white, wide: true) { act("blur", .outside, w.blur["saved"]) { _ = try await app.api.blurSpin(id) } }.disabled(busy)
                        Text(w.blur[model.busy == "blur" ? "blurring" : "how"]).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                    Button(p["remove"]) {
                        model.asking = "remove"
                        model.quiet()
                    }
                    .font(Txt.strong).foregroundStyle(Palette.badInk)
                }
            }
        }
    }

    /// Its first picture, which opens it to turn.
    private func look(_ spin: DealerSpin, _ w: SpinMakeWords) -> some View {
        Button { over = .look } label: {
            RemotePhoto(url: spin.urls.first, placeholder: Palette.panel2)
                .aspectRatio(16 / 9, contentMode: .fit)
                .background(Palette.panel2)
                .overlay(alignment: .bottom) {
                    Text(w.page["look"]).font(Txt.strong).foregroundStyle(Palette.ink)
                        .padding(.horizontal, 14).padding(.vertical, 8).background(Palette.card.opacity(0.92), in: Capsule())
                        .padding(12)
                }
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(w.page["look"])
    }

    /// The inside: one 360° photo, looked round, faced another way, changed or taken off.
    private func inside(_ l: SpinListing, _ page: DealerSpins, _ w: SpinMakeWords) -> some View {
        let i = w.insides, busy = model.busy != nil
        return box(i["part"]) {
            if let said = model.said(.inside) { NoticeBox(text: said.text, ok: said.ok) }
            Text(l.inside.map(w.line) ?? i["none"]).font(Txt.muted).foregroundStyle(Palette.muted)
            if l.inside == nil { Text(i["lede"]).font(Txt.small).foregroundStyle(Palette.muted) }
            if l.spin == nil { Text(i["needsSpin"]).font(Txt.small).foregroundStyle(Palette.muted) }
            if l.inside == nil {
                if page.can { PillButton(title: i["add"], kind: .white, wide: true) { over = .inside }.disabled(busy) }
            } else if model.asking == "inside" {
                Text(i["removeAsk"]).font(Txt.strong).foregroundStyle(Palette.ink)
                PillButton(title: i["removeYes"], kind: .danger, wide: true) { act("inside-remove", .inside, i["removed"]) { try await app.api.removeInside(id) } }.disabled(busy)
                PillButton(title: i["removeNo"], kind: .white, wide: true) { model.asking = nil }.disabled(busy)
            } else {
                PillButton(title: i["look"], kind: .white, wide: true) { over = .face }.disabled(busy)
                if page.can { PillButton(title: i["another"], kind: .white, wide: true) { over = .inside }.disabled(busy) }
                Button(i["remove"]) {
                    model.asking = "inside"
                    model.quiet()
                }
                .font(Txt.strong).foregroundStyle(Palette.badInk)
            }
        }
    }

    /// Its hotspots: how many, and the way to them.
    private func hotspots(_ l: SpinListing, _ w: SpinMakeWords) -> some View {
        box(app.shared.words.spots?.word("title") ?? "") {
            Text(w.line(l.spots)).font(Txt.muted).foregroundStyle(Palette.muted)
            if l.spots.all == 0 { Text(w.spots["lede"]).font(Txt.small).foregroundStyle(Palette.muted) }
            PillButton(title: w.openSpots(l.spots.all), kind: .white, wide: true) { spots = true }
        }
    }
}

/// Over everything: the inside to look round, with the way it starts facing to change.
private struct InsideFacing: View {
    @Environment(AppModel.self) private var app
    let inside: SpinInside
    let title: String
    let w: SpinMakeWords
    let busy: Bool
    let face: (Int) -> Void
    let close: () -> Void
    @State private var looking = InsideLooking()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    PillButton(title: w.insides["startHere"], kind: .white, height: 44) { face(looking.heading(inside.heading, app.shared.words.insides)) }.disabled(busy)
                    Spacer(minLength: 0)
                    Button("Close", action: close)
                        .font(Txt.strong).foregroundStyle(.white)
                        .padding(.horizontal, 14).frame(minHeight: 44).background(.white.opacity(0.14), in: Capsule())
                }
                .padding(16)
                InsidePane(inside: inside, title: title, looking: looking)
            }
        }
        // a viewer's black, with its buttons and notes white on it: the same day and night
        .onBright()
        .statusBarHidden()
    }
}
