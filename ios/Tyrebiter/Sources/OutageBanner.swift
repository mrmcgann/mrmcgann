import SwiftUI
import TyrebiterKit
import UIKit

/// Across the top of every screen (docs/legal-basis.md sections 59 and 129): while Tyrebiter can't be reached, what its status
/// page says, on a problem's colours, and a link to that page (in Safari: it's kept apart from the site); that they're offline,
/// while they are; and, with either or on its own, when what's on the screen is from, with a way to load it again once it can be.
/// It goes by itself.
struct OutageBanner: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    @Environment(\.appWindow) private var window
    @Environment(\.bigWords) private var big
    let top: ReachTop

    /// It's us, not them: a problem's colours. Anything else is said quietly, on the dark box the app has in both its looks.
    private var ours: Bool { top.press == .status }
    private var ink: Color { ours ? Palette.badInk : .white }

    var body: some View {
        Group {
            if big {
                // three times the size, all of it could be taller than the window: it has up to about half of that, and the rest of it's scrolled to
                UpTo(most: window.height * 0.45) { ScrollView { inside }.scrollBounceBehavior(.basedOnSize) }
            } else {
                inside
            }
        }
        // the colour runs up under the status bar; the words stay below it
        .background((ours ? Palette.badBg : Palette.night).ignoresSafeArea(edges: .top))
        .accessibilityElement(children: .contain)
        .onChange(of: top.title ?? top.old, initial: true) { _, now in
            if let now { aloud(now) }
        }
    }

    private var inside: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: 16) {
                said
                Spacer(minLength: 0)
                button
            }
            VStack(alignment: .leading, spacing: 6) {
                said
                button
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Metrics.gutter)
        .padding(.vertical, 12)
    }

    private var said: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let title = top.title {
                Text(title).font(Txt.strong).accessibilityAddTraits(.isHeader)
            }
            if let line = top.line { Text(line).font(Txt.small) }
            if let old = top.old { Text(old).font(Txt.small) }
        }
        .foregroundStyle(ink)
        .accessibilityIdentifier("trouble")
    }

    @ViewBuilder
    private var button: some View {
        switch top.press {
        case .status:
            if let page = app.statusPage, let link = app.words.status?.link { press(link) { openURL(page) } }
        case .reload:
            press(app.words.status?.reload ?? "") { nav.refresh() }
        case nil:
            EmptyView()
        }
    }

    private func press(_ title: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            Text(title).font(Txt.label).underline()
        }
        .buttonStyle(LinkStyle())
        .foregroundStyle(ink)
    }
}
