import SwiftUI
import TyrebiterKit

/// Under a message that reads like a known scam (migration 186; register section 135), for whoever it was written to and nobody else: what it reads like,
/// what to do, and "Report it" or "It's fine". Whoever wrote it never hears of any of it. What they said stays in its place, and VoiceOver goes to it.
struct ScamWarningView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let warning: MessageWarning
    @State private var said: String?
    @State private var busy = false
    @State private var error: String?
    @AccessibilityFocusState private var onAnswer: Bool

    var body: some View {
        if let w = app.words.scam, case let lines = w.lines(warning.signs), !lines.isEmpty {
            let state = said ?? (warning.reported ? "reported" : nil)
            if state == "fine" {
                Text(w.saidFine).font(Txt.small).foregroundStyle(Palette.muted).accessibilityFocused($onAnswer)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Label { Text(w.head).font(Txt.strong) } icon: { Image(systemName: "exclamationmark.triangle").accessibilityHidden(true) }
                        .accessibilityAddTraits(.isHeader)
                    ForEach(lines, id: \.self) { Text($0).font(Txt.body).fixedSize(horizontal: false, vertical: true) }
                    if state == "reported" {
                        Text(w.reported).font(Txt.strong).accessibilityFocused($onAnswer)
                    } else {
                        FlowLayout(spacing: 10) {
                            PillButton(title: w.report, kind: .dark, height: 44) { Task { await answer(report: true) } }
                            PillButton(title: w.fine, kind: .white, height: 44) { Task { await answer(report: false) } }
                        }
                        .disabled(busy)
                        Text(w.why).font(Txt.small).foregroundStyle(Palette.ink2)
                    }
                    if let error { NoticeBox(text: error) }
                }
                .foregroundStyle(Palette.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .filled(Palette.sunSoft, radius: 16)
                .accessibilityElement(children: .contain)
            }
        }
    }

    private func answer(report: Bool) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            said = try await app.api.answerWarning(warning.id, report: report)
            onAnswer = true
        } catch {
            self.error = member.words(error)
        }
    }
}
