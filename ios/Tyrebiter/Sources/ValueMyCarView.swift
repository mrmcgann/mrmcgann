import SwiftUI
import TyrebiterKit

/// Value my car (migration 161; register section 115), as the website's /value-my-car has it: selling or buying, what it is,
/// and what ones like it are worth, as a lower, middle and higher price, with where they come from; then what changes it and
/// what to do next. By make, model, year and kilometres it's anyone's to ask; by number plate, while a valuer's connected, a
/// member's who's authenticated (asked for in the request, never an address).
struct ValueMyCarView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.appWindow) private var window
    @Environment(\.openURL) private var openURL
    let query: String
    /// "plate" to open on valuing by number plate (the pictures').
    var opens: String?

    @State private var opened = false
    @State private var ask = ValueAsk()
    @State private var byPlate = false
    @State private var plate = ""
    @State private var place = ""
    @State private var busy = false
    @State private var problem: String?
    /// What was asked by its make and model with what came back, and a number plate's answer.
    @State private var worth: Asked?
    @State private var valued: PlateValue?
    @State private var failed = false
    @State private var off = false
    /// Goes up with each answer they asked for, so it's gone to.
    @State private var answers = 0
    @AccessibilityFocusState private var onAnswer: Bool

    private struct Asked: Equatable {
        var ask: ValueAsk
        var value: CarValue
    }

    /// What's shown, and where to go from it: a listing started with it, ones like it for sale, and what they sold for.
    private struct Shown {
        var view: ValueView
        var start: ListingStart
        var search: String?
        var closed: String?
    }

    /// This year, on Brisbane's clock.
    private var year: Int {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "Australia/Brisbane") ?? .current
        return c.component(.year, from: app.now())
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                if let w = app.words.value {
                    let kind = w.kind(ask.cat), off = off || app.config?.value?.on == false
                    TwoColumns(window, spacing: 24) {
                        VStack(alignment: .leading, spacing: 22) {
                            head(w, kind)
                            if off { EmptyBox(title: w.page["off"], sub: "") } else { form(w, kind) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        VStack(alignment: .leading, spacing: 18) { if !off { answer(w, kind) } }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .staysInSight(window.paired)
                            .id("answer")
                        changes(w)
                    }
                    .coordinateSpace(.named(TwoColumns.page))
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.vertical, 20)
                }
            }
            .coordinateSpace(.named(TwoColumns.screen))
            // on to the answer once it's there: a phone has it under the form, and VoiceOver hears what it's for
            .onChange(of: answers) {
                if !window.paired { withAnimation { reader.scrollTo("answer", anchor: .top) } }
                onAnswer = true
            }
        }
        .background(Palette.bg)
        .navigationTitle(app.words.value?.page["name"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        // the answer they asked for, asked for again (never a number plate's: each of those costs us)
        .refreshing { if !busy, !byPlate, worth != nil || failed, ask.ready { await look() } }
        .task {
            // what the link asks for, once: answered straight away when it says enough
            guard !opened, let w = app.words.value, let search = app.words.search else { return }
            opened = true
            byPlate = opens == "plate"
            ask = ValueAsk(query: query, words: w, search: search, year: year)
            if ask.ready { await look() }
        }
    }

    private func head(_ w: ValueWords, _ kind: ValueWords.Kind) -> some View {
        let last = w.page["worth"], lead = kind.title.hasSuffix(last) ? String(kind.title.dropLast(last.count)) : kind.title
        return VStack(alignment: .leading, spacing: 8) {
            (Text(lead).font(Txt.d2) + Text(last).font(.custom("Fraunces-SemiBoldItalic", size: 38, relativeTo: .largeTitle)).foregroundColor(Palette.blue))
                .tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            // by number plate it takes a member, and its prices aren't ours
            Text(byPlate ? w.plate["lede"] : w.page["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: what it is

    private func form(_ w: ValueWords, _ kind: ValueWords.Kind) -> some View {
        let p = w.page
        return VStack(alignment: .leading, spacing: 18) {
            choice(p["why"]) { ChipWrap(choices: [(false, p["selling"]), (true, p["buying"])], selected: ask.buying) { ask.buying = $0; problem = nil } }
            if app.config?.value?.plates == true {
                ChipWrap(choices: [(false, w.plate["byDetails"]), (true, w.plate["byPlate"])], selected: byPlate) { byPlate = $0; problem = nil }
            }
            if byPlate { plateForm(w) } else { details(w, kind) }
            if let problem { NoticeBox(text: problem).accessibilityIdentifier("value-problem") }
            if !byPlate || member.profile?.authenticated == true {
                PillButton(title: busy ? (byPlate ? w.plate["loading"] : p["loading"]) : (byPlate ? w.plate["go"] : p["go"]), wide: true) { Task { await go(w) } }
                    .disabled(busy).accessibilityIdentifier("value-go")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.card)
    }

    @ViewBuilder
    private func details(_ w: ValueWords, _ kind: ValueWords.Kind) -> some View {
        let p = w.page
        choice(p["what"]) {
            ChipWrap(choices: w.kinds.map { ($0.key, $0.label) }, selected: kind.key) { k in
                guard k != ask.cat else { return }
                ask = ValueAsk(cat: k, year: ask.year, km: w.kind(k).km ? ask.km : "", buying: ask.buying)
                problem = nil
            }
        }
        if let search = app.words.search {
            CardGrid(min: 180, gap: 14, rows: 14, most: 2) {
                pick(p["make"], ValueWords.makes(kind.key, search), ask.make, "value-make") { m in
                    ask.make = m
                    if !ValueWords.models(m, kind.key, search).contains(ask.model) { ask.model = "" }
                }
                pick(p["model"], ValueWords.models(ask.make, kind.key, search), ask.model, "value-model") { ask.model = $0 }
                pick(p["year"], ValueWords.years(year), ask.year, "value-year") { ask.year = $0 }
                if kind.km { kilometres(p) }
            }
        }
    }

    /// By its number plate: for a member who's authenticated; it costs us each time, so they have a few each.
    @ViewBuilder
    private func plateForm(_ w: ValueWords) -> some View {
        if case .signedIn = member.state {
            if member.profile?.authenticated == true {
                CardGrid(min: 180, gap: 14, rows: 14, most: 2) {
                    FieldBox(label: w.plate["plate"], text: Binding(get: { plate }, set: { plate = String($0.prefix(12)) }), kind: .plate)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(w.plate["state"]).font(Txt.label).foregroundStyle(Palette.ink)
                        SelectBox(label: w.plate["state"], options: app.words.states.map { FilterOption(value: $0, label: named($0)) }, selected: place) { place = $0 }
                    }
                }
                kilometres(w.page)
                Text(w.notes.joined(separator: " ")).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text(w.topUp(member.minTopup)).font(Txt.body).foregroundStyle(Palette.ink)
                    Button(w.plate["topUpGo"]) { nav.go(.balance) }.font(Txt.strong).foregroundStyle(Palette.brightLink).buttonStyle(LinkStyle()).frame(minHeight: 40)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .filled(Palette.sun, radius: 18)
            }
        } else {
            PillButton(title: w.plate["logIn"], wide: true) { nav.signIn() }.accessibilityIdentifier("value-login")
        }
    }

    /// "the Northern Territory" on its own in a list is "Northern Territory".
    private func named(_ state: String) -> String {
        let name = app.words.background?.place(state) ?? ""
        return name.isEmpty ? state : name.hasPrefix("the ") ? String(name.dropFirst(4)) : name
    }

    private func choice<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            content()
        }
    }

    private func pick(_ label: String, _ options: [String], _ chosen: String, _ name: String, _ set: @escaping (String) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            // nothing to choose from (a model before its make): nothing to open
            SelectBox(label: label, options: options.map { FilterOption(value: $0, label: $0) }, selected: chosen) { set($0); problem = nil }
                .disabled(options.isEmpty).accessibilityIdentifier(name)
        }
    }

    private func kilometres(_ p: WordSet) -> some View {
        FieldBox(label: p["km"], text: Binding(get: { ask.km }, set: { ask.km = String($0.prefix(10)); problem = nil }), hint: p["kmHint"], kind: .number)
    }

    // MARK: what it's worth

    private func shown(_ w: ValueWords) -> Shown? {
        if byPlate { return valued.map { Shown(view: w.view($0), start: $0.start, search: $0.search(closed: false), closed: $0.search(closed: true)) } }
        guard let worth, worth.value.why == nil else { return nil }
        return Shown(view: w.view(worth.value, ask: worth.ask, year: year), start: worth.ask.start, search: worth.value.search, closed: worth.value.closed)
    }

    @ViewBuilder
    private func answer(_ w: ValueWords, _ kind: ValueWords.Kind) -> some View {
        if let s = shown(w) {
            Worth(view: s.view, words: w, isnt: byPlate ? w.plate["isnt"] : w.page["isnt"], focused: $onAnswer)
            next(s, w)
        } else if !byPlate && failed {
            EmptyBox(title: w.page["failed"], sub: "")
        } else if window.paired, let c = app.shared.categories.first(where: { $0.key == kind.key }) {
            // before anything's asked, beside the form: the kind of thing it is, on its own colour
            CarArt(type: c.silhouette)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 26).padding(.vertical, 72)
                .filled(Palette.backdrop(c.backdrop), radius: Metrics.card)
        }
    }

    /// What to do next: start a listing with it, or look at ones like it and have one checked.
    private func next(_ s: Shown, _ w: ValueWords) -> some View {
        let p = w.page, buying = ask.buying, on = app.config?.vehicle
        return VStack(alignment: .leading, spacing: 10) {
            Text(p[buying ? "buyTitle" : "sellTitle"]).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(p[buying ? "buyLine" : "sellLine"]).font(Txt.body).foregroundStyle(Palette.ink)
            Group {
                if !buying {
                    PillButton(title: p["sellGo"]) { nav.go(.listItem(id: nil, start: s.start.query)) }.accessibilityIdentifier("value-start")
                } else if let search = s.search {
                    PillButton(title: p["buyGo"]) { nav.open(link: search) }
                }
            }
            .padding(.top, 4)
            // each as tall as a finger already, so they sit against each other
            VStack(alignment: .leading, spacing: 0) {
                if !buying {
                    link(p["fees"]) { openURL(app.web("/sell#fees")) }
                    if let search = s.search { link(p["buyGo"]) { nav.open(link: search) } }
                }
                if let closed = s.closed { link(p["closed"]) { nav.open(link: closed) } }
                if buying && on?.inspections == true { link(p["inspect"]) { nav.go(.inspections()) } }
                if buying && on?.report != nil { link(p["report"]) { openURL(app.web("/history-report")) } }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .filled(Palette.panel, radius: Metrics.card)
    }

    private func link(_ title: String, open: @escaping () -> Void) -> some View {
        Button(action: open) { Text("\(title) ›").multilineTextAlignment(.leading) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).frame(minHeight: 44)
    }

    private func changes(_ w: ValueWords) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(w.page["changes"]).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            CardGrid(min: 250, gap: 28, most: 2) {
                points(w.page["more"], w.more)
                points(w.page["less"], w.less)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 8)
    }

    private func points(_ title: String, _ all: [String]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(Txt.title).foregroundStyle(Palette.ink).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            ForEach(all, id: \.self) { point in
                Divider()
                Text(point).font(Txt.body).foregroundStyle(Palette.ink).padding(.vertical, 12)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: asking

    private func go(_ w: ValueWords) async {
        guard !busy else { return }
        problem = nil
        if byPlate { await lookUp() } else if ask.ready { await look(); answers += 1 } else { problem = w.page["need"] }
    }

    private func look() async {
        var asked = ask
        asked.km = ValueWords.km(ask.km)
        busy = true
        failed = false
        defer { busy = false }
        do {
            worth = Asked(ask: asked, value: try await app.api.carValue(asked))
        } catch APIError.notFound {
            // switched off: the page says so
            worth = nil
            off = true
        } catch {
            worth = nil
            failed = true
        }
    }

    private func lookUp() async {
        busy = true
        defer { busy = false }
        do {
            valued = try await app.api.valuePlate(plate, state: place, km: ask.km)
            answers += 1
        } catch {
            valued = nil
            problem = member.words(error)
        }
    }
}

/// What it's worth: the middle price big, the other two at the ends of a line with the middle marked on it, and where they
/// come from; or that too few have sold to say.
private struct Worth: View {
    @Environment(\.bigWords) private var big
    let view: ValueView
    let words: ValueWords
    let isnt: String
    var focused: AccessibilityFocusState<Bool>.Binding

    var body: some View {
        let p = words.page
        VStack(alignment: .leading, spacing: 14) {
            // "84,000 km" stays on one line
            Text(view.what.replacingOccurrences(of: " km", with: "\u{a0}km")).font(Txt.h).foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader).accessibilityFocused(focused)
            if let prices = view.prices {
                VStack(alignment: .leading, spacing: 0) {
                    Text(prices.mid).font(Txt.jakarta("ExtraBold", 60, .largeTitle)).tracking(-3).lineLimit(1).minimumScaleFactor(0.5).foregroundStyle(Palette.ink)
                    Text(p["mid"]).font(Txt.label).foregroundStyle(Palette.ink)
                }
                .accessibilityElement(children: .combine)
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Palette.ink.opacity(0.16)).frame(height: 12)
                        Circle().fill(Palette.ink).frame(width: 16, height: 16).padding(5).background(Palette.sun, in: Circle())
                            .offset(x: g.size.width * CGFloat(prices.mark) / 100 - 13)
                    }
                    .frame(height: 26)
                }
                .frame(height: 26)
                .accessibilityHidden(true)
                Ends(.top, under: 8) {
                    end(prices.low, p["low"], .leading)
                } second: {
                    end(prices.high, p["high"], big ? .leading : .trailing)
                }
            }
            ForEach(view.lines, id: \.self) { Text($0).font(Txt.body).foregroundStyle(Palette.ink) }
            if view.prices != nil { Text(isnt).font(Txt.small).foregroundStyle(Palette.ink2) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .filled(view.prices == nil ? Palette.panel : Palette.sun, radius: Metrics.card)
        .accessibilityIdentifier("value-answer")
    }

    private func end(_ price: String, _ label: String, _ side: HorizontalAlignment) -> some View {
        VStack(alignment: side, spacing: 0) {
            Text(price).font(Txt.jakarta("ExtraBold", 24, .title2)).tracking(-0.5).foregroundStyle(Palette.ink)
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
        }
        .accessibilityElement(children: .combine)
    }
}
