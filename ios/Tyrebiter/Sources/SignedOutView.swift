import SwiftUI

/// A member's tab before they sign in: what it's for, and joining or signing in. Signing in opens the website for now;
/// the app's own sign-in (and the tab's contents) come with the member screens.
struct SignedOutView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let heading: String
    let title: String
    let sub: String
    let next: String

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(heading).font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                EmptyBox(title: title, sub: sub) {
                    PillButton(title: "Join free", wide: true) { openURL(app.web("/join?next=\(next)")) }
                    PillButton(title: "Sign in", kind: .soft, wide: true) { openURL(app.web("/signin?next=\(next)")) }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .toolbar(.hidden, for: .navigationBar)
    }
}
