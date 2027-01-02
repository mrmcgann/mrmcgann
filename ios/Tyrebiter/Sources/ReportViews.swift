import QuickLook
import SwiftUI
import TyrebiterKit

// The vehicle history reports a member has bought (migration 160; register section 114). One's bought on the website, in the
// phone's browser; it's read there or here, in the API's own words, the same as its PDF's. The rest of the words are the
// website's (shared.json "words.beforeYouBuy").

/// Every one they've bought, newest first. Back from Stripe's page in the phone's browser (`session`), the one that's just
/// been paid for is recorded and opened.
struct ReportsView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let session: String?
    @State private var mine: [ReportRow]?
    @State private var failed = false
    @State private var checking = false
    /// The payment's been asked about once: not again when they come back from the report.
    @State private var asked = false
    @State private var problem: String?

    var body: some View {
        ScrollView {
            if let w = app.words.beforeYouBuy?.reports {
                VStack(alignment: .leading, spacing: 20) {
                    ScreenHead(title: "\(w["mine"]).", sub: w["mineLede"])
                    if checking { ReportNote(text: w["waiting"]) }
                    if let problem { NoticeBox(text: problem) }
                    if let mine {
                        if mine.isEmpty {
                            if !checking { Text(w["empty"]).font(Txt.muted).foregroundStyle(Palette.muted) }
                        } else {
                            VStack(spacing: 0) { ForEach(mine) { row($0, w) } }
                        }
                    } else if failed {
                        CantReach { Task { await load() } }
                    } else {
                        LoadingView()
                    }
                    if app.config?.vehicle?.report != nil {
                        PillButton(title: w["emptyGo"], kind: .soft, height: 46) { openURL(app.web("/history-report")) }.accessibilityIdentifier("reports-buy")
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(app.words.beforeYouBuy?.reports["mine"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task {
            if let session, !asked {
                asked = true
                checking = true
                do {
                    let id = try await untilItsIn { try await app.api.confirmReport(session: session) }
                    if let id { nav.push(.report(id: id)) }
                } catch {
                    problem = member.words(error)
                }
                checking = false
            }
            await load()
        }
    }

    private func load() async {
        do {
            mine = try await app.api.reports()
            failed = false
        } catch {
            if mine == nil && !Task.isCancelled { failed = true }
            _ = member.words(error)
        }
    }

    private func row(_ r: ReportRow, _ w: WordSet) -> some View {
        let day = BackgroundWords.day(r.at)
        return Button { nav.push(.report(id: r.id)) } label: {
            VStack(spacing: 14) {
                Divider()
                Ends(under: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.what).font(Txt.strong).foregroundStyle(Palette.ink)
                        if !day.isEmpty { Text(day).font(Txt.small).foregroundStyle(Palette.muted) }
                        if r.sale?.refunded == true { Text(app.words.services?["refunded"] ?? "").font(Txt.small).foregroundStyle(Palette.muted) }
                    }
                    .multilineTextAlignment(.leading)
                } second: {
                    TagView(label: w.map("status")[r.status] ?? "", colour: r.status == "ready" ? Palette.mint : Palette.panel)
                }
            }
            .padding(.bottom, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("report-\(r.id)")
    }
}

/// What's said while one's on its way, or when it couldn't be read.
private struct ReportNote: View {
    let text: String

    var body: some View {
        Text(text).font(Txt.body).foregroundStyle(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading).padding(18).filled(Palette.panel, radius: Metrics.soft)
    }
}

/// One of them: while it's on its way it says so and looks again by itself, as long as it's on screen; one that couldn't be
/// read says their money's been given back.
struct ReportView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let id: String
    @State private var doc: ReportDoc?
    @State private var missing = false
    @State private var failed = false
    @State private var asks = 0
    /// How long it's been waited for here, in seconds.
    @State private var waited = 0
    @State private var busy = false
    @State private var problem: String?
    /// One of its papers, open in Quick Look.
    @State private var paper: URL?

    private var w: BeforeYouBuyWords? { app.words.beforeYouBuy }

    var body: some View {
        ScrollView {
            if let w {
                Group {
                    if missing {
                        EmptyBox(title: w.reports["notFound"], sub: "")
                    } else if let doc {
                        page(doc, w)
                    } else if failed {
                        CantReach { asks += 1 }
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
        }
        .background(Palette.bg)
        .navigationTitle(w?.reports["title"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .quickLookPreview($paper)
        .task(id: asks) { await watch() }
    }

    /// Read, and while it's on its way asked for again: every couple of seconds, then less often once it's slow.
    private func watch() async {
        failed = false
        while !Task.isCancelled, doc == nil || doc?.status == "waiting" {
            do {
                doc = try await app.api.report(id)
            } catch let f as APIFailure where f.status == 404 {
                missing = true
                return
            } catch {
                // while one's on its way, an answer that didn't come is asked for again
                if doc == nil {
                    if !Task.isCancelled { failed = true }
                    _ = member.words(error)
                    return
                }
            }
            guard doc?.status == "waiting" else { return }
            let pause = waited >= (w?.waitSeconds ?? 20) ? 15 : 2
            try? await Task.sleep(for: .seconds(pause))
            waited += pause
        }
    }

    private func page(_ d: ReportDoc, _ w: BeforeYouBuyWords) -> some View {
        let r = w.reports, ready = d.status == "ready", day = ready ? BackgroundWords.day(d.at) : "", short = String(id.prefix(8))
        return VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text(d.what).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(r["title"] + (day.isEmpty ? "" : ", \(day)")).font(Txt.muted).foregroundStyle(Palette.muted)
            }
            if ready {
                VStack(spacing: 10) {
                    PillButton(title: r["pdf"], kind: .dark, wide: true, height: 48) { Task { await open("Tyrebiter history report \(short)") { try await app.api.reportPDF(id) } } }
                        .disabled(busy).accessibilityIdentifier("report-pdf")
                    if d.certificate {
                        PillButton(title: r["certificate"], kind: .soft, wide: true, height: 48) { Task { await open("PPSR certificate \(short)") { try await app.api.reportCertificate(id) } } }
                            .disabled(busy).accessibilityIdentifier("report-certificate")
                    }
                }
                VStack(spacing: 0) {
                    ForEach(d.sections) { s in
                        if s.key != d.sections.first?.key { Divider() }
                        part(s)
                    }
                }
                if !d.foot.isEmpty { Text(d.foot).font(Txt.small).foregroundStyle(Palette.muted) }
            } else {
                ReportNote(text: r[d.status != "waiting" ? "failed" : waited >= w.waitSeconds ? "slow" : "waiting"]).accessibilityIdentifier("report-\(d.status)")
            }
            if let problem { NoticeBox(text: problem) }
            VStack(alignment: .leading, spacing: 4) {
                if let lot = d.lot { Button(r["listing"]) { nav.go(.listing(id: lot)) }.frame(minHeight: 40) }
                // one on a business's account is on its monthly invoice
                if let sale = d.sale, sale.how != "account" {
                    Button("\(r["invoice"]) \(sale.ref)") { Task { await open("Tyrebiter tax invoice \(sale.ref)") { try await app.api.serviceInvoice(sale.id) } } }
                        .disabled(busy).frame(minHeight: 40)
                }
                if d.sale?.refunded == true { Text(app.words.services?["refunded"] ?? "").font(Txt.muted).foregroundStyle(Palette.muted) }
            }
            .font(Txt.strong)
            .foregroundStyle(Palette.blue)
            .buttonStyle(LinkStyle())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// One part of it: how it looks, what it's about and what it says, its details, and what to do about it.
    private func part(_ s: ReportSection) -> some View {
        HStack(alignment: .top, spacing: 12) {
            RecordMark(look: s.look).padding(.top, 2)
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(s.title).font(Txt.small).foregroundStyle(Palette.muted)
                    Text(s.says).font(Txt.title).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                if !s.rows.isEmpty {
                    VStack(alignment: .leading, spacing: 6) { ForEach(s.rows, id: \.self) { DetailLine(label: $0.label, value: $0.value) } }
                }
                ForEach(s.notes, id: \.self) { Text($0).font(Txt.muted).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 18)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("report-\(s.key)")
    }

    /// One of its papers, fetched as the member and shown with Quick Look.
    private func open(_ name: String, _ get: @MainActor () async throws -> Data) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(name).pdf")
            try await get().write(to: file, options: .atomic)
            paper = file
        } catch {
            problem = member.words(error)
        }
    }
}
