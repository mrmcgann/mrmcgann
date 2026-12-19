import SwiftUI
import TyrebiterKit

/// A member's tab before they sign in: what it's for, and joining or signing in, in the app.
struct SignedOutView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav

    enum Kind { case notifications, watchlists, account, selling }
    let kind: Kind

    private var words: (heading: String, title: String, sub: String) {
        switch kind {
        case .notifications:
            ("Notifications.", "Never miss a moment.",
             "Log in for alerts when you're outbid, when something you're watching is about to close, when a seller answers your question, and when your saved searches find something new.")
        case .watchlists:
            ("Watchlists.", "Keep an eye on listings.",
             "Tap the heart on any listing to watch it. We'll remind you before it closes, everything you bid on shows here, and your saved searches live here too. All you need is a free account.")
        case .account:
            ("My Tyrebiter.", "Buy and sell anything with tyres.",
             "Sign up free to watch listings, save searches and get alerts. \(app.shared.words.authFree) To bid, buy, ask sellers questions or list your own, top up once to get authenticated.")
        case .selling:
            ("List an item.", app.words.sell?.gate["title"] ?? "", app.words.sell?.gate["sub"] ?? "")
        }
    }

    var body: some View {
        let w = words
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(w.heading).font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                EmptyBox(title: w.title, sub: w.sub) {
                    PillButton(title: app.words.header["signUp"] ?? "", wide: true) { nav.go(.join(step: 1)) }
                    PillButton(title: app.words.header["logIn"] ?? "", kind: .soft, wide: true) { nav.signIn() }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        // a tab's own page has no bar; List an item is opened on top of a tab, so it keeps its way back
        .toolbar(kind == .selling ? .visible : .hidden, for: .navigationBar)
    }
}
