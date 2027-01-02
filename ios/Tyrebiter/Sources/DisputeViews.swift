import ImageIO
import PhotosUI
import SwiftUI
import TyrebiterKit
import UIKit

// Dispute reports (migration 96), the website's pages in the app: a buyer files one when they and the seller can't sort out a
// problem with a purchase, both say what happened with pictures, and our team steps in if they still can't. The pictures are
// only for the two of them and our team: each is asked for with the member's own sign-in, and never kept on the phone.

/// Where a screen's answer is up to; `missing`: the API doesn't have it, or it isn't theirs.
private enum Answer<Value> {
    case loading, ready(Value), missing, failed

    var here: Value? {
        if case let .ready(value) = self { return value }
        return nil
    }

    /// After a call that failed: what's here stays, unless it's gone.
    func after(_ error: Error) -> Answer {
        if (error as? APIFailure)?.status == 404 { return .missing }
        return here == nil ? .failed : self
    }
}

/// A picture on a report: its own bytes, and it small, to show beside the others.
private struct ReportPicture: Identifiable {
    let id = UUID()
    let data: Data
    let small: UIImage

    /// nil when they aren't a picture.
    init?(_ data: Data) {
        let tile: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 480]
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let small = CGImageSourceCreateThumbnailAtIndex(source, 0, tile as CFDictionary) else { return nil }
        self.data = data
        self.small = UIImage(cgImage: small)
    }
}

/// A picture as it comes: chosen from the phone's photos, or just taken.
private enum Fresh: Sendable {
    case chosen(PhotosPickerItem), taken(UIImage)

    func image() async -> UIImage? {
        switch self {
        case let .taken(image): image
        case let .chosen(item): (try? await item.loadTransferable(type: Data.self)).flatMap { UIImage(data: $0) }
        }
    }
}

/// What someone's writing for a report: their words, and up to five pictures, each redrawn on the phone before it's sent (so
/// where and when it was taken stays on it).
@MainActor
@Observable
private final class ReportMessage {
    /// How many pixels across a picture on a report is redrawn at, as the website's.
    private static let side = 1600

    var words = ""
    var pictures: [ReportPicture] = []
    var preparing = false
    var problem: String?

    /// Adds the ones there's room for, one at a time.
    func add(_ fresh: [Fresh], limits: DisputeWords.Limits, unreadable: String?) async {
        let todo = fresh.prefix(max(limits.pictures - pictures.count, 0))
        guard !todo.isEmpty, !preparing else { return }
        preparing = true
        problem = nil
        defer { preparing = false }
        for one in todo {
            guard let image = await one.image(), var jpeg = PhotoPrep.jpeg(image, side: Self.side) else { problem = unreadable; continue }
            // a very detailed one can still be more than each may be: smaller, then
            if jpeg.count > limits.pictureBytes, let less = PhotoPrep.jpeg(image, side: Self.side / 2) { jpeg = less }
            if let picture = ReportPicture(jpeg) { pictures.append(picture) } else { problem = unreadable }
        }
    }

    func clear() {
        words = ""
        pictures = []
        problem = nil
    }
}

// MARK: filing one

/// The form: what's wrong (each reason open now, or from when), what's happened, and the pictures.
struct FileDisputeView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let invoice: String
    @State private var form: Answer<DisputeForm> = .loading
    @State private var reason = ""
    @State private var message = ReportMessage()
    @State private var busy = false

    private var w: DisputeWords { app.words.buy?.dispute ?? DisputeWords() }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                switch form {
                case .loading: LoadingView()
                case .missing: EmptyBox(title: w["noPurchase"], sub: "")
                case .failed: CantReach { Task { await load() } }
                case let .ready(f): page(f)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle(w["formTitle"])
        .navigationBarTitleDisplayMode(.inline)
        .task { if form.here == nil { await load() } }
    }

    @ViewBuilder
    private func page(_ f: DisputeForm) -> some View {
        About(over: f.ref, quantity: f.quantity, title: f.title, lot: f.lot)
        if let open = f.open {
            NoticeBox(text: w["openAlready"], ok: true)
            PillButton(title: w["see"], wide: true) { nav.replace(with: .dispute(id: open)) }
        } else {
            Text(w["formLead"]).font(Txt.muted).foregroundStyle(Palette.muted)
            WholeWords(w["what"], .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            VStack(spacing: 8) {
                ForEach(w.reasons, id: \.key) { r in
                    let why = Words.reasonWhy(f.problem(r.key))
                    ReasonRow(label: r.label, hint: r.hint, why: why, on: reason == r.key) {
                        reason = r.key
                        message.problem = nil
                    }
                    .disabled(!why.isEmpty)
                }
            }
            Writing(message: message, w: w, label: w["tell"], hint: w["tellHint"], picturesHint: w["picturesHint"])
            Text(w["noMoney"]).font(Txt.small).foregroundStyle(Palette.muted)
            PillButton(title: busy ? w["sending"] : w["send"], wide: true) { Task { await send() } }.disabled(busy || message.preparing)
        }
    }

    private func load() async {
        do { form = .ready(try await app.api.disputeForm(invoice)) } catch {
            _ = member.words(error)
            form = form.after(error)
        }
    }

    private func send() async {
        guard !busy, !message.preparing else { return }
        message.problem = reason.isEmpty ? w["chooseReason"] : w.textProblem(message.words, first: true)
        guard message.problem == nil else { return }
        busy = true
        defer { busy = false }
        do {
            let sent = try await app.api.fileDispute(invoice, reason: reason, body: message.words, pictures: message.pictures.map(\.data))
            message.clear()
            // the report itself, in the form's place
            nav.replace(with: .dispute(id: sent.id, picturesKept: sent.pictures == nil))
        } catch {
            message.problem = member.words(error)
        }
    }
}

