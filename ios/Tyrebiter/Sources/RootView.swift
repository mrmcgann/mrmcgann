import SwiftUI
import TyrebiterKit

/// The app: four tabs (Discover, Notifications, Watchlists, My Tyrebiter), each with its own stack of screens, and
/// signing in or joining over the top.
struct RootView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member

    var body: some View {
        if app.mustUpdate {
            UpdateView()
        } else {
            VStack(spacing: 0) {
                // Tyrebiter can't be reached, though its status page can: what the page says, over every screen
                if let banner = app.outage { OutageBanner(banner: banner) }
                tabs
            }
        }
    }

    private var tabs: some View {
        @Bindable var nav = nav
        return TabView(selection: $nav.tab) {
            stack(.discover, path: $nav.discover)
            stack(.notifications, path: $nav.notifications)
                .badge(member.unread > 0 ? member.unread : 0)
            stack(.watchlists, path: $nav.watchlists)
            stack(.account, path: $nav.account)
        }
        .onOpenURL { nav.open(link: $0) }
        .sheet(item: $nav.sheet) { sheet in
            AuthFlow(start: sheet)
        }
    }

    private func stack(_ tab: AppTab, path: Binding<[Route]>) -> some View {
        NavigationStack(path: path) {
            page(tab.root)
                // these four have no title bar, so the phone's clock and battery keep the page's colour behind them as it scrolls
                .safeAreaInset(edge: .top, spacing: 0) { Color.clear.frame(height: 0).background(Palette.bg.opacity(0.94), ignoresSafeAreaEdges: .top) }
                .navigationDestination(for: Route.self) { page($0) }
        }
        .safeAreaInset(edge: .bottom) {
            // the listings picked to compare, on every screen but Compare's own
            if !path.wrappedValue.last.isCompare { CompareTray() }
        }
        .tabItem {
            Label { Text(tab.title) } icon: { Image(tab.icon.rawValue) }
        }
        .tag(tab)
    }

    /// A screen, on the page's colour all the way down (behind a keyboard too).
    private func page(_ route: Route) -> some View {
        Screen(route: route).background { Palette.bg.ignoresSafeArea() }
    }
}

/// A build too old to use (the API's minimum version is newer): time for an update, and where to get it.
struct UpdateView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL

    var body: some View {
        let words = app.words.update
        VStack(spacing: 18) {
            LogoMark(size: 56)
            Text(words?.title ?? "").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).multilineTextAlignment(.center)
            Text(words?.line ?? "").font(Txt.muted).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
            PillButton(title: words?.button ?? "") {
                if let url = URL(string: app.config?.iosStore ?? words?.fallback["ios"] ?? "") { openURL(url) }
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.bg)
    }
}

extension Optional where Wrapped == Route {
    /// The compare screen (its own tray isn't shown over it).
    var isCompare: Bool {
        if case .compare? = self { return true }
        return false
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

/// The screen for a route. A member's screens need someone signed in: until then, what they're for and how to join.
struct Screen: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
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
        case .signIn, .join, .forgot:
            // these open over the top (Navigator.go); a restored stack lands here
            SignedOutView(kind: .account)
        case .notifications:
            members(.notifications) { NotificationsView() }
        case .watchlists:
            members(.watchlists) { WatchlistsView() }
        case .savedSearches:
            members(.watchlists) { SavedSearchesView() }
        case .account:
            members(.account) { MyTyrebiterView() }
        case .details:
            members(.account) { DetailsView() }
        case .alerts:
            members(.account) { AlertsView() }
        case .balance:
            members(.account) { BalanceView() }
        case .deleteAccount:
            members(.account) { DeleteAccountView() }
        case .security:
            members(.account) { SecurityView() }
        case .recentlyViewed:
            members(.account) { RecentlyViewedView() }
        case .savedCards:
            members(.account) { SavedCardsView() }
        case .purchases:
            members(.account) { PurchasesView() }
        case let .purchase(id):
            members(.account) { PurchaseView(id: id) }
        case let .member(name):
            MemberProfileView(name: name)
        case .chats:
            members(.account) { ChatsView() }
        case let .chat(id):
            members(.account) { ChatView(chatId: id) }
        case let .lotChat(lot):
            members(.account) { ChatView(lot: lot) }
        case let .listItem(id):
            members(.selling) { ListItemView(draftId: id) }
        case let .myListings(tab):
            members(.selling) { MyListingsView(tab: tab) }
        case let .myListing(id):
            members(.selling) { MyListingView(id: id) }
        case .stores:
            StoresView()
        case let .store(slug, cat, q):
            StoreView(slug: slug, cat: cat, q: q)
        case let .compare(ids):
            CompareView(ids: ids)
        case let .legal(doc, anchor):
            LegalView(doc: doc, anchor: anchor)
        case let .help(anchor):
            HelpView(anchor: anchor)
        case let .finance(lot, price):
            FinanceView(lotId: lot, startPrice: price)
        case let .insurance(lot, make, model, year):
            InsuranceView(lotId: lot, startMake: make, startModel: model, startYear: year)
        }
    }

    @ViewBuilder
    private func members<Content: View>(_ kind: SignedOutView.Kind, @ViewBuilder content: () -> Content) -> some View {
        switch member.state {
        case .unknown: LoadingView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Palette.bg)
        case .signedOut: SignedOutView(kind: kind)
        case .signedIn: content()
        }
    }
}
