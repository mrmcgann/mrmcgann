import SwiftUI
import TyrebiterKit

/// Chips that wrap onto as many lines as they need (what's picked about a listing).
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let size = fits(s, width)
            if x > 0 && x + size.width > width {
                y += row + spacing
                x = 0
                row = 0
            }
            x += size.width + spacing
            row = max(row, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let size = fits(s, bounds.width)
            if x > bounds.minX && x + size.width > bounds.maxX {
                y += row + spacing
                x = bounds.minX
                row = 0
            }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }

    /// As wide as it likes, or on more lines where that's wider than there is.
    private func fits(_ one: Subviews.Element, _ width: CGFloat) -> CGSize {
        let size = one.sizeThatFits(.unspecified)
        return size.width > width ? one.sizeThatFits(ProposedViewSize(width: width, height: nil)) : size
    }
}

/// "Write it for me" under List an item's description (register section 92), the way the reference site's AI description tool
/// works: shown only while it's set up (`AppConfig.describe`); it opens `DescribeSheet`, and once a description's used
/// it says to check it.
struct DescribeButton: View {
    @Environment(AppModel.self) private var app
    @Binding var form: ListingForm
    @State private var open = false
    @State private var used = false

    var body: some View {
        if app.config?.describe == true, let w = app.words.listHelp?.describe {
            VStack(alignment: .leading, spacing: 6) {
                PillButton(title: w["open"], kind: .soft, height: 44) { used = false; open = true }
                    .accessibilityIdentifier("describe-open")
                if used { Text(w["used"]).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            .sheet(isPresented: $open) {
                DescribeSheet(form: form, words: w) { text in
                    form.set("description", text)
                    used = true
                    open = false
                } close: { open = false }
            }
        }
    }
}

/// Writing a listing's description: what's true about it (its category's own picks, its condition one at most, 8 in
/// all), anything else buyers should know, then Claude's description from that and its details (POST
/// /api/listings/describe) for the seller to check and use, or write again. Nothing is kept.
struct DescribeSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    let form: ListingForm
    let words: DescribeWords
    let use: (String) -> Void
    let close: () -> Void
    @State private var picked: Set<String> = []
    @State private var notes = ""
    @State private var busy = false
    @State private var draft: String?
    @State private var problem: String?

    private var sold: [String] { app.shared.categories.map(\.key) }
    private var written: Bool { !form.text("description").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        let w = words
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text(w["lede"]).font(Txt.body).foregroundStyle(Palette.ink)
                    if let draft {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(w["draft"]).font(Txt.label).foregroundStyle(Palette.ink)
                            Text(draft).font(Txt.body).foregroundStyle(Palette.ink)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .textSelection(.enabled)
                            Text(w["check"]).font(Txt.muted).foregroundStyle(Palette.ink)
                            if written { Text(w["replaceNote"]).font(Txt.small).foregroundStyle(Palette.muted) }
                            PillButton(title: written ? w["replace"] : w["use"], wide: true) { use(draft) }
                                .accessibilityIdentifier("describe-use")
                            PillButton(title: busy ? w["writing"] : w["again"], kind: .soft, wide: true) { Task { await write() } }
                                .disabled(busy)
                        }
                    } else {
                        ForEach(w.groups(for: form.category, sold: sold)) { g in
                            VStack(alignment: .leading, spacing: 8) {
                                (Text(g.label).font(Txt.label) + Text(" (\(g.one ? w["pickOne"] : w["pickAny"]))").font(Txt.small))
                                    .foregroundStyle(Palette.ink)
                                    .accessibilityAddTraits(.isHeader)
                                let flow = FlowLayout()
                                flow {
                                    ForEach(g.tags) { t in
                                        let on = picked.contains(t.key)
                                        Button { picked = w.pick(t.key, in: g, picked: picked); problem = nil } label: {
                                            Text(t.label)
                                                .font(Txt.label)
                                                .foregroundStyle(on ? Palette.onInk : Palette.ink)
                                                .padding(.horizontal, 16)
                                                .frame(minHeight: 40)
                                                .soft(on ? Palette.ink : nil, in: PillShape())
                                        }
                                        .buttonStyle(PressStyle())
                                        .disabled(busy)
                                        .accessibilityAddTraits(on ? .isSelected : [])
                                    }
                                }
                            }
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            LongText(label: w["notes"], hint: "\(w["notesHint"]) \(notes.utf16.count)/\(w.limits.notes)", text: $notes)
                            if written { Text(w["usesYours"]).font(Txt.small).foregroundStyle(Palette.muted) }
                        }
                        PillButton(title: busy ? w["writing"] : w["write"], wide: true) { Task { await write() } }
                            .disabled(busy)
                            .accessibilityIdentifier("describe-write")
                    }
                    if let problem { NoticeBox(text: problem) }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(w["privacy"]).font(Txt.small).foregroundStyle(Palette.muted)
                        Button(w["privacyLink"]) { openURL(app.web("/privacy")) }.font(Txt.small).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    }
                }
                .padding(Metrics.gutter)
            }
            .background(Palette.bg)
            .navigationTitle(w["title"].trimmingCharacters(in: CharacterSet(charactersIn: ".")))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(w["close"], action: close) } }
        }
        .sheetPage(.tall)
    }

    private func write() async {
        if let p = words.problem(form, picked: picked, notes: notes, sold: sold) {
            problem = p
            return
        }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            draft = try await app.api.describe(form, tags: words.keys(picked, category: form.category, sold: sold), notes: notes)
        } catch {
            problem = member.words(error)
        }
    }
}

