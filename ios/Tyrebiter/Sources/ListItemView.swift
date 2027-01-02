import PhotosUI
import SwiftUI
import TyrebiterKit
import UIKit

/// List an item, the reference site's way, in the app (migration 52; phase 3, part 3): what it is (its title, with the
/// categories it could go in: register section 105) and its kind, the details, photos, the price (an auction, an asking price
/// (migration 64) or, for parts, Buy Now only with a quantity (migration 89)), pick-up and shipping (on one of their shipping
/// templates if they like: migration 92) and payment, then the seller's promises and how it's shown, paid from the balance, on
/// a business's monthly account or by card; it goes live straight away. Each step is saved as a draft as it's done and the
/// API checks it in the website's words, so a draft can be finished here or on the website. And (migration 57) a change to
/// their live listing until the first bid: every part in one place, saved together, what stays once it's live shown as it
/// is. Every word is the website's (shared.json "words.sell", and "words.mine" for editing).
struct ListItemView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var size
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    let draftId: Int64?
    /// The step it opens on, when that isn't where a draft's up to (the pictures').
    var opens: String?
    /// The details a new one starts with, as a link has them ("title=2018+Toyota+HiLux&make=…": Value my car's).
    var start = ""

    @State private var id: Int64?
    @State private var form = ListingForm()
    @State private var photos: [ListingPhoto] = []
    @State private var mediaMax = 10
    /// Its YouTube video's id (migration 124), and whether this seller has a store on show (a car part's video is a store's).
    @State private var video: String?
    @State private var videoStore = false
    /// The ways its price can show (migration 164): more than one for a dealer with a package.
    @State private var ways = ["asking"]
    @State private var confirmed = false
    @State private var address = ""
    @State private var addressNotes = ""
    @State private var bank = SellerBank()
    @State private var step = "category"
    @State private var loaded = false
    @State private var listed = false
    @State private var busy = false
    @State private var problem: String?
    @State private var finished: Finished?
    @State private var askingDays = 90
    /// A live listing until its first bid (migration 57): "open" to change it, "bids" or "closed" once it can't be; nil
    /// for a draft. What stays once it's live, and when it closes.
    @State private var editState: String?
    @State private var locks: [String] = []
    @State private var closes: String?
    /// A change into a higher price band: what it costs, asked before it comes off the balance or goes on a business's account.
    @State private var fee: Fee?
    @State private var saved: String?
    /// What its title says (register section 105): the categories offered for it, and its year, make and model.
    @State private var says: TitleSays?
    /// The whole list of categories, folded away once one of those is picked.
    @State private var listOpen = true
    /// The details filled in from the title, so another title can change them (never what they typed).
    @State private var filled: [String: String] = [:]
    /// It had a VIN when it was opened (a stock file or dealer software gave it), so there's a place to change it.
    @State private var cameWithVin = false
    /// Their shipping templates (migration 92), and the one it's on: its pick-up and shipping, until they change either.
    @State private var templates: [ShippingTemplate] = []
    @State private var template: Int64?
    /// What it's sent in, for a courier's prices (migration 162).
    @State private var parcel = ParcelDraft()

    struct Finished: Equatable {
        var live: Bool
        var message: String
    }

    struct Fee: Equatable {
        var due: Double
        var text: String
        /// on a business's monthly account, not off the balance
        var account = false
    }

    /// The parts of a live listing that can change, each its own tab (the website's EDIT_STEPS).
    private static let editSteps = ["details", "photos", "price", "delivery"]

    private var w: SellWords? { app.words.sell }
    private var order: [String] { w.map { $0.steps.map(\.value) } ?? ["category", "details", "photos", "price", "delivery", "confirm"] }
    private var at: Int { order.firstIndex(of: step) ?? 0 }
    private var parts: Bool { app.shared.category(form.category)?.parts ?? false }
    private var asking: Bool { form.text("sale") == "classified" && !parts }
    /// Buy Now only (migration 89): parts and accessories, one or several the same.
    private var buyOnly: Bool { form.text("sale") == "buynow" && parts }
    private var editing: Bool { editState == "open" }
    private var mine: MineWords? { app.words.mine }
    /// Background checks are on (migration 157) for what it is: a registered one gives its number plate, an unregistered one
    /// its VIN, which are looked up for its buyers.
    private var checks: BackgroundWords? { app.config?.background == true ? app.words.background.flatMap { $0.covers(form.category) ? $0 : nil } : nil }
    private func isLocked(_ key: String) -> Bool { editing && locks.contains(key) }
    private func lockHint(_ key: String) -> String { mine?.editLocks[key] ?? "" }

    var body: some View {
        content
            .background(Palette.bg)
            .navigationTitle(editState == nil ? "List an item" : (mine?.words["edit"] ?? ""))
            .navigationBarTitleDisplayMode(.inline)
            .task { await load() }
    }

    @ViewBuilder
    private var content: some View {
        if let p = member.profile, !p.detailsDone || !p.mobileVerified {
            ScrollView {
                EmptyBox(title: w?.gate["detailsTitle"] ?? "", sub: w?.gate["detailsSub"] ?? "") {
                    PillButton(title: "Continue", wide: true) { nav.go(.join(step: p.detailsDone ? 3 : 2)) }
                }
                .padding(Metrics.gutter)
            }
        } else if !loaded {
            LoadingView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let state = editState, state != "open", let id {
            lockedView(id, state: state)
        } else if editing, let id {
            editView(id)
        } else if listed, let id {
            ScrollView {
                EmptyBox(title: w?.done["live"] ?? "", sub: "") {
                    PillButton(title: w?.done["see"] ?? "", wide: true) { nav.push(.listing(id: id)) }
                }
                .padding(Metrics.gutter)
            }
        } else if let finished {
            doneView(finished)
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if member.profile?.authenticated == false {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(w?.gate["authNote"] ?? "").font(Txt.muted).foregroundStyle(Palette.ink)
                            Button(w?.gate["authLink"] ?? "") { nav.go(.balance) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .filled(Palette.panel, radius: 14)
                    }
                    progress
                    stepBody
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }

    /// Where they are: the step and how far along.
    private var progress: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(at + 1) of \(order.count) · \(w?.step(step) ?? step)").font(Txt.label).foregroundStyle(Palette.muted)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Palette.panel)
                    Capsule().fill(Palette.blue).frame(width: g.size.width * CGFloat(at + 1) / CGFloat(max(order.count, 1)))
                }
            }
            .frame(height: 6)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private var stepBody: some View {
        switch step {
        case "category": categoryStep
        case "details": detailsStep
        case "photos": PhotosStep(lotId: id, photos: $photos, video: $video, videoStore: videoStore, max: mediaMax, one: w?.ones[form.category] ?? "item", parts: parts) {
            stepNav(next: w?.list["next"] ?? "") { await go("price") }
        }
        case "price": priceStep
        case "delivery": deliveryStep
        default: confirmStep
        }
    }

    // MARK: the steps

    /// Its title first, and up to three categories it could go in (register section 105): they choose one, or pick from the
    /// whole list. Nothing's picked for them: a category can't change once it's live.
    private var categoryStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(w?.list["category"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            FieldBox(label: w?.list["title"] ?? "", text: text("title"), hint: w?.list["whatHint"], placeholder: w?.list["whatExample"] ?? "")
                .submitLabel(.done)
                .accessibilityIdentifier("list-title")
            ideas
            if !folded {
                Text(w?.list["orChoose"] ?? "").font(Txt.label).foregroundStyle(Palette.ink).padding(.top, 4)
                // three across on a phone, so all sixteen are nearly in sight
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 100 * size.reach), spacing: 10)], spacing: 10) {
                    ForEach(app.shared.categories) { c in
                        Button {
                            listOpen = true
                            choose(c)
                        } label: {
                            CategoryTile(category: c, live: nil, fills: true)
                                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(form.category == c.key ? Palette.ink : .clear, lineWidth: 3))
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityAddTraits(form.category == c.key ? .isSelected : [])
                    }
                }
            }
            if let kinds = w?.kinds[form.category], !kinds.isEmpty {
                Text(Words.listKind(w?.ones[form.category] ?? "item")).font(Txt.label).foregroundStyle(Palette.ink)
                ChipWrap(choices: kinds.map { (value: $0.value, label: $0.label) }, selected: form.text("kind")) { form.set("kind", $0) }
            }
            if folded {
                Button(w?.list["chooseOther"] ?? "") { listOpen = true }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            stepNav(next: w?.list["next"] ?? "") { await saveCategory() }
        }
        .task(id: form.text("title")) {
            // a moment's pause while they type, then what the title says: only the latest title's answer is shown
            let title = typedTitle
            guard title.utf16.count >= TitleSays.least else { says = nil; return }
            guard says?.title != title else { return }
            try? await Task.sleep(for: TitleSays.wait)
            if !Task.isCancelled { await read(title) }
        }
        .onChange(of: says) { _, now in
            // the suggestions come while they're in the title box: VoiceOver says them
            guard let now else { return }
            let labels = now.ideas.compactMap { app.shared.category($0.category)?.label }
            var said = ""
            if !labels.isEmpty {
                said = (w?.list["ideas"] ?? "") + ": " + labels.joined(separator: ", ")
            } else if form.category.isEmpty {
                said = w?.list["ideasNone"] ?? ""
            }
            if !said.isEmpty { aloud(said) }
        }
    }

    /// The categories its title could go in, the likeliest first, or that it doesn't say.
    @ViewBuilder
    private var ideas: some View {
        if let says, !says.ideas.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text(w?.list["ideas"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                ForEach(says.ideas) { x in
                    if let c = app.shared.category(x.category) {
                        Button {
                            choose(c)
                            if !x.kind.isEmpty { form.set("kind", x.kind) }
                            listOpen = false
                        } label: {
                            IdeaRow(category: c, art: w?.kindArt[x.kind] ?? c.silhouette, kind: w?.kinds[c.key]?.first { $0.value == x.kind }?.label, on: form.category == c.key)
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityAddTraits(form.category == c.key ? .isSelected : [])
                        .accessibilityIdentifier("idea-\(c.key)")
                    }
                }
            }
            .padding(.top, 4)
        } else if says != nil, form.category.isEmpty {
            Text(w?.list["ideasNone"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
    }

    /// Whether the list of categories is folded away: they picked one of the title's, and it's still among them.
    private var folded: Bool { !listOpen && (says?.ideas.contains { $0.category == form.category } ?? false) }

    private var typedTitle: String { form.text("title").trimmingCharacters(in: .whitespacesAndNewlines) }

    private func choose(_ c: TyrebiterKit.Category) {
        if form.category != c.key {
            // its kind, and whether it's new, a demonstrator or used (migration 168), are asked afresh: a vehicle starts as used
            form.set("kind", "")
            form.set("condition", w?.fields[c.key]?.first { $0.key == "condition" }?.start ?? "")
        }
        // a price it can't show the way it does (migration 164) goes back to the full one
        if let step = w?.priceStep { form.keepWay(in: c.key, step: step) }
        form.set("category", c.key)
        // a way of selling it doesn't have (Buy Now only is parts': migration 89) goes back to an auction
        if w?.saleKinds(parts: c.parts).contains(where: { $0.key == form.text("sale") }) == false { form.set("sale", "auction") }
        problem = nil
    }

    /// What the title says; an answer that doesn't come changes nothing (the list of categories is right there).
    private func read(_ title: String) async {
        guard let got = try? await app.api.titleCategory(title), !Task.isCancelled else { return }
        says = got
    }

    /// Step one saved: the year, make and model its title says go in the details it leaves empty (read first, if Next was
    /// tapped straight after typing).
    private func saveCategory() async {
        busy = true
        let title = typedTitle
        if title.utf16.count >= TitleSays.least, says?.title != title { await read(title) }
        if let says, says.title == title {
            filled = form.fill(from: says, before: filled, asks: Set((w?.fields[form.category] ?? []).map(\.key)))
        }
        await save(then: "details")
    }

    /// How its price shows (migration 164).
    private var way: String { w?.priceStep.way(form) ?? "asking" }

    /// Its asking price, and for a dealer with a package how it shows: in full, plus GST, or on application.
    @ViewBuilder
    private var askingPrice: some View {
        let step = w?.priceStep ?? PriceStepWords()
        let can = step.ways(form.category, has: ways)
        if can.count > 1 {
            VStack(alignment: .leading, spacing: 8) {
                Text(step.words["title"]).font(Txt.label).foregroundStyle(Palette.ink)
                ChipWrap(choices: step.kinds.filter { can.contains($0.key) }.map { (value: $0.key, label: $0.label) }, selected: way) { form.pickWay($0, step: step) }
                    .accessibilityIdentifier("list-price-ways")
                Text(step.kinds.first { $0.key == way }?.detail ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                if step.gstHint(form.category, has: ways) {
                    Text(step.words["gstHint"]).font(Txt.small).foregroundStyle(Palette.muted)
                    Button("\(step.words["gstLink"]) ›") { nav.go(.details) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            }
        }
        if way == "poa" {
            Toggle(step.words["isNew"], isOn: Binding(get: { form.text("condition") == "new" }, set: { form.pick(condition: $0 ? "new" : "used", asks: w?.fields[form.category] ?? []) }))
                .font(Txt.body).tint(Palette.blueFill)
            Text(step.words["isNewHint"]).font(Txt.small).foregroundStyle(Palette.muted)
        } else if way == "plus_gst" {
            FieldBox(label: step.words["before"], text: text("price_before_gst"), hint: step.words["beforeHint"], kind: .number)
            if let line = step.shows(Double(form.text("price_before_gst")), kept: Double(form.text("asking_price")), buy: app.words.buy?.priceWays ?? WordSet()) {
                NoticeBox(text: line, ok: true).accessibilityIdentifier("list-price-shows")
            }
        } else {
            FieldBox(label: w?.list["asking"] ?? "", text: text("asking_price"), hint: w?.list["askingHint"], kind: .number)
        }
        if way != "poa" { Toggle(w?.list["nearOffer"] ?? "", isOn: flag("near_offer")).font(Txt.body).tint(Palette.blueFill) }
    }

    private var detailsStep: some View {
        let fields = w?.fields[form.category] ?? []
        let suggestion = Words.suggestTitle(year: form.text("year"), make: form.text("make"), model: form.text("model"), variant: form.text("variant"), parts: parts)
        // the title from the details, while theirs leaves some of it out
        let offered = Words.offerTitle(form.text("title"), year: form.text("year"), make: form.text("make"), model: form.text("model"), variant: form.text("variant"), parts: parts)
        return VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["details"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if !editing, form.filledIn(filled) {
                Text(w?.list["fromTitle"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
            }
            if editing, let kinds = w?.kinds[form.category], !kinds.isEmpty {
                // its category stays once it's live; its kind can change until it's been live a week
                VStack(alignment: .leading, spacing: 8) {
                    Text(Words.listKindLive(app.shared.category(form.category)?.label ?? "", one: w?.ones[form.category] ?? "item")).font(Txt.label).foregroundStyle(Palette.ink)
                    ChipRow(choices: kinds.map { (value: $0.value, label: $0.label) }, selected: form.text("kind"), edges: true) { form.set("kind", $0) }
                        .disabled(isLocked("kind"))
                        .opacity(isLocked("kind") ? 0.6 : 1)
                    Text(isLocked("kind") ? lockHint("kind") : (w?.list["categoryStays"] ?? "")).font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            ForEach(fields) { f in field(f) }
            if form.text("registration") == "registered" {
                FieldBox(label: checks?.identity("plate") ?? w?.list["plate"] ?? "", text: text("rego_plate"), hint: checks?.identity("plateHint"), kind: .plate)
                    .accessibilityIdentifier("list-plate")
                if let checks {
                    let state = form.text("rego_state")
                    VStack(alignment: .leading, spacing: 8) {
                        Text(checks.identity("plateState")).font(Txt.label).foregroundStyle(Palette.ink)
                        ChipRow(choices: (w?.states ?? []).map { (value: $0, label: $0) }, selected: state.isEmpty ? form.text("state") : state, edges: true) { form.set("rego_state", $0) }
                    }
                }
                FieldBox(label: w?.list["regoExpiry"] ?? "", text: text("rego_expiry"), placeholder: "YYYY-MM-DD")
            }
            // its VIN when it has no plate to look it up by, or when it came with one
            if let checks, form.text("registration") == "unregistered" || cameWithVin {
                FieldBox(label: checks.identity("vin"), text: text("vin"), hint: checks.identity("vinHint"), kind: .plate).accessibilityIdentifier("list-vin")
            }
            VStack(alignment: .leading, spacing: 6) {
                FieldBox(label: w?.list["title"] ?? "", text: text("title"), hint: w?.list["titleHint"],
                         placeholder: Words.listTitleExample(w?.titleExamples[form.category], suggestion: suggestion))
                if !offered.isEmpty {
                    Button(Words.listTakeTitle(offered)) { form.set("title", offered) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            }
            LongText(label: w?.list["description"] ?? "", hint: w?.list["descriptionHint"] ?? "", text: text("description"))
            // "Write it for me" (register section 92): Claude writes one from what's picked, for the seller to check
            DescribeButton(form: $form)
            FieldBox(label: w?.list["suburb"] ?? "", text: text("suburb"), kind: .suburb)
            VStack(alignment: .leading, spacing: 8) {
                Text(w?.list["state"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: (w?.states ?? []).map { (value: $0, label: $0) }, selected: form.text("state"), edges: true) { form.set("state", $0) }
                    .disabled(isLocked("state"))
                    .opacity(isLocked("state") ? 0.6 : 1)
                if isLocked("state") { Text(lockHint("state")).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            FieldBox(label: w?.list["postcode"] ?? "", text: text("postcode"), kind: .postcode)
            Text(w?.list["where"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            stepNav(next: w?.list["next"] ?? "") { await save(then: "photos") }
        }
    }

    /// One of a category's details: typed, or picked from its choices. Once it's been live a week, a vehicle's make,
    /// model and year stay as they are (the hint says so).
    @ViewBuilder
    private func field(_ f: ListField) -> some View {
        let locked = isLocked(f.key)
        if f.input == "choice" {
            let typed = form.text(f.key), value = typed.isEmpty ? f.start : typed
            // only a business has a demonstrator (migration 168)
            let choices = f.choices(business: member.profile?.isBusiness == true).map { (value: $0.value, label: $0.label) }
            VStack(alignment: .leading, spacing: 8) {
                Text(f.label).font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: choices, selected: value, edges: true) {
                    if f.key == "condition" { form.pick(condition: $0, asks: w?.fields[form.category] ?? []) } else { form.set(f.key, $0) }
                    // registered after all: the VIN they'd typed is out of sight now, so it isn't kept
                    if f.key == "registration" && $0 == "registered" && !cameWithVin { form.set("vin", "") }
                }
                    .disabled(locked)
                    .opacity(locked ? 0.6 : 1)
                if locked {
                    Text(lockHint(f.key)).font(Txt.small).foregroundStyle(Palette.muted)
                } else if let hint = f.hints[value], !hint.isEmpty {
                    Text(hint).font(Txt.small).foregroundStyle(Palette.muted).accessibilityIdentifier("list-\(f.key)-hint")
                }
            }
        } else {
            FieldBox(label: f.label, text: text(f.key), hint: locked ? lockHint(f.key) : (f.hint.isEmpty ? nil : f.hint),
                     kind: f.input == "number" ? .number : f.input == "decimal" ? .decimal : .text, placeholder: f.placeholder)
                .disabled(locked)
                .opacity(locked ? 0.6 : 1)
        }
    }

    private var priceStep: some View {
        let state = form.text("state")
        let zone = app.shared.zone(state.isEmpty ? nil : state)
        let days = Int(form.text("run_days")) ?? (w?.defaultRunDays ?? 14)
        let hour = Int(form.text("end_hour")) ?? (w?.defaultEndHour ?? 19)
        let usual = w?.defaultRunDays ?? 14
        let dayChoices: [(value: Int, label: String)] = Array(Set((w?.dayChips ?? []) + [days])).sorted().map { (value: $0, label: Words.listDays($0, usual: usual)) }
        let hourChoices: [(value: Int, label: String)] = Array(Set((w?.hourChips ?? []) + [hour])).sorted().map { (value: $0, label: Words.hourLabel($0)) }
        // the ways its category sells (saleKindsFor()): parts by auction or Buy Now only, the rest by auction or an asking price
        let kinds = w?.saleKinds(parts: parts) ?? []
        let saleChoices: [(value: String, label: String)] = kinds.map { (value: $0.key, label: $0.label) }
        let sale = asking ? "classified" : buyOnly ? "buynow" : "auction"
        // when a new listing would close; a live one's own close is `closes`
        let closing = Words.closeLabel(Words.closeAt(app.now(), days: days, hour: hour, zone: zone), zone: zone)
        return VStack(alignment: .leading, spacing: 16) {
            Text((editing ? w?.list["priceLive"] : w?.list["price"]) ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: 8) {
                Text(w?.list["saleHow"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                // how it's sold stays once it's live (migration 64)
                ChipRow(choices: saleChoices, selected: sale, edges: true) { form.set("sale", $0) }
                    .disabled(isLocked("sale"))
                    .opacity(isLocked("sale") ? 0.6 : 1)
                Text((isLocked("sale") ? w?.list["saleStays"] : kinds.first { $0.key == sale }?.detail) ?? "")
                    .font(Txt.small).foregroundStyle(Palette.muted)
            }
            if !editing && !(asking && way == "poa") {
                // the price guide (register section 92): what similar listings sold for, and the price it suggests
                PriceGuideBox(form: form, id: id, sale: sale) { u in
                    form.set(u.key, Words.plain(u.amount))
                    // it's the full price: one that shows plus GST has what's before it too
                    if u.key == "asking_price" { form.set("price_before_gst", Words.plain(PriceWays.beforeGst(u.amount))) }
                }
            }
            if asking {
                askingPrice
                Toggle(w?.list["showPhone"] ?? "", isOn: flag("show_phone")).font(Txt.body).tint(Palette.blueFill)
                Text(Words.listShowPhoneHint(Words.phoneShown(member.profile?.mobile ?? ""))).font(Txt.small).foregroundStyle(Palette.muted)
                if !editing { Text(Words.listAskingRuns(askingDays)).font(Txt.small).foregroundStyle(Palette.muted) }
            } else if buyOnly {
                // Buy Now only (migration 89): its price each, and how many (the reference site's "Add a quantity to the listing")
                FieldBox(label: w?.list["buyOnlyPrice"] ?? "", text: text("buy_now"), hint: w?.list["buyOnlyHint"], kind: .number)
                FieldBox(label: w?.list["quantity"] ?? "", text: text("quantity"), hint: w?.list[editing ? "quantityHintLive" : "quantityHint"], kind: .number)
                if editing {
                    Text(Words.listClosesLive(Words.closeLabel(closes, zone: zone))).font(Txt.small).foregroundStyle(Palette.muted)
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(w?.list["runs"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                        ChipRow(choices: dayChoices, selected: days, edges: true) { form.set("run_days", String($0)) }
                        Text(w?.list["closesAt"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                        ChipRow(choices: hourChoices, selected: hour, edges: true) { form.set("end_hour", String($0)) }
                        Text(Words.closesBuy(closing)).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
            } else if editing {
                FieldBox(label: w?.list["start"] ?? "", text: text("start_price"), hint: w?.list["startHint"], kind: .number)
                FieldBox(label: w?.list["reserve"] ?? "", text: text("reserve"), hint: w?.list["reserveHintLive"], kind: .number)
                // a Buy Now price can be changed or taken off once it's live, never added
                FieldBox(label: w?.list["buyNow"] ?? "", text: text("buy_now"), hint: isLocked("buy_now") ? lockHint("buy_now") : w?.list["buyNowHintLive"], kind: .number)
                    .disabled(isLocked("buy_now"))
                    .opacity(isLocked("buy_now") ? 0.6 : 1)
                Text(Words.listClosesLive(Words.closeLabel(closes, zone: zone))).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                FieldBox(label: w?.list["start"] ?? "", text: text("start_price"), hint: w?.list["startHint"], kind: .number)
                FieldBox(label: w?.list["reserve"] ?? "", text: text("reserve"), hint: w?.list["reserveHint"], kind: .number)
                FieldBox(label: w?.list["buyNow"] ?? "", text: text("buy_now"), hint: w?.list["buyNowHint"], kind: .number)
                VStack(alignment: .leading, spacing: 8) {
                    Text(w?.list["runs"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    ChipRow(choices: dayChoices, selected: days, edges: true) { form.set("run_days", String($0)) }
                    Text(w?.list["closesAt"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    ChipRow(choices: hourChoices, selected: hour, edges: true) { form.set("end_hour", String($0)) }
                    Text(Words.listClosesLine(closing)).font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            // buyers can make an offer (migration 150): a private seller's choice, on unless they take it off
            if member.profile?.isBusiness != true {
                let offers = app.words.mine?.offers ?? WordSet()
                Toggle(offers["take"], isOn: flag("takes_offers")).font(Txt.body).tint(Palette.blueFill).accessibilityIdentifier("takes-offers")
                Text(asking || buyOnly ? offers["takeHint"] : "\(offers["takeHint"]) \(offers["takeAuction"])").font(Txt.small).foregroundStyle(Palette.muted)
            }
            stepNav(next: w?.list["next"] ?? "") { await save(then: "delivery") }
        }
        .task { askingDays = await app.api.classifiedDays() }
    }

    private var deliveryStep: some View {
        let methods = form.list("pay_methods")
        return VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["delivery"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            templateChoice
            // a Buy Now only listing of several: each item's shipping, or the order's (the reference site's per item or per order)
            ShippingParts(form: form, several: buyOnly && (Int(form.text("quantity")) ?? 1) > 1, change: ShippingChanges(
                pickup: { p in ship { $0.set("pickup", p) } }, mode: { m in ship { $0.setShipMode(m) } }, row: { shipRow($0) },
                add: { ship { $0.shipping.append(ShipRow()) } }, remove: { i in ship { if $0.shipping.indices.contains(i) { $0.shipping.remove(at: i) } } },
                per: { p in ship { $0.set("ship_per", p) } }), courier: courier)
            Text(w?.list["payHow"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(w?.payMethods ?? [], id: \.value) { m in
                CheckRow(label: m.label, on: methods.contains(m.value)) {
                    form.set("pay_methods", list: methods.contains(m.value) ? methods.filter { $0 != m.value } : methods + [m.value])
                }
            }
            if methods.contains("other") {
                FieldBox(label: w?.list["payElse"] ?? "", text: text("pay_note"))
            }
            Text((asking ? w?.list["payHintAsking"] : w?.list["payHint"]) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            stepNav(next: w?.list["review"] ?? "") { await save(then: "confirm") }
        }
        // as the step opens, and again once they're back from changing one
        .onAppear { Task { await loadTemplates() } }
    }

    /// What a courier would cost to each state from where it is (migration 162), for something a courier can carry.
    private var courier: CourierAsk? {
        guard parts, app.config?.couriers == true else { return nil }
        return CourierAsk(from: CourierParty(suburb: form.text("suburb"), state: form.text("state"), postcode: form.text("postcode")), template: false, parcel: $parcel) { options in
            ship { $0.use(options, most: w?.shipMax ?? 10) }
        }
    }

    /// One of their shipping templates (migration 92), its pick-up and shipping filled in below; changing either takes it
    /// off. And on to their templates, to make one or change one.
    @ViewBuilder
    private var templateChoice: some View {
        if let tw = app.words.templates {
            VStack(alignment: .leading, spacing: 6) {
                Text(tw["pick"]).font(Txt.label).foregroundStyle(Palette.ink)
                if !templates.isEmpty {
                    SelectBox(label: tw["pick"], options: [FilterOption(value: "", label: tw["pickNone"])] + templates.map { FilterOption(value: String($0.id), label: $0.name) },
                              selected: template.map { String($0) } ?? "") { use(template: Int64($0)) }
                    if let on = templates.first(where: { $0.id == template }) {
                        Text(tw["pickOn", ["name": on.name]]).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
                Button(tw["manage"]) { nav.push(.shippingTemplates) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
        }
    }

    /// The one it's on may have changed (it takes what's in it now), or gone (it keeps its shipping). Without them, the
    /// step's as it was. What it's sent in is taken again only when that's what changed: they may have typed this one's own.
    private func loadTemplates() async {
        guard let mine = try? await app.api.shippingTemplates() else { return }
        let was = templates.first { $0.id == template }
        templates = mine.templates
        if template != nil { use(template: template, sentIn: was != nil && templates.first { $0.id == template }?.parcel != was?.parcel) }
    }

    /// On one of their templates: its pick-up and shipping filled in, and what it's sent in when it says (migration 162). None:
    /// what's there stays, off any template.
    private func use(template to: Int64?, sentIn: Bool = true) {
        let on = templates.first { $0.id == to }
        template = on?.id
        if let on {
            form.use(on)
            if sentIn, let one = on.parcel { parcel = ParcelDraft(one) }
        }
        problem = nil
    }

    /// Pick-up or shipping changed here: it comes off its template.
    private func ship(_ change: (inout ListingForm) -> Void) {
        change(&form)
        template = nil
    }

    /// One of the seller's own costs.
    private func shipRow(_ i: Int) -> Binding<ShipRow> {
        Binding(get: { form.shipping.indices.contains(i) ? form.shipping[i] : ShipRow() },
                set: { row in ship { if $0.shipping.indices.contains(i) { $0.shipping[i] = row } } })
    }

    @ViewBuilder
    private var confirmStep: some View {
        if confirmed, let id {
            VStack(alignment: .leading, spacing: 14) {
                Text(w?.done["plan"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(w?.done["planLine"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                Button(w?.done["changeDetails"] ?? "") { problem = nil; step = "details" }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                PlanPickerView(lotId: id) { live, message in
                    finished = Finished(live: live, message: message)
                    Task { _ = await member.load() }
                }
            }
        } else if let id {
            ConfirmStep(id: id, asking: asking, payMethods: form.list("pay_methods"), address: $address, addressNotes: $addressNotes, bank: $bank) {
                confirmed = true
            } back: {
                problem = nil
                step = "delivery"
            }
        }
    }

    private func doneView(_ f: Finished) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Glyph(ico: f.live ? .check : .clock, size: 34)
                    .foregroundStyle(Palette.brightInk)
                    .frame(width: 72, height: 72)
                    .background(f.live ? Palette.mint : Palette.sun, in: Circle())
                Text((f.live ? w?.done["live"] : w?.done["nearly"]) ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(f.message).font(Txt.body).foregroundStyle(Palette.muted)
                if f.live, let id {
                    PillButton(title: w?.done["see"] ?? "", wide: true) { nav.push(.listing(id: id)) }
                }
                PillButton(title: w?.done["mine"] ?? "", kind: .soft, wide: true) { nav.go(.myListings(tab: nil)) }
                PillButton(title: w?.done["another"] ?? "", kind: .soft, wide: true) { startAgain() }
            }
            .padding(Metrics.gutter)
        }
    }

    // MARK: a live listing, changed until the first bid (migration 57)

    /// Every part of it in one place, each part a tab, saved together.
    private func editView(_ id: Int64) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(w?.page["edit"] ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text((asking ? mine?.editNoteAsking : buyOnly ? mine?.editNoteBuy : mine?.editNote) ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                ChipRow(choices: Self.editSteps.map { (value: $0, label: w?.step($0) ?? $0) }, selected: step, edges: true) {
                    problem = nil
                    step = $0
                }
                stepBody
                if let problem { NoticeBox(text: problem) }
                if let fee {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(fee.text).font(Txt.body).foregroundStyle(Palette.ink)
                        PillButton(title: busy ? (w?.list["saving"] ?? "") : fee.account ? (app.words.invoicing?.edit(fee.due) ?? "") : Words.listPayAndSave(fee.due), wide: true) {
                            Task { await saveEdit(pay: fee.due) }
                        }
                        .disabled(busy)
                        PillButton(title: w?.list["keepPrice"] ?? "", kind: .white, wide: true) { self.fee = nil }
                            .disabled(busy)
                    }
                    .padding(16)
                    .filled(Palette.sunSoft, radius: 18)
                }
                if let saved {
                    VStack(alignment: .leading, spacing: 6) {
                        NoticeBox(text: saved, ok: true)
                        Button(w?.list["seeIt"] ?? "") { nav.push(.listing(id: id)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    }
                }
                PillButton(title: busy ? (w?.list["saving"] ?? "") : (w?.list["save"] ?? ""), wide: true) { Task { await saveEdit() } }
                PillButton(title: (w?.page["mine"] ?? "").replacingOccurrences(of: " ›", with: ""), kind: .soft, wide: true) { nav.go(.myListings(tab: "active")) }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    /// It has a bid, one has sold (Buy Now only: migration 89) or it has closed, so it stays as buyers saw it: what they
    /// can still do, and where.
    private func lockedView(_ id: Int64, state: String) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(w?.page["yours"] ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(mine?.edit[state == "bids" ? "edit_bids" : state == "sold" ? "edit_sold" : "edit_closed"] ?? "").font(Txt.body).foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .filled(Palette.sunSoft, radius: 18)
                Button(w?.page["seeListing"] ?? "") { nav.push(.listing(id: id)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                Button(w?.page["mine"] ?? "") { nav.go(.myListings(tab: nil)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                // its photos and video can still change once there's a bid or one has sold (the seller terms, section 3)
                if state == "bids" || state == "sold" {
                    PhotosStep(lotId: id, photos: $photos, video: $video, videoStore: videoStore, max: mediaMax, one: w?.ones[form.category] ?? "item", parts: parts) { EmptyView() }
                }
            }
            .padding(Metrics.gutter)
        }
    }

    /// Saves every part together, checked by the API in the website's words; a higher price band asks to pay the difference
    /// first, then `pay` is sent back to take it from the balance or put it on the account.
    private func saveEdit(pay: Double? = nil) async {
        guard let id, !busy else { return }
        // agreed to on the screen: it says whether the difference comes off the balance or goes on the business's account
        let account = pay != nil && fee?.account == true
        busy = true
        problem = nil
        saved = nil
        defer { busy = false }
        do {
            let d = try await app.api.saveEdit(id, form: form, template: template, parcel: app.keptParcel(parcel, carried: parts), pay: pay)
            fee = nil
            if let ends = d.endsAt { closes = ends }
            let state = form.text("state")
            let zone = app.shared.zone(state.isEmpty ? nil : state)
            saved = Words.listSaved(paid: d.paid > 0 ? Words.moneyAuto(d.paid) : nil, closes: d.extended && d.endsAt != nil ? Words.closeLabel(d.endsAt, zone: zone) : nil, account: account)
        } catch let f as APIFailure where f.code == "edit_fee" {
            fee = Fee(due: f.due ?? 0, text: f.message, account: f.account)
        } catch {
            fee = nil
            problem = member.words(error)
        }
    }

    // MARK: moving between steps

    /// Back a step and Continue (the API checks the step as it's saved); "Save and finish later" once there's a draft. A
    /// live listing's change is saved all together instead (editView).
    @ViewBuilder
    private func stepNav(next: String, action: @escaping () async -> Void) -> some View {
        if !editing {
            stepButtons(next: next, action: action)
        }
    }

    private func stepButtons(next: String, action: @escaping () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let problem { NoticeBox(text: problem) }
            PillButton(title: busy ? (w?.list["saving"] ?? "") : next, wide: true) {
                guard !busy else { return }
                Task { await action() }
            }
            Ends(under: 12) {
                Button(at > 0 ? "‹ \(w?.list["back"] ?? "")" : (w?.done["cancel"] ?? "")) {
                    problem = nil
                    if at > 0 { step = order[at - 1] } else { dismiss() }
                }
                .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            } second: {
                if id != nil, at > 0 {
                    Button(w?.done["later"] ?? "") {
                        Task { if await save(then: nil) { dismiss() } }
                    }
                    .font(Txt.strong).foregroundStyle(Palette.muted).buttonStyle(LinkStyle())
                }
            }
        }
        .padding(.top, 6)
    }

    /// Saves the step (a new draft the first time), checked by the API; then on to the next.
    @discardableResult
    private func save(then next: String?) async -> Bool {
        busy = true
        problem = nil
        defer { busy = false }
        do {
            let fresh = id == nil
            let kept = try await app.api.saveListing(id: id, step: step, form: form, template: template, parcel: app.keptParcel(parcel, carried: parts))
            id = kept
            // what a new draft can have: how many photos, whether its seller has a store on show (a part's video is a store's),
            // and the ways its price can show
            if fresh, let d = try? await app.api.listingDraft(kept) { (mediaMax, videoStore, ways) = (d.mediaMax, d.videoStore, d.priceWays) }
            if let next { step = next }
            return true
        } catch {
            problem = member.words(error)
            return false
        }
    }

    /// Photos are saved as they're added, so moving on needs no save.
    private func go(_ next: String) async {
        problem = nil
        step = next
    }

    private func load() async {
        guard !loaded else { return }
        if let draftId {
            do {
                let d = try await app.api.listingDraft(draftId)
                id = d.id
                form = d.form
                cameWithVin = !d.form.text("vin").isEmpty
                photos = d.photos
                mediaMax = d.mediaMax
                video = d.video
                videoStore = d.videoStore
                ways = d.priceWays
                template = d.shipTemplate
                parcel = ParcelDraft(d.parcel)
                confirmed = d.confirmed
                address = d.address
                addressNotes = d.addressNotes
                bank = d.bank ?? SellerBank()
                editState = d.editState
                locks = d.locks
                closes = d.closes
                listed = d.status != "draft" && d.editState == nil
                // a live listing opens on its details (its category stays, and it's listed already)
                step = opens ?? (d.confirmed && d.editState == nil ? "confirm" : "details")
            } catch {
                problem = member.words(error)
                form = blank()
            }
        } else {
            form = blank()
            // one from Value my car starts with its details filled in (migration 161): typed text like any other
            if let s = ListingStart(query: start) {
                for (key, text) in [("title", s.title), ("make", s.make), ("model", s.model), ("variant", s.variant), ("year", s.year), ("odometer", s.odometer)] { form.set(key, text) }
            }
        }
        if address.isEmpty, let p = member.profile, let street = p.street, !street.isEmpty {
            address = [street, [p.suburb, p.state, p.postcode].compactMap { $0 }.joined(separator: " ")].joined(separator: ", ")
        }
        loaded = true
    }

    /// The website's blank form, with where they live as where it is.
    private func blank() -> ListingForm {
        var f = ListingForm(w?.blank ?? [:])
        // a private seller's new listing takes offers unless they say otherwise (migration 150), as the reference site's does
        if member.profile?.isBusiness != true { f.set("takes_offers", flag: true) }
        if let p = member.profile {
            if let s = p.suburb, !s.isEmpty { f.set("suburb", s) }
            if let s = p.state, !s.isEmpty, (w?.states ?? []).contains(s) { f.set("state", s) }
            if let s = p.postcode, !s.isEmpty { f.set("postcode", s) }
        }
        return f
    }

    private func startAgain() {
        id = nil
        form = blank()
        cameWithVin = false
        photos = []
        video = nil
        template = nil
        parcel = ParcelDraft()
        confirmed = false
        finished = nil
        problem = nil
        says = nil
        listOpen = true
        filled = [:]
        step = "category"
    }

    // MARK: bindings into the form

    private func text(_ key: String) -> Binding<String> {
        Binding(get: { form.text(key) }, set: { form.set(key, $0) })
    }

    private func flag(_ key: String) -> Binding<Bool> {
        Binding(get: { form.flag(key) }, set: { form.set(key, flag: $0) })
    }
}

/// A category the title could go in (register section 105): its picture (a ute's own for a ute), its name and its kind.
private struct IdeaRow: View {
    let category: TyrebiterKit.Category
    let art: String
    let kind: String?
    let on: Bool

    var body: some View {
        Beside(gap: 14) {
            CarArt(type: art)
                .padding(.horizontal, 8)
                .frame(width: 104, height: 70)
                .background(Palette.backdrop(category.backdrop), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(category.label).font(Txt.strong).foregroundStyle(Palette.ink)
                if let kind { Text(kind).font(Txt.muted).foregroundStyle(Palette.muted) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }
        .padding(8)
        .filled(Palette.panel, radius: 22)
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(on ? Palette.ink : .clear, lineWidth: 3))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A box of longer text (a description), in the website's style.
struct LongText: View {
    let label: String
    var hint = ""
    @Binding var text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            TextEditor(text: $text)
                .font(Txt.body)
                .foregroundStyle(Palette.ink)
                .scrollContentBackground(.hidden)
                .padding(10)
                .frame(minHeight: 170)
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .fieldEdge()
                .accessibilityLabel(label)
            if !hint.isEmpty { Text(hint).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }
}

/// One choice of several (pick-up, how to pay), as a row with its circle: anything it costs on the right, or a line under it.
struct RadioRow: View {
    let label: String
    let on: Bool
    var detail: String? = nil
    var under: String? = nil
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            HStack(spacing: 12) {
                Circle().strokeBorder(on ? Palette.blue : Palette.muted, lineWidth: on ? 7 : 2).frame(width: 22, height: 22)
                Ends {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(label).font(Txt.body).foregroundStyle(Palette.ink)
                        if let under, !under.isEmpty { Text(under).font(Txt.small).foregroundStyle(Palette.muted) }
                    }
                    .multilineTextAlignment(.leading)
                } second: {
                    if let detail, !detail.isEmpty { Text(detail).font(Txt.strong).foregroundStyle(Palette.ink) }
                }
            }
            .padding(14)
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

/// A box to tick (a way to pay, a promise), as a row.
struct CheckRow: View {
    let label: String
    let on: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(alignment: .top, spacing: 12) {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(on ? Palette.blueFill : .clear)
                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(on ? Palette.blueFill : Palette.muted, lineWidth: 2))
                    .overlay { if on { Glyph(ico: .check, size: 14).foregroundStyle(.white) } }
                    .frame(width: 22, height: 22)
                Text(label).font(Txt.body).foregroundStyle(Palette.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

/// Photos (saved as they're added): the cover first, another made the cover, one removed; more from the library or
/// the camera, each redrawn on the phone first, which leaves out where and when it was taken.
struct PhotosStep<Nav: View>: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    let lotId: Int64?
    @Binding var photos: [ListingPhoto]
    /// Its YouTube video (migration 124), and whether a car part's can have one (a store on show).
    @Binding var video: String?
    let videoStore: Bool
    let max: Int
    let one: String
    let parts: Bool
    @ViewBuilder let nav: () -> Nav

    @State private var picked: [PhotosPickerItem] = []
    @State private var adding = 0
    @State private var problem: String?
    @State private var camera = false
    @State private var videoText = ""
    @State private var videoBusy: String?
    @State private var videoProblem: String?
    @State private var videoSaid: String?

    private var w: SellWords? { app.words.sell }
    private var vw: VideoWords? { app.words.video }
    /// The photos it has room for: its photos and video together are the listing's most.
    private var photoMax: Int { Swift.max(max - (video == nil ? 0 : 1), 0) }
    private var room: Int { Swift.max(photoMax - photos.count, 0) }

    var body: some View {
        // the picker's label is drawn apart from this view (a Sendable closure): it gets its words, not the view
        let choose = w?.photos["choose"] ?? ""
        VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["photos"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(Words.listPhotosLine(max: max, one: one, parts: parts)).font(Txt.muted).foregroundStyle(Palette.muted)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 8)], spacing: 8) {
                ForEach(Array(photos.enumerated()), id: \.element.id) { i, p in
                    thumb(p, i)
                }
            }
            if adding > 0 { Text(Words.listAdding(adding)).font(Txt.strong).foregroundStyle(Palette.ink) }
            if let problem { NoticeBox(text: problem) }
            if lotId == nil {
                Text(w?.list["photosFirst"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            } else if room == 0 {
                Text(video != nil ? (vw?.noRoom(max) ?? "") : Words.listPhotosMost(max)).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                Beside {
                    PhotosPicker(selection: $picked, maxSelectionCount: room, matching: .images) { [choose] in
                        Label(choose, systemImage: "photo.on.rectangle")
                            .font(Txt.strong).foregroundStyle(Palette.onInk)
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .frame(maxWidth: .infinity, minHeight: 52)
                            .background(Palette.ink, in: PillShape())
                    }
                    .disabled(adding > 0)
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        PillButton(title: w?.photos["camera"] ?? "", kind: .soft, icon: .camera, wide: true) { camera = true }
                            .disabled(adding > 0)
                    }
                }
            }
            Text(w?.list["photosPrivacy"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            if lotId != nil, let vw { videoPart(vw) }
            nav()
        }
        .onChange(of: photos.count) { was, now in
            aloud(now > was ? "Photo \(now) added." : "Photo removed. \(now == 0 ? "None left" : "\(now) left").", inTurn: true)
        }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            Task {
                var raw: [Data] = []
                for item in items { if let d = try? await item.loadTransferable(type: Data.self) { raw.append(d) } }
                picked = []
                await upload(raw.compactMap { UIImage(data: $0) })
            }
        }
        .fullScreenCover(isPresented: $camera) {
            CameraPicker { image in
                if let image { Task { await upload([image]) } }
                camera = false
            }
            .ignoresSafeArea()
        }
    }

    /// Its YouTube video (migration 124), the reference site's Photos & video: a link pasted and checked (the API asks YouTube), the
    /// video then opened on YouTube or taken off. It counts as one of its photos and videos; a car part's is a store's.
    private func videoPart(_ vw: VideoWords) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(vw["title"]).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(vw["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
            if let id = video {
                Ends(under: 8) {
                    Button("▶ " + vw["open"]) { if let u = VideoWords.watch(id) { openURL(u) } }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                } second: {
                    PillButton(title: videoBusy == "remove" ? vw["removing"] : vw["remove"], kind: .soft, height: 44) { Task { await saveVideo("", doing: "remove") } }
                        .disabled(videoBusy != nil)
                }
            } else if !VideoWords.open(parts: parts, store: videoStore) {
                Text(vw["parts"]).font(Txt.small).foregroundStyle(Palette.muted)
            } else if photos.count >= max {
                Text(vw.noRoom(max)).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                FieldBox(label: vw["field"], text: $videoText, hint: vw["hint"], kind: .url, placeholder: vw["placeholder"])
                PillButton(title: videoBusy == "add" ? vw["adding"] : vw["add"], kind: .dark, wide: true) { Task { await addVideo(vw) } }
                    .disabled(videoText.trimmingCharacters(in: .whitespaces).isEmpty || videoBusy != nil)
                Text(vw["rules"]).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if let videoProblem { NoticeBox(text: videoProblem) }
            if let videoSaid { NoticeBox(text: videoSaid, ok: true) }
        }
    }

    /// The link pasted: read here first (only YouTube's), then the API asks YouTube and the database keeps it.
    private func addVideo(_ vw: VideoWords) async {
        videoProblem = nil
        videoSaid = nil
        guard vw.id(videoText) != nil else {
            videoProblem = vw["notYouTube"]
            return
        }
        await saveVideo(videoText.trimmingCharacters(in: .whitespacesAndNewlines), doing: "add")
    }

    private func saveVideo(_ link: String, doing: String) async {
        guard let lotId, videoBusy == nil else { return }
        videoProblem = nil
        videoSaid = nil
        videoBusy = doing
        defer { videoBusy = nil }
        do {
            let d = try await app.api.setVideo(lotId: lotId, video: link)
            video = d.video
            if d.video != nil { videoText = "" }
            videoSaid = d.said
        } catch {
            videoProblem = member.words(error)
        }
    }

    /// (each button as big as a finger, whatever's drawn, and called what it's for and which photo)
    private func thumb(_ p: ListingPhoto, _ i: Int) -> some View {
        ZStack(alignment: .topTrailing) {
            RemotePhoto(url: p.url.hasPrefix("/") ? app.web(p.url).absoluteString : p.url, placeholder: Palette.panel)
            .frame(minWidth: 100, maxWidth: .infinity, minHeight: 100, maxHeight: 100)
            .clipped()
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(alignment: .bottomLeading) {
                if i == 0 {
                    Text(w?.list["cover"] ?? "").font(Txt.small).foregroundStyle(Palette.onInk).padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Palette.ink, in: Capsule()).padding(6)
                } else {
                    Button { Task { await makeCover(p) } } label: {
                        Text(w?.photos["makeCover"] ?? "")
                            .font(Txt.small).foregroundStyle(Palette.ink).padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Palette.card, in: Capsule()).padding(6)
                            .frame(minHeight: 44, alignment: .bottom).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("\(w?.photos["makeCover"] ?? ""), photo \(i + 1)")
                }
            }
            Button { Task { await remove(p) } } label: {
                Glyph(ico: .close, size: 14).foregroundStyle(.white).frame(width: 28, height: 28).background(Palette.night.opacity(0.8), in: Circle())
                    .padding(6).frame(width: 44, height: 44, alignment: .topTrailing).contentShape(Rectangle())
            }
            .accessibilityLabel("\(w?.photos["remove"] ?? "") \(i + 1)")
        }
    }

    /// Each picture redrawn here (at most 2,400 pixels across) and sent as a JPEG, one at a time.
    private func upload(_ images: [UIImage]) async {
        guard let lotId else { return }
        problem = nil
        adding = Swift.min(images.count, room)
        for image in images.prefix(room) {
            guard let jpeg = Self.redrawn(image) else {
                problem = w?.list["photoUnreadable"]
                continue
            }
            do {
                let photo = try await app.api.addListingPhoto(lotId: lotId, jpeg: jpeg)
                photos.append(photo)
            } catch {
                problem = member.words(error)
                break
            }
            adding = Swift.max(adding - 1, 0)
        }
        adding = 0
    }

    static func redrawn(_ image: UIImage) -> Data? {
        let longest = Swift.max(image.size.width, image.size.height)
        guard longest > 0 else { return nil }
        let scale = Swift.min(1, 2400 / longest)
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return drawn.jpegData(compressionQuality: 0.85)
    }

    private func remove(_ p: ListingPhoto) async {
        guard let lotId else { return }
        problem = nil
        do {
            try await app.api.removeListingPhoto(lotId: lotId, id: p.id)
            photos.removeAll { $0.id == p.id }
        } catch {
            problem = member.words(error)
        }
    }

    private func makeCover(_ p: ListingPhoto) async {
        guard let lotId else { return }
        let order = [p] + photos.filter { $0.id != p.id }
        photos = order.enumerated().map { i, x in ListingPhoto(id: x.id, path: x.path, sort: i, url: x.url) }
        do {
            try await app.api.orderListingPhotos(lotId: lotId, order: order.map(\.id))
        } catch {
            problem = member.words(error)
        }
    }
}

/// The phone's camera, for a photo of what they're listing (nil: they cancelled).
struct CameraPicker: UIViewControllerRepresentable {
    let took: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    @MainActor
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            parent.took(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.took(nil) }
    }
}

/// The last step before how it's shown: a member name (if they haven't one), where it is and the account their buyer
/// pays (an auction only: with an asking price the seller gives them to the buyer they agree a sale with), who's selling
/// (their membership, migration 87: never asked here), the seller's promises and the seller terms.
struct ConfirmStep: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let id: Int64
    let asking: Bool
    let payMethods: [String]
    @Binding var address: String
    @Binding var addressNotes: String
    @Binding var bank: SellerBank
    let confirmed: () -> Void
    let back: () -> Void

    @State private var memberName = ""
    @State private var acks: Set<String> = []
    @State private var agree = false
    @State private var busy = false
    @State private var problem: String?

    private var w: SellWords? { app.words.sell }
    private var needsBank: Bool { !asking && payMethods.contains { $0 == "bank" || $0 == "payid" } }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["confirm"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if (member.me?.memberName ?? "").isEmpty {
                FieldBox(label: w?.list["memberName"] ?? "", text: $memberName, hint: w?.list["memberNameHint"], kind: .name)
            }
            if asking {
                Text(w?.list["askingPrivate"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
            } else {
                FieldBox(label: w?.list["address"] ?? "", text: $address, hint: w?.list["addressHint"], kind: .street)
                FieldBox(label: w?.list["directions"] ?? "", text: $addressNotes, placeholder: w?.list["directionsExample"] ?? "")
            }
            if needsBank {
                Text(w?.list["account"] ?? "").font(Txt.title).foregroundStyle(Palette.ink)
                FieldBox(label: w?.list["accountName"] ?? "", text: $bank.name, kind: .name)
                FieldBox(label: w?.list["bsb"] ?? "", text: $bank.bsb, kind: .number, placeholder: "000-000")
                FieldBox(label: w?.list["accountNumber"] ?? "", text: $bank.account, kind: .number)
                if payMethods.contains("payid") {
                    FieldBox(label: w?.list["payid"] ?? "", text: $bank.payid, placeholder: w?.list["payidExample"] ?? "")
                }
                Text(w?.list["accountHint"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            }
            if let ms = app.words.account?.membership {
                if member.profile?.isBusiness == true {
                    Text(Words.sellingAsLine(member.profile?.companyName, words: ms)).font(Txt.small).foregroundStyle(Palette.ink2)
                } else {
                    Text(ms["sellingPrivate"]).font(Txt.small).foregroundStyle(Palette.ink2)
                    Button("\(ms["sellingSwitch"]) ›") { nav.go(.details) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            }
            Text(w?.list["promises"] ?? "").font(Txt.title).foregroundStyle(Palette.ink)
            ForEach(w?.acks ?? [], id: \.key) { a in
                CheckRow(label: a.text, on: acks.contains(a.key)) {
                    if acks.contains(a.key) { acks.remove(a.key) } else { acks.insert(a.key) }
                }
            }
            let terms = w?.list.list("terms") ?? []
            CheckRow(label: terms.joined(), on: agree) { agree.toggle() }
            if terms.count == 3 {
                Button(terms[1]) { nav.go(.legal(doc: "seller-terms", anchor: nil)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            if let problem { NoticeBox(text: problem) }
            PillButton(title: busy ? (w?.list["saving"] ?? "") : (w?.list["confirmGo"] ?? ""), wide: true) {
                guard !busy else { return }
                Task { await confirm() }
            }
            Button("‹ \(w?.list["back"] ?? "")", action: back).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
        }
    }

    private func confirm() async {
        busy = true
        problem = nil
        defer { busy = false }
        do {
            try await app.api.confirmListing(id, ListingConfirm(
                acknowledgements: Array(acks), agree: agree, address: address, addressNotes: addressNotes, bank: bank, memberName: memberName))
            if !memberName.isEmpty { _ = await member.load() }
            confirmed()
        } catch {
            problem = member.words(error)
        }
    }
}
