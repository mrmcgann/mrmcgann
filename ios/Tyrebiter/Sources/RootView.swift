import SwiftUI
import TyrebiterKit

/// The app: four tabs (Discover, Notifications, Watchlists, My Tyrebiter), each with its own stack of screens.
struct RootView: View {
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        TabView(selection: $nav.tab) {
            stack(.discover, path: $nav.discover)
            stack(.notifications, path: $nav.notifications)
            stack(.watchlists, path: $nav.watchlists)
            stack(.account, path: $nav.account)
        }
        .onOpenURL { nav.open(link: $0) }
    }

    private func stack(_ tab: AppTab, path: Binding<[Route]>) -> some View {
        NavigationStack(path: path) {
            Screen(route: tab.root)
                .navigationDestination(for: Route.self) { Screen(route: $0) }
        }
        .tabItem {
            Label { Text(tab.title) } icon: { Image(tab.icon.rawValue) }
        }
        .tag(tab)
    }
}

extension AppTab {
    var root: Route {
        switch self {
        case .discover: .discover
        case .notifications: .notifications
        case .watchlists: .watchlists
        case .account: .account
        }
    }
}

/// The screen for a route.
struct Screen: View {
    @Environment(AppModel.self) private var app
    let route: Route

    var body: some View {
        switch route {
        case .discover:
            DiscoverView()
        case .categories:
            CategoriesView()
        case .search:
            SearchView()
        case let .results(query, title):
            ResultsView(query: query, title: title)
        case let .listing(id):
            ListingView(id: id)
        case .notifications:
            SignedOutView(
                heading: "Notifications.", title: "Never miss a moment.",
                sub: "Sign in for alerts when you're outbid, when something you're watching is about to close, when a seller answers your question, and when your saved searches find something new.",
                next: "/account/notifications"
            )
        case .watchlists:
            SignedOutView(
                heading: "Watchlists.", title: "Keep an eye on listings.",
                sub: "Tap the heart on any listing to watch it. We'll remind you before it closes, everything you bid on shows here, and your saved searches live here too. All you need is a free account.",
                next: "/watchlist"
            )
        case .account:
            SignedOutView(
                heading: "My Tyrebiter.", title: "Buy and sell anything with tyres.",
                sub: "Join free to watch listings, save searches and get alerts. \(app.shared.words.authFree) To bid, buy, ask sellers questions or list your own, top up once to get authenticated.",
                next: "/account"
            )
        }
    }
}
