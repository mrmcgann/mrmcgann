import SwiftUI
import TyrebiterKit
import UIKit

/// Tyrebiter can't be reached, though its status page can (Reach, docs/legal-basis.md section 59): what the status page
/// says, on a problem's colours, over every screen, and a link to the page (in Safari: it's kept apart from the site).
/// It goes as soon as Tyrebiter answers again.
struct OutageBanner: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let banner: ReachBanner

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(banner.title)
                .font(Txt.strong)
                .foregroundStyle(Palette.badInk)
                .accessibilityAddTraits(.isHeader)
            if let line = banner.line {
                Text(line).font(Txt.small).foregroundStyle(Palette.badInk)
            }
            if let page = app.statusPage, let link = app.words.status?.link {
                Button { openURL(page) } label: {
                    Text(link).font(Txt.label).underline()
                }
                .buttonStyle(PressStyle())
                .foregroundStyle(Palette.badInk)
                .padding(.top, 2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Metrics.gutter)
        .padding(.vertical, 12)
        // the colour runs up under the status bar; the words stay below it
        .background(Palette.badBg.ignoresSafeArea(edges: .top))
        .accessibilityElement(children: .contain)
        .onAppear { UIAccessibility.post(notification: .announcement, argument: banner.title) }
    }
}
