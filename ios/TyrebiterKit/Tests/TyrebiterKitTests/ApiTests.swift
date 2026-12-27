import Foundation
import Testing
@testable import TyrebiterKit

/// The app reads the API's own answers, and the shared lists it ships with.
struct ApiTests {
    @Test func readsHome() throws {
        let home = try TyrebiterAPI.parseHome(try Fixture.api("home.json"))
        #expect(home.ending.count == 2)
        #expect((home.cats["cars"] ?? 0) > 0)
        let lot = try #require(home.ending.first)
        #expect(lot.id > 0)
        #expect(!lot.title.isEmpty)
        #expect(lot.status == "live")
        #expect(lot.endsAt != nil)
    }

    @Test func readsAListing() throws {
        let listing = try TyrebiterAPI.parseListing(try Fixture.api("lot.json"))
        #expect(listing.lot.title == "2018 Toyota HiLux SR5 dual cab")
        #expect(listing.photos.count == 2)
        #expect(listing.photos.allSatisfy { $0.url != nil })
        #expect(listing.seller?.name == "rory_qld")
        #expect(listing.facts.payMethods == ["bank", "payid", "cash"])
        #expect(listing.facts.pickup == "allowed")
        #expect(listing.facts.take?.hasPrefix("One owner") == true)
    }

    @Test func cardWords() throws {
        let lot = try TyrebiterAPI.parseListing(try Fixture.api("lot.json")).lot
        var sold = lot; sold.status = "sold"; sold.soldPrice = 31_000
        #expect(sold.priceLabel == "Sold for")
        #expect(sold.shownPrice == 31_000)
        #expect(sold.reserveLabel == nil)
        #expect(sold.buyNow == nil)
        var live = lot; live.status = "live"; live.hasReserve = false
        #expect(live.reserveLabel == "No reserve")
        live.hasReserve = true; live.reserveMet = true
        #expect(live.reserveLabel == "Reserve met")
        live.reserveMet = false
        #expect(live.reserveLabel == nil)
        live.currentBid = 5_000; live.buyNowPrice = 9_000
        #expect(live.buyNow == 9_000)
        live.currentBid = 9_500
        #expect(live.buyNow == nil)
        live.bidCount = 1
        #expect(live.priceLabel == "Current bid · 1 bid")
    }

    @Test func sharedLists() throws {
        let shared = try Fixture.shared()
        // the reference site's categories, with motorbike parts, motorbike gear and boat parts of their own, cars first
        #expect(shared.categories.count == 16)
        #expect(shared.categories.first?.key == "cars")
        // one order everywhere, the reference site's own, and its six home tiles
        #expect(shared.categories.prefix(4).map(\.key) == ["cars", "motorbikes", "boats", "car-parts"])
        #expect(shared.tiles.map(\.key) == ["cars", "motorbikes", "caravans", "boats", "trucks", "car-parts"])
        #expect(shared.words.allCategories == "All categories")
        #expect(shared.zone("wa").name == "Perth")
        #expect(shared.zone(nil).name == "Brisbane")
        #expect(shared.words.pay["payid"] == "PayID")
        #expect(!shared.words.authFree.isEmpty)
        // logging in and out, the reference site's words (HEADER_WORDS)
        for key in ["logIn", "loggingIn", "signUp", "logOut", "loggingOut", "backToLogIn"] { #expect(!(shared.words.header[key] ?? "").isEmpty, "\(key)") }
        #expect(shared.words.header["logIn"] == "Log in")
    }

    @Test func callsTheAPI() async throws {
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: SavedAnswers(answers: [
            "/api/home": (try Fixture.api("home.json"), 200),
            "/api/lots/10716": (try Fixture.api("lot.json"), 200),
            "/api/lots/search?cat=cars&page=2": (Data(#"{"lots":[],"hasMore":false,"page":2}"#.utf8), 200),
            "/api/lots/1": (Data("{}".utf8), 500),
        ]))
        #expect(try await api.home().ending.count == 2)
        #expect(try await api.lot(10716).lot.id == 10716)
        #expect(try await api.search("cat=cars", page: 2).page == 2)
        await #expect(throws: APIError.notFound) { try await api.lot(999) }
        await #expect(throws: APIError.http(500)) { try await api.lot(1) }
        #expect(TyrebiterAPI.enc("hilux under 30k") == "hilux+under+30k")
        #expect(TyrebiterAPI.enc("a+b&c") == "a%2Bb%26c")
    }
}