/// The price guide in List an item's price step (register section 92), the way the reference site's price suggestions and Motors
/// price guide work: what similar listings sold for on Tyrebiter, how similar auctions went and what's for sale now,
/// worded for the way it's being sold (`GuideLines.view`), with a button to use the price it suggests and the website's
/// searches to look at them. Asked again when the details it goes on change, and shown once it answers.
struct PriceGuideBox: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let form: ListingForm
    let id: Int64?
    let sale: String
    let use: (GuideUse) -> Void
    @State private var guide: PriceGuide?
    @State private var failed: String?

    /// what it goes on: when this changes it's asked again
    private var key: String {
        [id.map(String.init) ?? "", form.category, form.text("kind"), form.text("make").lowercased(), form.text("model").lowercased(), form.text("year"),
         form.text("odometer"), form.text("title").lowercased()].joined(separator: "|")
    }

    var body: some View {
        let w = app.words.listHelp?.guide ?? GuideWords()
        let view = GuideLines.view(guide, sale: sale, words: w)
        Group {
            if failed != nil || !view.lines.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text(w["title"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    if let failed {
                        Text(failed).font(Txt.muted).foregroundStyle(Palette.muted)
                    } else {
                        ForEach(Array(view.lines.enumerated()), id: \.offset) { _, line in
                            Text(line).font(line == w["note"] ? Txt.small : Txt.body).foregroundStyle(line == w["note"] ? Palette.muted : Palette.ink)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        if let u = view.use {
                            PillButton(title: u.label, kind: .soft, wide: true, height: 44) { use(u) }
                                .accessibilityIdentifier("price-guide-use")
                        }
                        if guide?.hasSimilar == true {
                            if let s = guide?.search { Button(w["forSaleLink"]) { openURL(app.web(s)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()) }
                            if let c = guide?.closed { Button(w["closedLink"]) { openURL(app.web(c)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()) }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .filled(Palette.panel, radius: 20)
            }
        }
        .task(id: key) {
            // a moment's pause, so typing doesn't ask for each letter; a newer ask cancels this one
            try? await Task.sleep(for: .milliseconds(350))
            if Task.isCancelled { return }
            do {
                let g = try await app.api.priceGuide(form, id: id)
                if Task.isCancelled { return }
                guide = g
                failed = nil
            } catch {
                if Task.isCancelled { return }
                guide = nil
                failed = (error as? APIFailure)?.status == 429 ? w["many"] : w["failed"]
            }
        }
    }
}
