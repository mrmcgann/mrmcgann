import PhotosUI
import SwiftUI
import TyrebiterKit
import UIKit

/// List an item, the Trade Me way, in the app (migration 52; phase 3, part 3): a category and its kind, the details,
/// photos, the price (an auction, or an asking price: migration 64), pick-up and payment, then the seller's promises and
/// how it's shown, paid from the balance; it goes live straight away. Each step is saved as a draft as it's done and the
/// API checks it in the website's words, so a draft can be finished here or on the website. Every word is the website's
/// (shared.json "words.sell").
struct ListItemView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let draftId: Int64?

    @State private var id: Int64?
    @State private var form = ListingForm()
    @State private var photos: [ListingPhoto] = []
    @State private var mediaMax = 10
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

    struct Finished: Equatable {
        var live: Bool
        var message: String
    }

    private var w: SellWords? { app.words.sell }
    private var order: [String] { w.map { $0.steps.map(\.value) } ?? ["category", "details", "photos", "price", "delivery", "confirm"] }
    private var at: Int { order.firstIndex(of: step) ?? 0 }
    private var parts: Bool { app.shared.category(form.category)?.parts ?? false }
    private var asking: Bool { form.text("sale") == "classified" && !parts }

    var body: some View {
        content
            .background(Palette.bg)
            .navigationTitle("List an item")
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
                            Button(w?.gate["authLink"] ?? "") { nav.go(.balance) }.font(Txt.strong).foregroundStyle(Palette.blue)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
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
        case "photos": PhotosStep(lotId: id, photos: $photos, max: mediaMax, one: w?.ones[form.category] ?? "item", parts: parts) {
            stepNav(next: w?.list["next"] ?? "") { await go("price") }
        }
        case "price": priceStep
        case "delivery": deliveryStep
        default: confirmStep
        }
    }

    // MARK: the steps

    private var categoryStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(w?.list["category"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 136), spacing: 10)], spacing: 10) {
                ForEach(app.shared.categories) { c in
                    Button {
                        if form.category != c.key { form.set("kind", "") }
                        form.set("category", c.key)
                        problem = nil
                    } label: {
                        CategoryTile(category: c, live: nil)
                            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(form.category == c.key ? Palette.ink : .clear, lineWidth: 3))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(form.category == c.key ? .isSelected : [])
                }
            }
            if let kinds = w?.kinds[form.category], !kinds.isEmpty {
                Text(Words.listKind(w?.ones[form.category] ?? "item")).font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: kinds.map { (value: $0.value, label: $0.label) }, selected: form.text("kind")) { form.set("kind", $0) }
            }
            stepNav(next: w?.list["next"] ?? "") { await save(then: "details") }
        }
    }

    private var detailsStep: some View {
        let fields = w?.fields[form.category] ?? []
        let suggestion = Words.suggestTitle(year: form.text("year"), make: form.text("make"), model: form.text("model"), variant: form.text("variant"), parts: parts)
        return VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["details"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ForEach(fields) { f in field(f) }
            if form.text("registration") == "registered" {
                FieldBox(label: w?.list["plate"] ?? "", text: text("rego_plate"))
                FieldBox(label: w?.list["regoExpiry"] ?? "", text: text("rego_expiry"), placeholder: "YYYY-MM-DD")
            }
            VStack(alignment: .leading, spacing: 6) {
                FieldBox(label: w?.list["title"] ?? "", text: text("title"), hint: w?.list["titleHint"],
                         placeholder: Words.listTitleExample(parts: parts, suggestion: suggestion))
                if !suggestion.isEmpty, suggestion != form.text("title") {
                    Button(Words.listTakeTitle(suggestion)) { form.set("title", suggestion) }.font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
            LongText(label: w?.list["description"] ?? "", hint: w?.list["descriptionHint"] ?? "", text: text("description"))
            FieldBox(label: w?.list["suburb"] ?? "", text: text("suburb"), kind: .suburb)
            VStack(alignment: .leading, spacing: 8) {
                Text(w?.list["state"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: (w?.states ?? []).map { (value: $0, label: $0) }, selected: form.text("state")) { form.set("state", $0) }
            }
            FieldBox(label: w?.list["postcode"] ?? "", text: text("postcode"), kind: .postcode)
            Text(w?.list["where"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            stepNav(next: w?.list["next"] ?? "") { await save(then: "photos") }
        }
    }

    /// One of a category's details: typed, or picked from its choices.
    @ViewBuilder
    private func field(_ f: ListField) -> some View {
        if f.input == "choice" {
            VStack(alignment: .leading, spacing: 8) {
                Text(f.label).font(Txt.label).foregroundStyle(Palette.ink)
                ChipRow(choices: f.choices.map { (value: $0.value, label: $0.label) }, selected: form.text(f.key)) { form.set(f.key, $0) }
            }
        } else {
            FieldBox(label: f.label, text: text(f.key), hint: f.hint.isEmpty ? nil : f.hint,
                     kind: f.input == "number" ? .number : f.input == "decimal" ? .decimal : .text, placeholder: f.placeholder)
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
        let saleChoices: [(value: String, label: String)] = (w?.saleKinds ?? []).map { (value: $0.key, label: $0.label) }
        let closes = Words.closeLabel(Words.closeAt(app.now(), days: days, hour: hour, zone: zone), zone: zone)
        return VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["price"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: 8) {
                Text(w?.list["saleHow"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                if parts {
                    Text(w?.list["partsAuction"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                } else {
                    ChipRow(choices: saleChoices, selected: asking ? "classified" : "auction") { form.set("sale", $0) }
                    Text(w?.saleKinds.first { $0.key == (asking ? "classified" : "auction") }?.detail ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            if asking {
                FieldBox(label: w?.list["asking"] ?? "", text: text("asking_price"), hint: w?.list["askingHint"], kind: .number)
                Toggle(w?.list["nearOffer"] ?? "", isOn: flag("near_offer")).font(Txt.body).tint(Palette.blue)
                Toggle(w?.list["showPhone"] ?? "", isOn: flag("show_phone")).font(Txt.body).tint(Palette.blue)
                Text(Words.listShowPhoneHint(Words.phoneShown(member.profile?.mobile ?? ""))).font(Txt.small).foregroundStyle(Palette.muted)
                Text(Words.listAskingRuns(askingDays)).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                FieldBox(label: w?.list["start"] ?? "", text: text("start_price"), hint: w?.list["startHint"], kind: .number)
                FieldBox(label: w?.list["reserve"] ?? "", text: text("reserve"), hint: w?.list["reserveHint"], kind: .number)
                FieldBox(label: w?.list["buyNow"] ?? "", text: text("buy_now"), hint: w?.list["buyNowHint"], kind: .number)
                VStack(alignment: .leading, spacing: 8) {
                    Text(w?.list["runs"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    ChipRow(choices: dayChoices, selected: days) { form.set("run_days", String($0)) }
                    Text(w?.list["closesAt"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
                    ChipRow(choices: hourChoices, selected: hour) { form.set("end_hour", String($0)) }
                    Text(Words.listClosesLine(closes)).font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            stepNav(next: w?.list["next"] ?? "") { await save(then: "delivery") }
        }
        .task { askingDays = await app.api.classifiedDays() }
    }

    private var deliveryStep: some View {
        let methods = form.list("pay_methods")
        return VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["delivery"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w?.list["pickup"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(w?.pickups ?? [], id: \.value) { p in
                RadioRow(label: p.label, on: form.text("pickup") == p.value) { form.set("pickup", p.value) }
            }
            Text(w?.list["shipping"] ?? "").font(Txt.label).foregroundStyle(Palette.ink)
            ForEach(Array(form.shipping.enumerated()), id: \.offset) { i, _ in
                HStack(alignment: .bottom, spacing: 10) {
                    FieldBox(label: w?.list["shipping"] ?? "", text: shipBinding(i, label: true), placeholder: w?.list["shipWhere"] ?? "")
                    FieldBox(label: "$", text: shipBinding(i, label: false), kind: .decimal).frame(width: 96)
                    Button(w?.list["remove"] ?? "") { var list = form.shipping; list.remove(at: i); form.shipping = list }
                        .font(Txt.strong).foregroundStyle(Palette.badInk).padding(.bottom, 16)
                }
            }
            if form.shipping.count < 6 {
                Button(w?.list["addShip"] ?? "") { form.shipping = form.shipping + [(label: "", cost: "")] }.font(Txt.strong).foregroundStyle(Palette.blue)
            }
            Toggle(w?.list["shipArrange"] ?? "", isOn: flag("ship_arrange")).font(Txt.body).tint(Palette.blue)
            Text(w?.list["shipHint"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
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
    }

    @ViewBuilder
    private var confirmStep: some View {
        if confirmed, let id {
            VStack(alignment: .leading, spacing: 14) {
                Text(w?.done["plan"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(w?.done["planLine"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                Button(w?.done["changeDetails"] ?? "") { problem = nil; step = "details" }.font(Txt.strong).foregroundStyle(Palette.blue)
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
                    .frame(width: 72, height: 72)
                    .background(f.live ? Palette.mint : Palette.sun, in: Circle())
                Text((f.live ? w?.done["live"] : w?.done["nearly"]) ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(f.message).font(Txt.body).foregroundStyle(Palette.muted)
                if f.live, let id {
                    PillButton(title: w?.done["see"] ?? "", wide: true) { nav.push(.listing(id: id)) }
                }
                PillButton(title: w?.done["mine"] ?? "", kind: .soft, wide: true) { openURL(app.web("/sell/dashboard")) }
                PillButton(title: w?.done["another"] ?? "", kind: .soft, wide: true) { startAgain() }
            }
            .padding(Metrics.gutter)
        }
    }

    // MARK: moving between steps

    /// Back a step and Continue (the API checks the step as it's saved); "Save and finish later" once there's a draft.
    private func stepNav(next: String, action: @escaping () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let problem { NoticeBox(text: problem) }
            PillButton(title: busy ? (w?.list["saving"] ?? "") : next, wide: true) {
                guard !busy else { return }
                Task { await action() }
            }
            HStack {
                Button(at > 0 ? "‹ \(w?.list["back"] ?? "")" : (w?.done["cancel"] ?? "")) {
                    problem = nil
                    if at > 0 { step = order[at - 1] } else { dismiss() }
                }
                .font(Txt.strong).foregroundStyle(Palette.blue)
                Spacer()
                if id != nil, at > 0 {
                    Button(w?.done["later"] ?? "") {
                        Task { if await save(then: nil) { dismiss() } }
                    }
                    .font(Txt.strong).foregroundStyle(Palette.muted)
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
            id = try await app.api.saveListing(id: id, step: step, form: form)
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
                photos = d.photos
                mediaMax = d.mediaMax
                confirmed = d.confirmed
                address = d.address
                addressNotes = d.addressNotes
                bank = d.bank ?? SellerBank()
                listed = d.status != "draft"
                step = d.confirmed ? "confirm" : "details"
            } catch {
                problem = member.words(error)
                form = blank()
            }
        } else {
            form = blank()
        }
        if address.isEmpty, let p = member.profile, let street = p.street, !street.isEmpty {
            address = [street, [p.suburb, p.state, p.postcode].compactMap { $0 }.joined(separator: " ")].joined(separator: ", ")
        }
        loaded = true
    }

    /// The website's blank form, with where they live as where it is.
    private func blank() -> ListingForm {
        var f = ListingForm(w?.blank ?? [:])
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
        photos = []
        confirmed = false
        finished = nil
        problem = nil
        step = "category"
    }

    // MARK: bindings into the form

    private func text(_ key: String) -> Binding<String> {
        Binding(get: { form.text(key) }, set: { form.set(key, $0) })
    }

    private func flag(_ key: String) -> Binding<Bool> {
        Binding(get: { form.flag(key) }, set: { form.set(key, flag: $0) })
    }

    private func shipBinding(_ i: Int, label: Bool) -> Binding<String> {
        Binding(get: {
            let list = form.shipping
            return i < list.count ? (label ? list[i].label : list[i].cost) : ""
        }, set: { v in
            var list = form.shipping
            guard i < list.count else { return }
            if label { list[i].label = v } else { list[i].cost = v }
            form.shipping = list
        })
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
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityLabel(label)
            if !hint.isEmpty { Text(hint).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }
}

/// One choice of several (pick-up), as a row with its circle.
struct RadioRow: View {
    let label: String
    let on: Bool
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            HStack(spacing: 12) {
                Circle().strokeBorder(on ? Palette.blue : Palette.line, lineWidth: on ? 7 : 2).frame(width: 22, height: 22)
                Text(label).font(Txt.body).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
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
                    .fill(on ? Palette.blue : .clear)
                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(on ? Palette.blue : Palette.line, lineWidth: 2))
                    .overlay { if on { Glyph(ico: .check, size: 14).foregroundStyle(.white) } }
                    .frame(width: 22, height: 22)
                Text(label).font(Txt.body).foregroundStyle(Palette.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

/// Photos (saved as they're added): the cover first, another made the cover, one removed; more from the library or
/// the camera, each redrawn on the phone first, which leaves out where and when it was taken.
struct PhotosStep<Nav: View>: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let lotId: Int64?
    @Binding var photos: [ListingPhoto]
    let max: Int
    let one: String
    let parts: Bool
    @ViewBuilder let nav: () -> Nav

    @State private var picked: [PhotosPickerItem] = []
    @State private var adding = 0
    @State private var problem: String?
    @State private var camera = false

    private var w: SellWords? { app.words.sell }
    private var room: Int { Swift.max(max - photos.count, 0) }

    var body: some View {
        // the picker's label is drawn apart from this view (a Sendable closure): it gets its words, not the view
        let choose = w?.photos["choose"] ?? ""
        VStack(alignment: .leading, spacing: 16) {
            Text(w?.list["photos"] ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(Words.listPhotosLine(max: max, one: one, parts: parts)).font(Txt.muted).foregroundStyle(Palette.muted)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 8)], spacing: 8) {
                ForEach(Array(photos.enumerated()), id: \.element.id) { i, p in
                    thumb(p, cover: i == 0)
                }
            }
            if adding > 0 { Text(Words.listAdding(adding)).font(Txt.strong).foregroundStyle(Palette.ink) }
            if let problem { NoticeBox(text: problem) }
            if lotId == nil {
                Text(w?.list["photosFirst"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            } else if room == 0 {
                Text(Words.listPhotosMost(max)).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                HStack(spacing: 10) {
                    PhotosPicker(selection: $picked, maxSelectionCount: room, matching: .images) { [choose] in
                        Label(choose, systemImage: "photo.on.rectangle")
                            .font(Txt.strong).foregroundStyle(.white)
                            .frame(maxWidth: .infinity, minHeight: 52)
                            .background(Palette.ink, in: Capsule())
                    }
                    .disabled(adding > 0)
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        PillButton(title: w?.photos["camera"] ?? "", kind: .soft, icon: .camera, wide: true) { camera = true }
                            .disabled(adding > 0)
                    }
                }
            }
            Text(w?.list["photosPrivacy"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            nav()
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

    private func thumb(_ p: ListingPhoto, cover: Bool) -> some View {
        ZStack(alignment: .topTrailing) {
            AsyncImage(url: URL(string: p.url.hasPrefix("/") ? app.web(p.url).absoluteString : p.url)) { phase in
                if let image = phase.image { image.resizable().scaledToFill() } else { Palette.panel }
            }
            .frame(minWidth: 100, maxWidth: .infinity, minHeight: 100, maxHeight: 100)
            .clipped()
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(alignment: .bottomLeading) {
                if cover {
                    Text(w?.list["cover"] ?? "").font(Txt.small).foregroundStyle(.white).padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Palette.ink, in: Capsule()).padding(6)
                } else {
                    Button(w?.photos["makeCover"] ?? "") { Task { await makeCover(p) } }
                        .font(Txt.small).foregroundStyle(Palette.ink).padding(.horizontal, 8).padding(.vertical, 3)
                        .background(.white, in: Capsule()).padding(6)
                }
            }
            Button { Task { await remove(p) } } label: {
                Glyph(ico: .close, size: 14).foregroundStyle(.white).frame(width: 28, height: 28).background(Palette.ink.opacity(0.8), in: Circle())
            }
            .padding(6)
            .accessibilityLabel(w?.photos["remove"] ?? "")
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
/// pays (an auction only: with an asking price the seller gives them to the buyer they agree a sale with), selling as a
/// business, the seller's promises and the seller terms.
struct ConfirmStep: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    let id: Int64
    let asking: Bool
    let payMethods: [String]
    @Binding var address: String
    @Binding var addressNotes: String
    @Binding var bank: SellerBank
    let confirmed: () -> Void
    let back: () -> Void

    @State private var memberName = ""
    @State private var business = false
    @State private var gst = false
    @State private var abn = ""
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
            CheckRow(label: w?.list["business"] ?? "", on: business) { business.toggle() }
            if business {
                CheckRow(label: w?.list["gst"] ?? "", on: gst) { gst.toggle() }
                FieldBox(label: w?.list["abn"] ?? "", text: $abn, kind: .number)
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
                Button(terms[1]) { openURL(app.web("/seller-agreement")) }.font(Txt.strong).foregroundStyle(Palette.blue)
            }
            if let problem { NoticeBox(text: problem) }
            PillButton(title: busy ? (w?.list["saving"] ?? "") : (w?.list["confirmGo"] ?? ""), wide: true) {
                guard !busy else { return }
                Task { await confirm() }
            }
            Button("‹ \(w?.list["back"] ?? "")", action: back).font(Txt.strong).foregroundStyle(Palette.blue)
        }
        .onAppear {
            if abn.isEmpty, let a = member.profile?.abn { abn = a }
            if !business, !(member.profile?.companyName ?? "").isEmpty { business = true }
        }
    }

    private func confirm() async {
        busy = true
        problem = nil
        defer { busy = false }
        do {
            try await app.api.confirmListing(id, ListingConfirm(
                acknowledgements: Array(acks), agree: agree, address: address, addressNotes: addressNotes, bank: bank,
                business: business, abn: abn, gst: gst, memberName: memberName))
            if !memberName.isEmpty { _ = await member.load() }
            confirmed()
        } catch {
            problem = member.words(error)
        }
    }
}
