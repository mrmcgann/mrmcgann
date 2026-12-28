import SwiftUI
import TyrebiterKit
import UIKit

/// The seller's shipping templates (migrations 92 to 94), the website's page in the app: their pick-up and shipping under a
/// name, how quickly they send it and how long each way takes, each with how many of their listings are on it. Made and
/// changed in a sheet of its own, put on many listings at once, and deleted, asked on the page.
struct ShippingTemplatesView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @State private var templates: [ShippingTemplate]?
    @State private var failed = false
    @State private var editing: Editing?
    /// The one asked about before it's deleted, and the one going on listings, with their open listings and the ones ticked.
    @State private var asking: Int64?
    @State private var using: Int64?
    @State private var listings: [TemplateListing]?
    @State private var ticked: Set<Int64> = []
    @State private var busy = false
    @State private var error: String?
    @State private var said: String?

    /// A new one, or one of theirs to change.
    private struct Editing: Identifiable {
        let id = UUID()
        let draft: TemplateDraft
        let parcel: ParcelDraft
        let title: String
    }

    private var w: TemplateWords? { app.words.templates }
    /// The seller's own state's city: a cut-off's on its clock.
    private var zone: String { app.shared.zone(member.profile?.state).name }

    var body: some View {
        ScrollView {
            if let w {
                VStack(alignment: .leading, spacing: 16) {
                    Text(w["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
                    if let said { NoticeBox(text: said, ok: true) }
                    if let error, asking == nil, using == nil { NoticeBox(text: error) }
                    if let templates {
                        mine(templates, w)
                    } else if failed {
                        CantReach { failed = false; Task { await load() } }
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(w?["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task { await load() }
        .sheet(item: $editing) { e in
            if let w {
                TemplateEditor(w: w, title: e.title, zone: zone, draft: e.draft, parcel: e.parcel) { change in
                    templates = change.templates
                    editing = nil
                    said = w.saved(changed: change.changed, kept: change.kept)
                } close: { editing = nil }
            }
        }
        .onChange(of: said) { _, now in
            // done, and the page has changed: VoiceOver says so
            if let now, !now.isEmpty { UIAccessibility.post(notification: .announcement, argument: now) }
        }
    }

    @ViewBuilder
    private func mine(_ all: [ShippingTemplate], _ w: TemplateWords) -> some View {
        if all.isEmpty {
            EmptyBox(title: w["none"], sub: "") { PillButton(title: w["make"], wide: true) { start(nil, w) } }
        } else {
            if all.count < w.limits.max { PillButton(title: w["make"], wide: true) { start(nil, w) } }
            Text(w["max"]).font(Txt.small).foregroundStyle(Palette.muted)
        }
        ForEach(all) { box($0, w) }
    }

    /// One template: its name, how many listings are on it, how a listing on it reads, and what can be done with it.
    private func box(_ t: ShippingTemplate, _ w: TemplateWords) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(t.name).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w.on(t.listings)).font(Txt.label).foregroundStyle(Palette.muted)
            TemplateReads(template: t, zone: zone)
            if asking == t.id {
                Text(w.removeAsk(t.listings)).font(Txt.strong).foregroundStyle(Palette.ink)
                if let error { NoticeBox(text: error) }
                PillButton(title: busy ? w["removing"] : w["removeYes"], kind: .danger, wide: true) { Task { await delete(t, w) } }.disabled(busy)
                PillButton(title: w["keep"], kind: .white, wide: true) { asking = nil; error = nil }.disabled(busy)
            } else if using == t.id {
                useOn(t, w)
            } else {
                HStack(spacing: 10) {
                    PillButton(title: w["edit"], kind: .white, wide: true, height: 46) { start(t, w) }
                    PillButton(title: w["use"], kind: .white, wide: true, height: 46) { Task { await use(t) } }
                }
                Button(w["remove"]) {
                    (asking, using, said, error) = (t.id, nil, nil, nil)
                }
                .font(Txt.strong).foregroundStyle(Palette.badInk)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    /// Putting it on their listings: the open ones to tick, those with a bid or a sale left as they are.
    @ViewBuilder
    private func useOn(_ t: ShippingTemplate, _ w: TemplateWords) -> some View {
        Text(w["useTitle", ["name": t.name]]).font(Txt.strong).foregroundStyle(Palette.ink)
        Text(w["useLead"]).font(Txt.small).foregroundStyle(Palette.muted)
        if let error { NoticeBox(text: error) }
        if let listings {
            if listings.isEmpty {
                Text(w["noListings"]).font(Txt.muted).foregroundStyle(Palette.muted)
            } else {
                Button(w["all"]) { ticked = Set(listings.filter(\.can).map(\.id)) }.font(Txt.strong).foregroundStyle(Palette.blue)
                ForEach(listings) { l in
                    let why = note(l, on: t, w)
                    VStack(alignment: .leading, spacing: 0) {
                        CheckRow(label: (l.title.isEmpty ? "#\(l.id)" : l.title) + (l.stockRef.map { $0.isEmpty ? "" : " (\($0))" } ?? ""), on: ticked.contains(l.id)) {
                            if ticked.contains(l.id) { ticked.remove(l.id) } else { ticked.insert(l.id) }
                        }
                        .disabled(!l.can)
                        .opacity(l.can ? 1 : 0.6)
                        if !why.isEmpty { Text(why).font(Txt.small).foregroundStyle(Palette.muted).padding(.leading, 34) }
                    }
                }
                PillButton(title: w.useGo(ticked.count), kind: .dark, wide: true) { Task { await apply(t, w) } }.disabled(busy || ticked.isEmpty)
            }
        } else if busy {
            LoadingView()
        }
        PillButton(title: w["cancel"], kind: .white, wide: true) { using = nil; error = nil }.disabled(busy && listings != nil)
    }

    /// Why it can't go on one, or the template it's on already.
    private func note(_ l: TemplateListing, on t: ShippingTemplate, _ w: TemplateWords) -> String {
        if !l.can { return w["cant"] }
        if l.template == t.id { return w["onIt"] }
        if let other = templates?.first(where: { $0.id == l.template }) { return w["onOther", ["name": other.name]] }
        return l.status == "draft" ? w["draft"] : ""
    }

    // MARK: the calls

    private func load() async {
        do {
            templates = try await app.api.shippingTemplates().templates
            failed = false
        } catch {
            _ = member.words(error)
            if templates == nil { failed = true }
        }
    }

    private func start(_ t: ShippingTemplate?, _ w: TemplateWords) {
        (said, error, asking, using) = (nil, nil, nil, nil)
        editing = Editing(draft: t.map { TemplateDraft($0) } ?? TemplateDraft(blank: w.blank), parcel: ParcelDraft(t?.parcel), title: t.map { "\(w["edit"]): \($0.name)" } ?? w["make"])
    }

    private func act(_ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        (error, said) = (nil, nil)
        defer { busy = false }
        do { try await work() } catch { self.error = member.words(error) }
    }

    private func delete(_ t: ShippingTemplate, _ w: TemplateWords) async {
        await act {
            let r = try await app.api.deleteTemplate(t.id)
            templates = r.templates
            asking = nil
            said = w.deleted(r.listings)
        }
    }

    /// Their open listings, to tick the ones it goes on.
    private func use(_ t: ShippingTemplate) async {
        (asking, using, ticked, listings) = (nil, t.id, [], nil)
        await act { listings = try await app.api.shippingTemplates(listings: true).listings ?? [] }
    }

    private func apply(_ t: ShippingTemplate, _ w: TemplateWords) async {
        await act {
            let r = try await app.api.useTemplate(t.id, on: Array(ticked))
            templates = r.templates
            using = nil
            said = w.used(applied: r.applied, kept: r.kept)
        }
    }
}

/// How a listing on a template reads, line by line, its cut-off on the seller's own clock.
private struct TemplateReads: View {
    @Environment(AppModel.self) private var app
    let template: ShippingTemplate
    let zone: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array((app.words.templates?.lines(template, zone: zone) ?? []).enumerated()), id: \.offset) { _, line in
                Text("• \(line)").font(Txt.muted).foregroundStyle(Palette.ink)
            }
        }
    }
}

/// Making one or changing it: its name, then pick-up and shipping as List an item asks for them, and what only a template has
/// (where each cost delivers to and how long it takes, combined shipping, the handling time and the order cut-off), with how
/// a listing on it will read. The API says what's wrong with it, in the website's words; every listing on it without a bid or
/// a sale changes too.
struct TemplateEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let w: TemplateWords
    let title: String
    let zone: String
    @State var draft: TemplateDraft
    /// What they send it in, for a courier's prices (migration 162).
    @State var parcel: ParcelDraft
    let saved: (TemplateChange) -> Void
    let close: () -> Void
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    FieldBox(label: w["name"], text: $draft.name, hint: w["nameHint"])
                        .onChange(of: draft.name) { _, now in if now.count > w.limits.name { draft.name = String(now.prefix(w.limits.name)) } }
                    ShippingParts(form: draft.form, several: true, change: ShippingChanges(
                        pickup: { draft.pick($0) }, mode: { draft.mode($0) }, row: { row($0) }, add: { draft.addRow() }, remove: { draft.removeRow($0) }, per: { draft.set(per: $0) }),
                        courier: courier, each: { asks($0) })
                    if draft.form.shipMode == "costs" { combined }
                    if draft.ships { times }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(w["reads"]).font(Txt.label).foregroundStyle(Palette.ink)
                        TemplateReads(template: draft.asKept, zone: zone)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .filled(Palette.panel, radius: Metrics.soft)
                    if let error { NoticeBox(text: error) }
                    PillButton(title: busy ? w["saving"] : w["save"], wide: true) { Task { await save() } }.disabled(busy)
                }
                .padding(Metrics.gutter)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.bg)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(w["cancel"], action: close).disabled(busy) } }
        }
        .sheetPage(.tall)
        // half written, it's only closed by saying so
        .interactiveDismissDisabled()
    }

    /// What a courier would cost to each state (migration 162): a template isn't anywhere, so it asks where they'd send from.
    private var courier: CourierAsk? {
        guard app.config?.couriers == true else { return nil }
        let p = member.profile
        return CourierAsk(from: CourierParty(suburb: p?.suburb ?? "", state: p?.state ?? "", postcode: p?.postcode ?? ""), template: true, parcel: $parcel) {
            draft.use($0, most: app.words.sell?.shipMax ?? 10)
        }
    }

    /// One of the seller's own costs, as it is now.
    private func row(_ i: Int) -> Binding<ShipRow> {
        Binding(get: { draft.form.shipping.indices.contains(i) ? draft.form.shipping[i] : ShipRow() }, set: { to in
            var rows = draft.form.shipping
            guard rows.indices.contains(i) else { return }
            rows[i] = to
            draft.set(rows: rows)
        })
    }

    /// What a template asks of each way: where a cost delivers to (migration 94), and how long it takes (migration 93).
    @ViewBuilder
    private func asks(_ i: Int) -> some View {
        let free = draft.form.flag("ship_free")
        if !free {
            PickBox(label: w["dest"], options: (app.words.buy?.shipDests ?? []).map { FilterOption(value: $0, label: Words.shipDestName($0)) },
                    selected: row(i).wrappedValue.to ?? "", none: w["choose"]) { to in row(i).wrappedValue.to = to.isEmpty ? nil : to }
        }
        PickBox(label: w[free ? "freeTime" : "time"], options: options(w.times), selected: draft.times.indices.contains(i) ? draft.times[i] : "", none: w["choose"]) { draft.time(i, $0) }
    }

    private func options(_ all: [Choice<String>]) -> [FilterOption] { all.map { FilterOption(value: $0.value, label: $0.label) } }

    /// A lower price for an item sent with another the buyer's bought from them (migration 92).
    @ViewBuilder
    private var combined: some View {
        Text(w["combine"]).font(Txt.label).foregroundStyle(Palette.ink)
        CheckRow(label: w["combineOn"], on: draft.combine != nil) { draft.combine = draft.combine == nil ? "0" : nil }
        if draft.combine != nil {
            FieldBox(label: "\(w["combineCost"]) ($)", text: Binding(get: { draft.combine ?? "" }, set: { draft.combine = $0 }), kind: .decimal)
        }
        Text(w["combineHint"]).font(Txt.small).foregroundStyle(Palette.muted)
    }

    /// One that ships has delivery times (migration 93): how soon it's sent and from when, with each way's own above.
    @ViewBuilder
    private var times: some View {
        Text(w["times"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
        Text(w["timesLead"]).font(Txt.small).foregroundStyle(Palette.muted)
        PickBox(label: w["handling"], options: options(w.handling), selected: draft.handling, none: w["choose"], hint: w["handlingHint"]) { draft.handling = $0 }
        PickBox(label: w["cutoff"], options: options(w.cutoffs), selected: draft.cutoff, none: w["choose"], hint: w["cutoffHint"]) { draft.cutoff = $0 }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            saved(try await app.api.saveTemplate(draft, parcel: app.keptParcel(parcel)))
        } catch {
            self.error = member.words(error)
        }
    }
}
