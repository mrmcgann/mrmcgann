import Foundation
import Testing
@testable import TyrebiterKit

struct RouteTests {
    /// Every screen can be saved and restored (the app put away and brought back).
    @Test func routesRoundTrip() throws {
        let routes: [Route] = [.discover, .categories, .search, .notifications, .watchlists, .account, .listing(id: 10716),
                               .results(query: "cat=cars&sort=ending", title: "Cars"), .signIn, .join(step: 3), .forgot, .details, .alerts, .balance, .deleteAccount,
                               .security, .purchases, .purchase(id: "inv-1"), .member(name: "wanda_wings")]
        let data = try JSONEncoder().encode(routes)
        #expect(try JSONDecoder().decode([Route].self, from: data) == routes)
    }

    @Test func links() {
        #expect(Route.fromLink("/lot/10716") == .listing(id: 10716))
        #expect(Route.fromLink("/lot/10716/") == .listing(id: 10716))
        #expect(Route.fromLink("/lot/10716/photos") == nil)
        #expect(Route.fromLink("/auctions") == .results(query: "", title: "All listings"))
        #expect(Route.fromLink("/sell") == nil)
        // List an item opens in the app, a draft of theirs too
        #expect(Route.fromLink("/sell/new") == .listItem(id: nil))
        #expect(Route.fromLink("https://tyrebiter.com.au/sell/new?id=42&step=photos") == .listItem(id: 42))
        #expect(Route.fromLink("/sell/new?id=nope") == .listItem(id: nil))
        // My listings too, at the tab a link asks for, on My Tyrebiter
        #expect(Route.fromLink("/sell/dashboard") == .myListings(tab: nil))
        #expect(Route.fromLink("https://tyrebiter.com.au/sell/dashboard?tab=referred") == .myListings(tab: "referred"))
        #expect(Route.myListings(tab: nil).home == .account && Route.myListing(id: 3).home == .account && Route.listItem(id: nil).home == nil)
        // Log-in and security, on My Tyrebiter
        #expect(Route.fromLink("/account/security") == .security && Route.security.home == .account)
        #expect(Route.fromLink(nil) == nil)
    }

    /// Beside a wide window's menu, the page a screen is under is the one that's marked, however it was opened.
    @Test func theMenusPage() {
        for r in [Route.myListings(tab: "sold"), .myListing(id: 10717), .shippingTemplates] { #expect(r.menu == .myListings(tab: nil)) }
        // a business's 360° spins (build 17); the rest of its dashboard is the website's
        for r in [Route.dealerSpins, .dealerSpin(id: 10717)] { #expect(r.menu == .dealerSpins && r.home == .account && r.beside) }
        #expect(Route.fromLink("/dealer/spins") == .dealerSpins && Route.fromLink("/dealer/inbox") == nil)
        for r in [Route.purchases, .purchase(id: "5a0c"), .fileDispute(invoice: "5a0c")] { #expect(r.menu == .purchases) }
        for r in [Route.chats, .chat(id: 3), .lotChat(lot: 10716)] { #expect(r.menu == .chats) }
        for r in [Route.help(anchor: "h-scams"), .legal(doc: "terms", anchor: nil)] { #expect(r.menu == .help(anchor: nil)) }
        for r in [Route.account, .balance, .dispute(id: 31)] { #expect(r.menu == r) }
    }

    @Test func tabs() {
        #expect(AppTab.allCases.map(\.title) == ["Discover", "Notifications", "Watchlists", "My Tyrebiter"])
    }
}