/// A reason, with a line under it; and why it can't be chosen yet, while it can't.
private struct ReasonRow: View {
    @Environment(\.isEnabled) private var enabled
    let label: String
    let hint: String
    let why: String
    let on: Bool
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            HStack(alignment: .top, spacing: 12) {
                ChoiceRing(on: on).mark(22).opacity(enabled ? 1 : 0.5)
                VStack(alignment: .leading, spacing: 3) {
                    WholeWords(label, .strong).foregroundStyle(enabled ? Palette.ink : Palette.muted)
                    Text(hint).font(Txt.small).foregroundStyle(Palette.muted)
                    if !why.isEmpty { Text(why).font(Txt.label).foregroundStyle(Palette.ink) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(14)
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

// MARK: a report

/// A report as the buyer or the seller reads it, what they're adding to it, and its pictures (in memory only, while it's open).
struct DisputeReportView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    @Environment(\.bigWords) private var big
    let id: Int64
    /// false when it's just been filed and a picture couldn't be kept
    let picturesKept: Bool
    @State private var view: Answer<DisputeView> = .loading
    @State private var message = ReportMessage()
    @State private var pictures: [Int64: ReportPicture] = [:]
    @State private var full: PhotoNumber?
    @State private var busy = false
    /// Asked first: the buyer closing it, now it's sorted out.
    @State private var closing = false
    @State private var problem: String?
    /// Added, but not every picture was.
    @State private var note: String?

    private var w: DisputeWords { app.words.buy?.dispute ?? DisputeWords() }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                switch view {
                case .loading: LoadingView()
                case .missing: EmptyBox(title: w["notFound"], sub: "")
                case .failed: CantReach { Task { await load() } }
                case let .ready(v): report(v)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle(w["heading"])
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task { await load() }
        // a picture over everything, with every other one that's here a swipe away
        .fullScreenCover(item: $full) { start in
            PhotoViewer(photos: here.compactMap { pictures[$0]?.data }.compactMap(UIImage.init(data:)).map(Photo.here), at: start.id)
        }
    }

    /// Every picture that's come, in the order they were sent.
    private var here: [Int64] { view.here?.pictures.map(\.id).filter { pictures[$0] != nil } ?? [] }

    @ViewBuilder
    private func report(_ v: DisputeView) -> some View {
        let review = Words.enquiryDay(v.reviewBy ?? "")
        WholeWords("\(w.reason(v.reason)?.label ?? "").", .d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
        About(over: "\(v.ref) · \(w["filedOn", ["day": Words.disputeWhen(v.createdAt)]])", quantity: v.quantity, title: v.title, lot: v.lot)
        if !picturesKept { NoticeBox(text: w["picturesFailed"]) }
        if v.closed {
            VStack(alignment: .leading, spacing: 6) {
                WholeWords(w["closed"], .strong)
                ForEach([w.outcomeWords(v.outcome), v.outcomeNote ?? ""].filter { !$0.isEmpty }, id: \.self) { Text($0).font(Txt.body) }
            }
            .foregroundStyle(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .filled(Palette.panel, radius: 14)
        } else if !review.isEmpty {
            Text(w["reviewBy", ["day": review]]).font(Txt.muted).foregroundStyle(Palette.muted)
        }
        if let other = v.other { party(other, title: w[v.isSeller ? "buyer" : "seller"]) }
        facts(v)
        ForEach(v.messages) { said($0) }
        if v.can.add {
            Writing(message: message, w: w, label: w["add"], hint: w["addLead"], picturesHint: nil)
            if let note { NoticeBox(text: note) }
            PillButton(title: busy && !closing ? w["sending"] : w["addSend"], wide: true) { Task { await add() } }.disabled(busy || message.preparing)
        }
        if let problem { NoticeBox(text: problem) }
        if v.can.sorted {
            if closing {
                VStack(alignment: .leading, spacing: 12) {
                    AskedHere(w["sortedConfirm"], font: Txt.body)
                    PillButton(title: w["sortedYes"], kind: .dark, wide: true) { Task { await close() } }.disabled(busy)
                    PillButton(title: w["sortedNo"], kind: .white, wide: true) { closing = false }.disabled(busy)
                }
                .padding(16)
                .filled(Palette.sunSoft, radius: 18)
            } else {
                PillButton(title: w["sorted"], kind: .soft, wide: true) { closing = true }.disabled(busy)
            }
        }
        Button("‹ \(w[v.isSeller ? "backSale" : "back"])") { nav.go(v.isSeller ? .myListings(tab: nil) : .purchase(id: v.invoice)) }
            .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
    }

    /// The other side, to get in touch with: most problems are sorted out between them.
    private func party(_ p: DisputeParty, title: String) -> some View {
        let name = Words.partyName(p)
        return VStack(alignment: .leading, spacing: 6) {
            WholeWords(title, .strong).foregroundStyle(Palette.ink)
            if !name.isEmpty { Text(name).font(Txt.body).foregroundStyle(Palette.ink) }
            if let mobile = p.mobile, !mobile.isEmpty {
                // shown as words too: a phone link may do nothing on some devices
                Button(Words.phoneShown(mobile)) { if let url = URL(string: "tel:" + mobile.filter { $0.isNumber || $0 == "+" }) { openURL(url) } }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            if let email = p.email, !email.isEmpty { Text(email).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func facts(_ v: DisputeView) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            WholeWords(w["sale"], .strong).foregroundStyle(Palette.ink)
            let facts = Array(Words.disputeFacts(v.sale, seller: v.isSeller, words: w).enumerated())
            if big {
                ForEach(facts, id: \.offset) { _, fact in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(fact.label).font(Txt.muted).foregroundStyle(Palette.muted)
                        Text(fact.says).font(Txt.body).foregroundStyle(Palette.ink)
                    }
                }
            } else {
                Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 8) {
                    ForEach(facts, id: \.offset) { _, fact in
                        GridRow {
                            Text(fact.label).font(Txt.muted).foregroundStyle(Palette.muted)
                            Text(fact.says).font(Txt.body).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    /// One thing said on it: who and when, their words, and their pictures to tap.
    private func said(_ m: DisputeMessage) -> some View {
        let ours = m.role != "buyer" && m.role != "seller"
        return VStack(alignment: .leading, spacing: 8) {
            Text("\(Words.disputeFrom(role: m.role, to: m.to, mine: m.mine, words: w)) · \(Words.disputeWhen(m.at))").font(Txt.label).foregroundStyle(Palette.ink)
            Text(m.body).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled)
            if let warning = m.warning { ScamWarningView(warning: warning) }
            if !m.pictures.isEmpty {
                Tiles {
                    ForEach(Array(m.pictures.enumerated()), id: \.element.id) { i, p in
                        Button { full = here.firstIndex(of: p.id).map { PhotoNumber(id: $0) } } label: { PictureTile(picture: pictures[p.id]) }
                            .buttonStyle(PressStyle())
                            .disabled(pictures[p.id] == nil)
                            .accessibilityLabel(w["picture", ["n": "\(i + 1)"]])
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(ours ? Palette.sunSoft : m.mine ? Palette.blueSoft : Palette.panel, radius: 22)
    }

    // MARK: the calls

    private func load() async {
        do {
            let v = try await app.api.dispute(id)
            view = .ready(v)
            await loadPictures(v)
        } catch {
            _ = member.words(error)
            view = view.after(error)
        }
    }

    /// Its pictures, one at a time; one that doesn't come leaves its place empty until the report's read again.
    private func loadPictures(_ v: DisputeView) async {
        for p in v.pictures where pictures[p.id] == nil {
            guard let data = try? await app.api.disputePicture(id, p.id) else { continue }
            pictures[p.id] = ReportPicture(data)
        }
    }

    private func act(_ work: () async throws -> Void) async {
        busy = true
        problem = nil
        note = nil
        do {
            try await work()
            busy = false
            await load()
        } catch {
            busy = false
            problem = member.words(error)
        }
    }

    private func add() async {
        guard !busy, !message.preparing else { return }
        message.problem = w.textProblem(message.words, first: false)
        guard message.problem == nil else { return }
        await act {
            let sent = try await app.api.addToDispute(id, body: message.words, pictures: message.pictures.map(\.data))
            message.clear()
            note = sent.pictures
        }
    }

    private func close() async {
        guard !busy else { return }
        await act {
            try await app.api.closeDispute(id)
            closing = false
        }
    }
}

// MARK: the parts they share

/// What it's about: a line over the listing's title, which opens it.
private struct About: View {
    @Environment(Navigator.self) private var nav
    let over: String
    let quantity: Int
    let title: String
    let lot: Int64

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(over).font(Txt.muted).foregroundStyle(Palette.muted)
            Button { nav.push(.listing(id: lot)) } label: {
                WholeWords((quantity > 1 ? "\(quantity) × " : "") + title, .strong).foregroundStyle(Palette.blue).multilineTextAlignment(.leading)
            }
            .buttonStyle(LinkStyle())
        }
    }
}

/// Their words, and pictures from the phone or its camera; each picture can be taken off again before it's sent.
private struct Writing: View {
    @Environment(AppModel.self) private var app
    @Bindable var message: ReportMessage
    let w: DisputeWords
    let label: String
    let hint: String
    let picturesHint: String?
    @State private var picked: [PhotosPickerItem] = []
    @State private var camera = false

    private var room: Int { max(w.limits.pictures - message.pictures.count, 0) }

    var body: some View {
        // the picker's label is drawn apart from this view (a Sendable closure): it gets its words, not the view
        let choose = message.preparing ? "…" : w["addPictures"]
        VStack(alignment: .leading, spacing: 12) {
            LongText(label: label, hint: "\(hint) \(message.words.utf16.count) / \(w.limits.max)", text: $message.words)
                .onChange(of: message.words) { _, now in if now.utf16.count > w.limits.max { message.words = Self.cut(now, w.limits.max) } }
            if let picturesHint {
                Text(w["pictures"]).font(Txt.label).foregroundStyle(Palette.ink)
                Text(picturesHint).font(Txt.small).foregroundStyle(Palette.muted)
            }
            if !message.pictures.isEmpty {
                Tiles {
                    ForEach(Array(message.pictures.enumerated()), id: \.element.id) { i, p in
                        PictureTile(picture: p)
                            .accessibilityElement()
                            .accessibilityLabel(w["picture", ["n": "\(i + 1)"]])
                            .overlay(alignment: .topTrailing) {
                                Button { message.pictures.removeAll { $0.id == p.id } } label: {
                                    Glyph(ico: .close, size: 14).noBigger().foregroundStyle(.white).frame(width: 28, height: 28).background(Palette.night.opacity(0.8), in: Circle())
                                }
                                .buttonStyle(LinkStyle())
                                .padding(6)
                                .accessibilityLabel("\(w["remove"]): \(w["picture", ["n": "\(i + 1)"]])")
                            }
                    }
                }
            }
            if room > 0 {
                Beside {
                    PhotosPicker(selection: $picked, maxSelectionCount: room, matching: .images) { [choose] in
                        WholeWords(choose, .strong).foregroundStyle(Palette.ink)
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .frame(maxWidth: .infinity, minHeight: 52)
                            .soft(in: PillShape())
                    }
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        PillButton(title: app.words.sell?.photos["camera"] ?? "", kind: .soft, icon: .camera, wide: true) { camera = true }
                    }
                }
                .disabled(message.preparing)
            }
            if let problem = message.problem { NoticeBox(text: problem) }
        }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            add(items.map { .chosen($0) })
        }
        .fullScreenCover(isPresented: $camera) {
            CameraPicker { image in
                camera = false
                if let image { add([.taken(image)]) }
            }
            .ignoresSafeArea()
        }
    }

    private func add(_ fresh: [Fresh]) {
        Task { await message.add(fresh, limits: w.limits, unreadable: app.words.sell?.list["photoUnreadable"]) }
    }

    /// As much of what's typed (or pasted) as a report takes, never cut through a character.
    private static func cut(_ text: String, _ most: Int) -> String {
        var out = String(text.prefix(most))
        while out.utf16.count > most { out.removeLast() }
        return out
    }
}

/// Pictures side by side: three across on a phone, more where there's room.
private struct Tiles<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View { CardGrid(min: 96, gap: 8) { content() } }
}

/// A picture, square (a grey one while it's on its way): drawn from its own bytes, never an address, so nothing keeps a copy.
private struct PictureTile: View {
    let picture: ReportPicture?

    var body: some View {
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay { if let picture { Image(uiImage: picture.small).resizable().scaledToFill() } }
            .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
