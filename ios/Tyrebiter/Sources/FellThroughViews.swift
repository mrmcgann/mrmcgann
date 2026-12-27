import SwiftUI
import TyrebiterKit

/// The seller says the sale isn't going ahead (migration 142, the reference site's way), on the buyer's purchase: what the seller
/// says and what happens next, and the buyer's answer: "That's right, cancel it" (asked here first: it's cancelled
/// straight away) or "I still want it" ("I haven't agreed" for a sale the seller says they both agreed to cancel), in a
/// few words for our team. Once it's settled, how it ended. The website's purchase page does the same.
struct FellThroughBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let problem: FellThroughView
    let total: Double
    let changed: () async -> Void

    @State private var answering: String?
    @State private var note = ""
    @State private var busy = false
    @State private var error: String?

    private var w: WordSet { app.words.buy?.fellThrough ?? WordSet() }

    var body: some View {
        if let ft = FellThrough.buyerLines(problem, total: total, words: w) {
            VStack(alignment: .leading, spacing: 10) {
                Text(ft.title).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                ForEach(Array(ft.lines.enumerated()), id: \.offset) { _, line in
                    Text(line).font(Txt.body).foregroundStyle(Palette.ink)
                }
                if ft.ask { answer }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .background(ft.ask ? Palette.sun : Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
        }
    }

    @ViewBuilder private var answer: some View {
        switch answering {
        case "agree"?:
            VStack(alignment: .leading, spacing: 10) {
                Text(w["agreeTitle"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(w["agreeLead"]).font(Txt.body).foregroundStyle(Palette.ink)
                PillButton(title: busy ? w["sending"] : w["agreeYes"], kind: .dark, wide: true) { Task { await send(agree: true) } }
                PillButton(title: w["back"], kind: .white, wide: true) { answering = nil }
            }
            .padding(16)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        case "ahead"?:
            LongText(label: w["noteLabel"], text: $note)
            PillButton(title: busy ? w["sending"] : w["send"], kind: .dark, wide: true) { Task { await send(agree: false) } }
            PillButton(title: w["back"], kind: .white, wide: true) { answering = nil }
        default:
            PillButton(title: w["agree"], kind: .dark, wide: true) { error = nil; answering = "agree" }
            PillButton(title: problem.reason == "agreed" ? w["notAgreed"] : w["stillWant"], kind: .white, wide: true) { error = nil; answering = "ahead" }
        }
        if let error { NoticeBox(text: error) }
    }

    /// Agreed (it's cancelled straight away), or it's going ahead, in a few words for our team (the website's answer()).
    private func send(agree: Bool) async {
        guard !busy else { return }
        if !agree, let problem = FellThrough.noteProblem(note, min: FellThrough.answerMin, words: w) { error = problem; return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await app.api.answerFellThrough(problemId: problem.id, agree: agree, note: agree ? "" : note.trimmingCharacters(in: .whitespacesAndNewlines))
            answering = nil
            note = ""
            await changed()
        } catch {
            self.error = member.words(error)
        }
    }
}

/// The member's refunds of our fees (migration 142), on the balance: where each went, why, and where it's written down
/// (its adjustment note and the month's GST receipt are on the website, as the receipts are).
struct RefundsList: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let refunds: [FeeRefund]

    private var w: WordSet { app.words.balance?.refunds ?? WordSet() }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(w["title"]).").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(w["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
            ForEach(refunds) { r in
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.what).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text("\(Refunds.whereLine(to: r.to, status: r.status, words: w)) · \(Words.day(r.at))").font(Txt.small)
                            .foregroundStyle(r.status == "failed" ? Palette.badInk : Palette.muted)
                        Text(Refunds.why(r.why, words: w)).font(Txt.small).foregroundStyle(Palette.muted)
                        if let paper = Refunds.paper(note: r.note, receipt: r.receipt, invoice: r.invoice, words: w) {
                            Text(paper.label).font(Txt.small).foregroundStyle(Palette.ink)
                        }
                    }
                    Spacer(minLength: 8)
                    Text(Words.money(r.amount, cents: true)).font(Txt.strong).foregroundStyle(Palette.ink)
                }
                .accessibilityElement(children: .combine)
            }
            Button("See them on the website ›") { openURL(app.web("/account/balance#refunds")) }.font(Txt.strong).foregroundStyle(Palette.blue)
        }
    }
}
