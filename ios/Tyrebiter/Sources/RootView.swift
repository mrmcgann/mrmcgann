import SwiftUI
import TyrebiterKit

/// The app: four tabs (Discover, Notifications, Watchlists, My Tyrebiter), each with its own stack of screens, and
/// signing in or joining over the top.
struct RootView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member
    /// The window's own size, whatever it's in: the app lays itself out by it (`AppWindow`), never by the device.
    @State private var size = CGSize(width: 390, height: 844)

    @Environment(\.dynamicTypeSize) private var words

    private var window: AppWindow { AppWindow(width: size.width, height: size.height, words: words.times) }

    var body: some View {
        if app.mustUpdate {
            UpdateView().environment(\.appWindow, window)
        } else {
            VStack(spacing: 0) {
                // Tyrebiter can't be reached, they're offline, or what's on the screen isn't new
                if let top = app.top { OutageBanner(top: top).environment(\.appWindow, window) }
                HStack(spacing: 0) {
                    // the four tabs down the side of a wide window, where the phone's own bar along the bottom is hidden
                    if window.side { SideMenu(window: window) }
                    tabs
                }
            }
            .background {
                // never shrunk by the keyboard: the page doesn't change shape as they type
                GeometryReader { geo in
                    Color.clear.onChange(of: geo.size, initial: true) { _, now in size = now }
                }
                .ignoresSafeArea(.keyboard)
            }
            // their own screens: never in the app switcher's picture, and never shown to somebody on the phone without asking
            .onChange(of: nav.front, initial: true) { _, now in PrivateScreens.shared.now = now.isPrivate }
            .asksAboutSharing(nav.front.isPrivate && nav.sheet == nil)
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
            AuthFlow(start: sheet).asksAboutSharing(true).environment(\.appWindow, window)
        }
    }

    private func stack(_ tab: AppTab, path: Binding<[Route]>) -> some View {
        // with room for two, My Tyrebiter's menu stays beside its pages: its own first screen is then the overview, and the
        // pages the menu opens need no way back
        let on = path.wrappedValue
        let beside = tab == .account && window.two && (on.last ?? tab.root).beside && member.me?.profile != nil
        let room = beside ? window.withMenu : window
        return HStack(spacing: 0) {
            if beside { AccountMenu(at: on.first ?? .account) }
            NavigationStack(path: path) {
                page(tab.root, room)
                    // these four have no title bar, so the phone's clock and battery keep the page's colour behind them as it scrolls
                    .safeAreaInset(edge: .top, spacing: 0) { Color.clear.frame(height: 0).background(Palette.bg.opacity(0.94), ignoresSafeAreaEdges: .top) }
                    .navigationDestination(for: Route.self) { page($0, room).navigationBarBackButtonHidden(beside && on.count <= 1) }
            }
            .safeAreaInset(edge: .bottom) {
                // the listings picked to compare, on every screen but Compare's own
                if !on.last.isCompare { CompareTray() }
            }
        }
        .environment(\.appWindow, room)
        .environment(\.menuBeside, beside)
        .toolbar(window.side ? .hidden : .automatic, for: .tabBar)
        .tabItem {
            Label { Text(tab.title) } icon: { Image(tab.icon.rawValue) }
        }
        .tag(tab)
    }

    /// A screen, on the page's colour all the way down (behind a keyboard too), its words and boxes no wider than they should be:
    /// the margin's in the page's safe area, so it still scrolls from anywhere across it.
    private func page(_ route: Route, _ room: AppWindow) -> some View {
        Screen(route: route)
            .safeAreaPadding(.horizontal, room.margin(route.spread))
            .background { Palette.bg.ignoresSafeArea() }
    }
}

/// A build too old to use (the API's minimum version is newer): time for an update, and where to get it.
struct UpdateView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL

    var body: some View {
        let words = app.words.update
        // in the middle of the screen, and it scrolls once its words are too big for one
        GeometryReader { geo in
            ScrollView {
                VStack(spacing: 18) {
                    LogoMark(size: 56)
                    WholeWords(words?.title ?? "", .d3).tracking(-1).foregroundStyle(Palette.ink).multilineTextAlignment(.center)
                    Text(words?.line ?? "").font(Txt.muted).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
                    PillButton(title: words?.button ?? "") {
                        if let url = URL(string: app.config?.iosStore ?? words?.fallback["ios"] ?? "") { openURL(url) }
                    }
                }
                .padding(32)
                .frame(maxWidth: .infinity, minHeight: geo.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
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
        case let .listing(id, step):
            // opened at a step from an alert, it's a page of its own: never one that's open with the step skipped
            ListingView(id: id, step: step).id(step)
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
        case let .reports(session):
            members(.account) { ReportsView(session: session) }
        case let .report(id):
            members(.account) { ReportView(id: id) }
        case let .couriers(session):
            members(.account) { CouriersView(session: session) }
        case let .courier(id):
            members(.account) { CourierView(id: id) }
        case let .newCourier(sale):
            members(.account) { NewCourierView(sale: sale) }
        case .purchases:
            members(.account) { PurchasesView() }
        case let .purchase(id):
            members(.account) { PurchaseView(id: id) }
        case let .fileDispute(invoice):
            members(.account) { FileDisputeView(invoice: invoice) }
        case let .dispute(id, kept):
            members(.account) { DisputeReportView(id: id, picturesKept: kept) }
        case let .member(name):
            MemberProfileView(name: name)
        case .chats:
            members(.account) { ChatsView() }
        case let .chat(id):
            members(.account) { ChatView(chatId: id) }
        case let .lotChat(lot):
            members(.account) { ChatView(lot: lot) }
        case let .listItem(id, start):
            members(.selling) { ListItemView(draftId: id, start: start) }
        case let .myListings(tab):
            members(.selling) { MyListingsView(tab: tab) }
        case let .myListing(id, step):
            members(.selling) { MyListingView(id: id, step: step).id(step) }
        case .shippingTemplates:
            members(.selling) { ShippingTemplatesView() }
        case .dealerSpins:
            members(.selling) { DealerSpinsView() }
        case let .dealerSpin(id):
            members(.selling) { DealerSpinView(id: id) }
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
        case let .inspections(lot):
            InspectionsView(lotId: lot)
        case let .mechanics(near, within):
            MechanicsView(near: near, within: within)
        case let .value(query):
            ValueMyCarView(query: query)
        case .reading:
            ReadingView()
        case let .readingList(section, q, make, model):
            // each search and section its own page, never another's narrowed one
            ReadingListView(section: section, q: q, make: make, model: model).id("\(section ?? "")|\(q ?? "")|\(make ?? "")|\(model ?? "")")
        case let .article(section, slug):
            ArticleView(section: section, slug: slug).id(slug)
        case .showroom:
            ShowroomView()
        case let .showroomMake(slug):
            ShowroomMakeView(slug: slug).id(slug)
        case let .showroomModel(make, slug):
            ShowroomModelView(make: make, slug: slug).id("\(make)/\(slug)")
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
