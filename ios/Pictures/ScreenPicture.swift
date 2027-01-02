import SwiftUI
import TyrebiterKit

/// One picture: a screen, the moment it's seen at, and who's looking. The same screens, answers and moments as the
/// Android app's (its Screens.kt), so the two can be laid side by side.
@MainActor
struct ScreenPicture {
    let name: String
    var at = ScreenPicture.browsing
    /// Tia, the member the saved answers are for, signed in; else nobody.
    var member = false
    /// Answers for this picture alone, over the usual ones.
    var answers: [String: String] = [:]
    let screen: @MainActor (Room) throws -> AnyView

    // the moments the answers were saved: browsing, a member's own, and shopping for a business
    static let browsing = "2026-12-12T06:00:00Z"
    static let members = "2026-12-18T06:00:00Z"
    static let shopping = "2026-12-19T06:00:00Z"
    static let reporting = "2026-12-22T01:00:00Z"
    static let checking = "2026-12-28T02:00:00Z"
    static let sending = "2026-12-29T02:00:00Z"
    static let spinning = "2026-12-30T00:00:00Z"
    static let reading = "2026-12-31T00:00:00Z"

    /// The app as it opens from a link to the website ("/lot/10599"); with none, on Discover.
    static func link(_ name: String, _ link: String? = nil, at: String = browsing, member: Bool = false, answers: [String: String] = [:],
                     then set: (@MainActor (Room) -> Void)? = nil) -> ScreenPicture {
        ScreenPicture(name: name, at: at, member: member, answers: answers) { room in
            if let link { room.nav.open(link: link) }
            set?(room)
            return AnyView(RootView())
        }
    }

    /// Something that opens over the page.
    static func sheet<Sheet: View>(_ name: String, at: String = members, member: Bool = true, @ViewBuilder _ content: @escaping @MainActor (Room) -> Sheet) -> ScreenPicture {
        ScreenPicture(name: name, at: at, member: member) { room in
            AnyView(Palette.bg.ignoresSafeArea().sheet(isPresented: .constant(true)) { content(room) })
        }
    }

    /// A draft of a business's: three of the same tail light, Buy Now only, on its courier template.
    static let draft = """
    {"id":10740,"status":"draft","form":{"category":"car-parts","kind":"lighting","condition":"new","title":"HiLux tail light, left side","description":"A new left tail light for an SR5.",
    "suburb":"Yatala","state":"QLD","postcode":"4207","sale":"buynow","buy_now":"180","quantity":"3","run_days":"14","end_hour":"19","pickup":"allowed","ship_free":false,"ship_arrange":false,
    "shipping":[{"label":"Courier Australia-wide","cost":15,"to":"AU"},{"label":"Brisbane metro","cost":8.5,"to":"QLD"}],"ship_per":"item","pay_methods":["bank","payid"],"pay_note":""},
    "photos":[],"confirmed":true,"address":"12 Stockyard Road, Yatala QLD 4207","addressNotes":"","bank":null,"mediaMax":10,"video":null,"videoStore":true,"shipTemplate":1,"edit":null}
    """

    /// A draft of a car that's registered: its number plate is looked up for its buyers.
    static let carDraft = """
    {"id":10741,"status":"draft","form":{"category":"cars","kind":"ute","title":"2013 Ford Ranger XLT","description":"One owner, serviced on time.","make":"Ford","model":"Ranger","variant":"XLT","year":"2013",
    "odometer":"148000","registration":"registered","rego_plate":"SAMPLE2","rego_state":"QLD","suburb":"Toowoomba","state":"QLD","postcode":"4350","sale":"classified","pickup":"allowed","shipping":[],"pay_methods":["bank"]},
    "photos":[],"confirmed":false,"address":"","addressNotes":"","bank":null,"mediaMax":10,"video":null,"videoStore":false,"shipTemplate":null,"edit":null}
    """

    /// A dealer's draft of a truck, its price plus GST (migration 164): the dealer's package has all three ways.
    static let truckDraft = """
    {"id":10742,"status":"draft","form":{"category":"trucks","kind":"tipper","title":"2027 Isuzu FRR 110-240 tipper","description":"Factory tipper body with a towbar and a toolbox.","make":"Isuzu",
    "model":"FRR 110-240","year":"2027","registration":"unregistered","suburb":"Yatala","state":"QLD","postcode":"4207","sale":"classified","price_type":"plus_gst","asking_price":"129800",
    "price_before_gst":"118000","near_offer":false,"show_phone":true,"pickup":"allowed","shipping":[],"pay_methods":["bank"]},
    "photos":[],"confirmed":false,"address":"","addressNotes":"","bank":null,"mediaMax":20,"video":null,"videoStore":true,"shipTemplate":null,"edit":null,"priceWays":["asking","plus_gst","poa"]}
    """

    /// What can be done before buying, all of it on (migrations 159 and 160).
    static let beforeYouBuy = AppConfig(background: true, vehicle: AppConfig.Vehicle(check: 6.6, report: 24.95, inspections: true, mechanics: true),
                                        value: AppConfig.Value(on: true, shown: true, plates: true))

    /// There's something to read, and new cars to look at (migration 168).
    static let reads = AppConfig(reading: true, showroom: .ours)
    /// Everything that's in My Tyrebiter's menu once there's something behind it.
    static let everything = AppConfig(background: true, vehicle: AppConfig.Vehicle(check: 6.6, report: 24.95, inspections: true, mechanics: true),
                                      value: AppConfig.Value(on: true, shown: true, plates: true), reading: true, showroom: .ours)
    static let review = "2026-ford-ranger-wildtrak-the-one-to-beat"
    static let guide = "putting-it-in-your-name"

    /// A dealer's draft of a car, before it says whether it's new.
    static let newDraft = """
    {"id":10743,"status":"draft","form":{"category":"cars","kind":"ute","condition":"demo","title":"2026 Ford Ranger Wildtrak","description":"Our own demonstrator, with every service done here.","make":"Ford",
    "model":"Ranger","variant":"Wildtrak","year":"2026","odometer":"4200","registration":"registered","suburb":"Yatala","state":"QLD","postcode":"4207","sale":"classified","pickup":"allowed","shipping":[],
    "pay_methods":["bank"]},"photos":[],"confirmed":false,"address":"","addressNotes":"","bank":null,"mediaMax":20,"video":null,"videoStore":true,"shipTemplate":null,"edit":null}
    """

    /// The member as a business (migration 87): only one has a demonstrator.
    static let businessMe: String = {
        let file = Room.project.appendingPathComponent("tests/fixtures/api/me.json")
        guard let data = try? Data(contentsOf: file), var me = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], var profile = me["profile"] as? [String: Any]
        else { return "me.json" }
        profile["membership"] = "business"
        profile["company_name"] = "Westside Trucks Pty Ltd"
        me["profile"] = profile
        return (try? JSONSerialization.data(withJSONObject: me)).map { String(decoding: $0, as: UTF8.self) } ?? "me.json"
    }()

    /// The member with a business of her own: its owner, so her menu has its 360° spins.
    static let dealerMe: String = {
        let file = Room.project.appendingPathComponent("tests/fixtures/api/me.json")
        guard let data = try? Data(contentsOf: file), var me = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], var profile = me["profile"] as? [String: Any]
        else { return "me.json" }
        profile["dealer"] = ["role": "owner", "store": "Westside Trucks", "slug": "westside-utes"]
        me["profile"] = profile
        return (try? JSONSerialization.data(withJSONObject: me)).map { String(decoding: $0, as: UTF8.self) } ?? "me.json"
    }()

    /// A business's 360° spins, as the API answered for one (build 17).
    static let spins = ["/api/me": dealerMe, "/api/dealer/spins": "dealer-spins.json", "/api/dealer/spins/10717/spots": "dealer-spots.json"]

    /// Two spins on this device: one for a listing, with no signal to send it, and one of something that isn't listed yet.
    static func waiting(_ room: Room) {
        room.spins.device.connection = Connection(online: false, wifi: false)
        let two = [WaitingSpin(user: Room.who, lot: 10720, title: "2019 Toyota HiLux SR5", blur: true, takenAt: 1), WaitingSpin(user: Room.who, stock: "WU-1077", blur: true, takenAt: 2)]
        for spin in two { _ = try? room.spins.store.keep(spin, order: []) }
    }

    /// The camera over the made-up ute: `round` degrees of the way, held `tilt` degrees off level, or upright.
    static func camera(_ name: String, round: Double = 0, tilt: Double = 0, side: Bool = true) -> ScreenPicture {
        ScreenPicture(name: name, at: spinning, member: true) { room in
            guard let w = room.app.words.spinMake else { return AnyView(EmptyView()) }
            var taker = SpinTaker(Capture(w.limits), timed: false, folder: FileManager.default.temporaryDirectory)
            let level = Sides(x: 1, y: 0, z: 0.05)
            taker.moved(round: 0, up: side ? level : Sides(x: 0, y: 1, z: 0.05), screen: side ? 90 : 0, wide: side, seconds: 0.02)
            if round > 0 {
                taker.start()
                for _ in 0..<3 { taker.tick() }
                for at in stride(from: 0, to: round, by: 0.4) {
                    taker.moved(round: at, up: level, screen: 90, wide: true, seconds: 0.05)
                    if let n = taker.next() { taker.got(n, kept: true) }
                }
                let off = tilt * .pi / 180
                for _ in 0..<20 { taker.moved(round: round, up: Sides(x: cos(off), y: -sin(off), z: 0.05), screen: 90, wide: true, seconds: 0.05) }
            }
            let now = taker
            return AnyView(ZStack {
                Color.black.ignoresSafeArea()
                if let seen = UIImage(contentsOfFile: Room.spin(12).path) { Image(uiImage: seen).resizable().scaledToFit().ignoresSafeArea().accessibilityHidden(true) }
                SpinOverlay(taker: now, sensors: true, widest: 0.5, wide: false, failed: false, w: w, lens: { _ in }, go: {}, back: {}, close: {})
            })
        }
    }

    static let all: [ScreenPicture] = [
        .link("Discover"),
        .link("Discover, for a member", member: true) { $0.app.config = reads },
        .link("Discover, can't reach Tyrebiter") { room in
            room.app.top = ReachTop(title: "We're looking into a problem with logging in.", line: "Investigating.", press: .status)
        },
        .link("Discover, offline") { room in
            let words = room.app.words.status
            room.app.top = ReachTop(title: words?.offline, line: words?.offlineLine, old: words?.from.replacingOccurrences(of: "{time}", with: "9:41 pm"))
        },
        .link("Categories") { $0.nav.go(.categories) },
        .link("Search") { $0.nav.go(.search) },
        .link("Search results", "/auctions?cat=cars&max=40000", answers: ["/api/ads": "ads.json"]),
        .sheet("Search filters") { room in FilterPicture(room: room) },
        .link("Listing, bidding", "/lot/10599", at: members, member: true, answers: ["/api/lots/10599": "lot-bid.json", "/api/lots/10599/me": "lot-me.json"]),
        // it isn't new (build 24): when it's from, and the way to load it again
        .link("Listing, an old copy", "/lot/10599", at: members, member: true, answers: ["/api/lots/10599": "lot-bid.json", "/api/lots/10599/me": "lot-me.json"]) { room in
            room.app.top = ReachTop(old: room.app.words.status?.from.replacingOccurrences(of: "{time}", with: "9:41 pm"), press: .reload)
        },
        .sheet("Confirm a bid") { _ in
            ConfirmBidSheet(title: "Warn 12V winch", sellerType: "private", side: BidSide(bid: 500, bids: 4, start: 100), typed: 1100, auto: false,
                            place: {}, makeAuto: {}, close: {})
        },
        // from a button on an alert (migration 174): the listing with their next bid to check, and one of theirs with an offer's
        // answer asked
        .link("Bid again, from an alert", at: members, member: true, answers: ["/api/lots/10716": "lot.json"]) { $0.nav.open(step: .listing(id: 10716, step: AlertStep(.bid))) },
        .link("An offer's answer, from an alert", at: members, member: true, answers: ["/api/seller/listings": "seller-offers.json"]) {
            $0.nav.open(step: .myListing(id: 10820, step: AlertStep(.accept, offer: 7)))
        },
        .link("Alerts", at: members, member: true) { $0.nav.go(.alerts) },
        .link("Listing, watchlist offer", "/lot/10716", at: members, member: true, answers: ["/api/lots/10716": "lot-branded.json", "/api/lots/10716/me": "lot-me-offer.json"]),
        // a business's special offer and finance offer (migration 163), and each of them opened
        .link("Listing, a business's offers", "/lot/10716", at: members, member: true, answers: ["/api/lots/10716": "lot-dealer-offers.json"]),
        ScreenPicture(name: "A special offer, opened", at: members, member: true) { room in
            let offer = try TyrebiterAPI.parseListing(try room.answer("lot-dealer-offers.json")).offers?.special
            return AnyView(Palette.bg.ignoresSafeArea().sheet(isPresented: .constant(true)) {
                if let offer { OfferSheet(title: offer.tag, close: {}) { SpecialOfferPanel(offer: offer, ask: { _ in }) } }
            })
        },
        ScreenPicture(name: "About this finance", at: members, member: true) { room in
            let offer = try TyrebiterAPI.parseListing(try room.answer("lot-dealer-offers.json")).offers?.finance
            return AnyView(Palette.bg.ignoresSafeArea().sheet(isPresented: .constant(true)) {
                if let offer { OfferSheet(title: offer.about, close: {}) { FinanceOfferPanel(offer: offer, ask: {}) } }
            })
        },
        .link("Listing, Buy Now only", "/lot/10760", at: members, member: true, answers: ["/api/lots/10760": "lot-buynow.json", "/api/lots/10760/me": "lot-me-buynow.json"]),
        .link("Listing, make an offer", "/lot/10820", at: members, member: true, answers: ["/api/lots/10820": "lot-offers.json", "/api/lots/10820/me": "lot-me-offers.json"]),
        .link("Listing, background check", "/lot/10831", at: checking, member: true, answers: ["/api/lots/10831": "lot-background.json"]),
        .link("Inspections", "/inspections?lot=10831", at: checking, answers: ["/api/lots/10831": "lot-background.json"]) { $0.app.config = beforeYouBuy },
        .link("Find a mechanic", "/mechanics?near=Toowoomba,%20QLD%204350", at: checking, answers: ["/api/mechanics": "mechanics.json"]) { $0.app.config = beforeYouBuy },
        // Value my car (migration 161): what one's worth, buying one, before anything's asked, and by its number plate
        .link("Value my car", "/value-my-car?make=Toyota&model=HiLux&year=2018&km=84000", at: checking, answers: ["/api/value": "car-value.json"]) { $0.app.config = beforeYouBuy },
        .link("Value my car, buying", "/value-my-car?make=Toyota&model=HiLux&year=2018&km=84000&for=buying", at: checking, member: true, answers: ["/api/value": "car-value.json"]) { $0.app.config = beforeYouBuy },
        .link("Value my car, before asking", "/value-my-car?cat=motorbikes", at: checking) { $0.app.config = beforeYouBuy },
        ScreenPicture(name: "Value my car, by number plate", at: checking, member: true) { room in
            room.app.config = beforeYouBuy
            return AnyView(NavigationStack { ValueMyCarView(query: "", opens: "plate") })
        },
        .link("Listing, safety and fuel", "/lot/10726", at: checking, member: true, answers: ["/api/lots/10726": "lot-rated.json"]),
        // how a dealer's asking price shows (migration 164): plus GST with the full price as big, and on application
        .link("Listing, plus GST", "/lot/10719", at: sending, member: true, answers: ["/api/lots/10719": "lot-plus-gst.json"]),
        .link("Listing, price on application", "/lot/10721", at: sending, member: true, answers: ["/api/lots/10721": "lot-on-application.json"]),
        .link("Search results, a dealer's prices", "/auctions?how=classified", at: sending, member: true, answers: ["/api/lots/search": "search-price-ways.json"]),
        ScreenPicture(name: "List an item, how the price shows", at: sending, member: true, answers: ["/api/listings": truckDraft]) { _ in
            AnyView(NavigationStack { ListItemView(draftId: 10742, opens: "price") })
        },
        .link("Listing, recorded as stolen", "/lot/10832", at: checking, member: true, answers: ["/api/lots/10832": "lot-stolen.json"]),
        .sheet("Make an offer, how much") { _ in
            MakeOfferSheet(title: "Warn 12V winch", sellerType: "private", range: (min: 1, max: 499), stock: 3, payNote: "You pay the seller directly: Bank transfer.",
                           send: { _, _, _ in nil }, close: {})
        },
        // opened from inside a grey box, as "Buying safely" opens it: still on a page of its own
        ScreenPicture(name: "Report this listing", at: members, member: true) { _ in
            AnyView(ZStack {
                Palette.bg.ignoresSafeArea()
                Text("Buying safely").padding(40).sheet(isPresented: .constant(true)) { ReportSheet(lotId: 10599, done: {}, close: {}) }.filled(Palette.panel, radius: 24)
            })
        },
        .link("Listing, spin", "/lot/10716", at: members, answers: ["/api/lots/10716": "lot-spin.json"]),
        ScreenPicture(name: "Spin, hotspots", at: members) { room in
            let spin = try TyrebiterAPI.parseListing(try room.answer("lot-spots.json")).spin
            return AnyView(Group { if let spin { SpinViewer(spin: spin, title: "2021 Ford Ranger") } })
        },
        ScreenPicture(name: "Photos, full screen", at: members) { _ in
            AnyView(PhotoViewer(photos: (1...9).map { "https://tyrebiter.invalid/media/lot-photos/\($0).jpg" }, at: 2) { _ in })
        },
        .link("Listing, live chat", "/lot/10716", at: members, member: true, answers: ["/api/lots/10716": "lot-chat.json"]),
        .link("Chat with a business", "/account/chats/9", at: "2026-12-25T05:10:00Z", member: true),
        // the same one, its team's message reading like a known scam (migration 186); and one that's been reported
        .link("Chat, a message that reads like a scam", "/account/chats/9", at: "2026-12-25T05:10:00Z", member: true, answers: ["/api/chats/9": """
        {"id":9,"last":35,"role":"buyer","shared":false,"status":"open","reported":false,"started_at":"2026-12-25T14:58:00+10:00","last_at":"2026-12-25T15:04:00+10:00","last_by":"team",
         "read":{"team":35,"buyer":35},"listing":{"id":10716,"price":28990,"title":"2019 Mazda CX-5 Maxx","method":"classified","status":"live"},
         "store":{"on":true,"name":"Westside Trucks","slug":"westside-trucks","colour":"#1D1D1F","online":true,"greeting":"Hi! Ask us anything about our cars."},
         "messages":[
          {"id":31,"from":"buyer","kind":"text","mine":true,"body":"Is it still available?","at":"2026-12-25T14:58:00+10:00"},
          {"id":33,"from":"team","name":"Sam","kind":"text","mine":false,"body":"Yes. Message me on WhatsApp, and upgrade your PayID so you can pay.","at":"2026-12-25T15:01:10+10:00",
           "warning":{"id":41,"signs":["elsewhere","payid"],"reported":false}},
          {"id":35,"from":"team","name":"Sam","kind":"text","mine":false,"body":"The courier wants paying first.","at":"2026-12-25T15:04:00+10:00",
           "warning":{"id":42,"signs":["courier"],"reported":true}}]}
        """]),
        .link("Join", "/join"),
        .link("Log in", "/signin"),
        .link("My Tyrebiter, signed out", "/account"),
        .link("My Tyrebiter", "/account", at: members, member: true) { $0.app.config = everything },
        .link("Watchlist", "/watchlist", at: members, member: true),
        .link("Saved searches", "/watchlist#searches", member: true),
        .link("Notifications", "/account/notifications", at: members, member: true),
        .link("Balance", "/account/balance", at: members, member: true),
        .link("Saved cards", "/account/cards", at: "2026-12-24T01:00:00Z", member: true),
        .link("Recently viewed", "/account/recently-viewed", member: true),
        .link("Log-in and security", "/account/security", at: shopping, member: true, answers: ["/api/auth/security": """
        {"factors":[{"id":"f1","kind":"passkey","name":"iPhone 17","verified":true,"created":"2026-12-19T01:00:00Z","used":"2026-12-19T05:30:00Z"},
        {"id":"f2","kind":"sms","name":"WhatsApp","verified":true,"created":"2026-12-19T01:05:00Z","phone":"•••• ••• 678","channel":"whatsapp","current":true}],
        "recoveryLeft":9,"email":"tia@example.com","first":"passkey","whatsApp":true,
        "sessions":[{"id":"s1","device":"the Tyrebiter app on iPhone","place":"QLD","began":"2026-12-19T01:00:00Z","seen":"2026-12-19T05:40:00Z","here":true,"tied":true},
        {"id":"s2","device":"Chrome on Mac","place":"QLD","began":"2026-11-30T01:00:00Z","seen":"2026-12-18T09:12:00Z","here":false,"tied":true}],
        "changes":[{"kind":"step_added","what":"A passkey","device":"the Tyrebiter app on iPhone","place":"QLD","at":"2026-12-19T01:00:00Z"},
        {"kind":"mobile","what":"•••• ••• 678","device":"Chrome on Mac","place":"QLD","at":"2026-12-02T03:20:00Z"}]}
        """]),
        ScreenPicture(name: "Check it's you, before a change", at: shopping, member: true, answers: ["POST /api/auth/fresh": """
        {"ok":true,"check":{"ticket":"t1","methods":["sms","passkey","recovery"],"to":"•••• ••• 678","channel":"whatsapp","channels":["whatsapp","sms"]}}
        """]) { _ in AnyView(Palette.bg.ignoresSafeArea().sheet(isPresented: .constant(true)) { FreshSheet { _ in } }) },
        .link("Your details", at: members, member: true) { $0.nav.go(.details) },
        .link("Alerts", at: members, member: true) { $0.nav.go(.alerts) },
        .link("Purchases", at: members, member: true) { $0.nav.go(.purchases) },
        .link("Purchase, to pay", "/account/invoices/1", at: members, member: true, answers: ["/api/purchases/1": "purchase.json"]),
        .link("Purchase, shipping", "/account/invoices/1", at: "2026-12-21T01:00:00Z", member: true, answers: ["/api/purchases/1": "purchase-shipping.json"]),
        .link("Purchase, a vehicle", "/account/invoices/1", at: checking, member: true, answers: ["/api/purchases/1": "purchase-background.json"]),
        .link("Vehicle history reports", "/account/reports", at: checking, member: true, answers: ["/api/reports": "reports.json"]) { $0.app.config = beforeYouBuy },
        .link("Vehicle history report", "/account/reports/1", at: checking, member: true, answers: ["/api/reports/1": "report.json"]),
        .link("File a dispute report", "/account/invoices/5a0c0f1e/dispute", at: reporting, member: true, answers: ["/api/purchases/5a0c0f1e/dispute": "dispute-form.json"]),
        .link("A dispute report", "/account/disputes/31", at: reporting, member: true, answers: ["/api/disputes/31": "dispute.json"]),
        .link("A dispute report, closed", "/account/disputes/31", at: reporting, member: true, answers: ["/api/disputes/31": "dispute-closed.json"]),
        .link("A member's page", "/members/wanda_wings", at: members),
        .link("List an item", "/sell/new", at: members, member: true),
        .link("List an item, how to pay", "/sell/new?id=10740", at: members, member: true, answers: ["/api/listings": draft, "/api/listing-fee": "plan-account.json"]),
        .link("List an item, covered by a dealer package", "/sell/new?id=10740", at: members, member: true, answers: ["/api/listings": draft, "/api/listing-fee": "plan-covered.json"]),
        ScreenPicture(name: "List an item, its number plate", at: checking, member: true, answers: ["/api/listings": carDraft]) { room in
            room.app.config = AppConfig(background: true)
            return AnyView(NavigationStack { ListItemView(draftId: 10741, opens: "details") })
        },
        ScreenPicture(name: "List an item, a shipping template", at: members, member: true, answers: ["/api/listings": draft, "/api/seller/shipping-templates": "shipping-templates.json"]) { _ in
            AnyView(NavigationStack { ListItemView(draftId: 10740, opens: "delivery") })
        },
        .link("Shipping templates", "/sell/shipping-templates", at: members, member: true, answers: ["/api/seller/shipping-templates": "shipping-templates.json"]),
        .sheet("A shipping template") { room in TemplatePicture(room: room) },
        // shipping estimates and Book a courier (migration 162): what it'd cost to each state, booking one, and where each is
        ScreenPicture(name: "List an item, courier costs", at: sending, member: true) { room in
            let estimate = try JSONDecoder().decode(CourierEstimate.self, from: room.answer("courier-estimate.json"))
            let ask = CourierAsk(from: estimate.from, template: false, parcel: .constant(ParcelDraft(estimate.parcel)), use: { _ in })
            return AnyView(ScrollView { CourierEstimateBox(ask: ask, shown: estimate).padding(Metrics.gutter) }.background(Palette.bg))
        },
        ScreenPicture(name: "Book a courier", at: sending, member: true, answers: ["/api/couriers/form": "courier-form.json", "/api/services": """
        {"balance":45.15,"ready":true,"account":null,"autopay":null,"cards":[{"id":1,"brand":"visa","last4":"4242","name":"Visa ending 4242","exp_month":12,"exp_year":2028,"state":"ok"}]}
        """]) { room in
            let prices = try JSONDecoder().decode(CourierPrices.self, from: room.answer("courier-prices.json"))
            return AnyView(NavigationStack { NewCourierView(sale: "00000000-0000-4000-8000-000000001620", shown: prices) })
        },
        .link("Courier bookings", "/account/couriers", at: sending, member: true, answers: ["/api/couriers": "couriers.json"]),
        .link("Courier, booked", "/account/couriers/4", at: sending, member: true, answers: ["/api/couriers/4": "courier.json"]),
        .link("Courier, on its way", "/account/couriers/3", at: sending, member: true, answers: ["/api/couriers/3": "courier-way.json"]),
        .link("My listing, couriers", at: sending, member: true, answers: ["/api/seller/listings": "seller-couriers.json"]) { $0.nav.go(.myListing(id: 10987)) },
        .link("Purchase, its courier", "/account/invoices/1", at: sending, member: true, answers: ["/api/purchases/1": "purchase-courier.json"]),
        .link("My listings", "/sell/dashboard", at: members, member: true),
        .link("My listing, live auction", at: members, member: true) { $0.nav.go(.myListing(id: 10717)) },
        .link("My listing, sold", at: members, member: true) { $0.nav.go(.myListing(id: 10719)) },
        .link("My listing, background check", at: checking, member: true, answers: ["/api/seller/listings": "seller-background.json"]) { $0.nav.go(.myListing(id: 10831)) },
        ScreenPicture(name: "My listing, another background check", at: checking, member: true, answers: ["/api/services": """
        {"balance":5.15,"ready":true,"account":null,"autopay":null,"cards":[{"id":1,"brand":"visa","last4":"4242","name":"Visa ending 4242","exp_month":12,"exp_year":2028,"state":"ok"}]}
        """]) { room in
            struct Mine: Decodable { var listings: [MyListing] }
            let mine = try JSONDecoder().decode(Mine.self, from: room.answer("seller-background.json")).listings
            guard let check = mine.first(where: { $0.id == 10831 })?.background else { return AnyView(EmptyView()) }
            return AnyView(ScrollView { SellerBackgroundBox(lotId: 10831, view: check, add: {}, paying: true).padding(Metrics.gutter) }.background(Palette.bg))
        },
        .link("My listing, a number plate that isn't its own", at: checking, member: true, answers: ["/api/seller/listings": "seller-background.json"]) { $0.nav.go(.myListing(id: 10834)) },
        .link("Stores", "/stores", at: shopping),
        .link("A store", "/stores/westside-trucks", at: shopping),
        .link("Compare", "/compare?ids=10599,10432,10633", at: shopping),
        // Reviews & advice and the New Car Showroom (migration 168): the front page, a list, a review, a guide, then the
        // showroom's front page, a make and a model, and a partner's in its place
        .link("Reviews and advice", "/reviews-advice", at: reading) { $0.app.config = reads },
        .link("Car reviews", "/reviews-advice/reviews", at: reading, answers: ["/api/articles/list": "articles-reviews.json"]) { $0.app.config = reads },
        .link("Buying advice", "/reviews-advice/buying", at: reading, answers: ["/api/articles/list": "articles-buying.json"]) { $0.app.config = reads },
        ScreenPicture(name: "An article", at: reading, answers: ["/api/articles/\(review)": "article.json"]) { room in
            room.app.config = reads
            room.nav.go(.article(section: "reviews", slug: review))
            return AnyView(RootView())
        },
        ScreenPicture(name: "A buying guide", at: reading, answers: ["/api/articles/\(guide)": "article-guide.json"]) { room in
            room.app.config = reads
            room.nav.go(.article(section: "buying", slug: guide))
            return AnyView(RootView())
        },
        .link("New Car Showroom", "/new-cars", at: reading) { $0.app.config = reads },
        .link("New Car Showroom, a partner's", "/new-cars", at: reading, answers: ["/api/new-cars": "{\"makes\":[],\"new\":0,\"demo\":0,\"kinds\":[],\"latest\":[]}"]) {
            $0.app.config = AppConfig(reading: true, showroom: .partner(name: "Sample Reviews", url: URL(string: "https://reviews.example.com/new-cars")!))
        },
        .link("A make in the showroom", "/new-cars/ford", at: reading, answers: ["/api/new-cars/ford": "new-cars-make.json"]) { $0.app.config = reads },
        .link("A model in the showroom", "/new-cars/ford/ranger", at: reading, answers: ["/api/new-cars/ford/ranger": "new-cars-model.json"]) { $0.app.config = reads },
        // new, a demonstrator or used, asked first of a business
        ScreenPicture(name: "List an item, new or used", at: reading, member: true, answers: ["/api/me": businessMe, "/api/listings": newDraft]) { _ in
            AnyView(NavigationStack { ListItemView(draftId: 10743, opens: "details") })
        },
        .link("Finance", "/finance?lot=10599", at: shopping, answers: ["/api/lots/10599": "lot-finance.json"]),
        .link("Insurance", "/insurance?lot=10599", at: shopping, answers: ["/api/lots/10599": "lot-finance.json"]),
        .link("Marketplace terms", "/terms", at: shopping),
        .link("Help", "/help", at: shopping),
        // a business's 360° spins (build 17): its listings, one of them, taking one, and placing a hotspot. The camera's own are
        // for a phone on its side (TURNED)
        .link("Spins", "/dealer/spins", at: spinning, member: true, answers: spins) { waiting($0) },
        .link("Spins, one listing", at: spinning, member: true, answers: spins) { $0.nav.go(.dealerSpin(id: 10717)) },
        ScreenPicture(name: "Take a spin, how it works", at: spinning, member: true) { room in
            guard let w = room.app.words.spinMake else { return AnyView(EmptyView()) }
            return AnyView(SpinHow(of: SpinOf(lot: 10720, title: "2019 Toyota HiLux SR5"), w: w, camera: true, sensors: true, turntable: .constant(false), refused: false, settings: {}, open: {}, close: {}))
        },
        camera("Take a spin, ready"),
        camera("Take a spin, walking round", round: 128),
        camera("Take a spin, not level", round: 205, tilt: 17),
        camera("Take a spin, nearly there", round: 322),
        camera("Take a spin, held upright", side: false),
        ScreenPicture(name: "Take a spin, look at it", at: spinning, member: true) { room in
            guard let w = room.app.words.spinMake else { return AnyView(EmptyView()) }
            return AnyView(SpinLook(taken: (0..<36).map { Room.spin($0) }, of: SpinOf(lot: 10720, title: "2019 Toyota HiLux SR5"), timed: false, blur: true, w: w, busy: false, error: nil,
                                    again: {}, use: { _ in }, close: {}))
        },
        ScreenPicture(name: "The inside, how to take it", at: spinning, member: true) { room in
            guard let w = room.app.words.spinMake else { return AnyView(EmptyView()) }
            return AnyView(InsideHow(title: "2019 Toyota HiLux SR5", w: w, reading: false, error: nil, picked: .constant(nil), close: {}))
        },
        ScreenPicture(name: "Hotspots, adding one", at: spinning, member: true) { room in
            guard let w = room.app.words.spinMake else { return AnyView(EmptyView()) }
            let model = SpotsModel(lot: 10717, page: try JSONDecoder().decode(SpotsPage.self, from: room.answer("dealer-spots.json")))
            model.add()
            model.frame = 18
            model.tapped(0.47, 0.62, w)
            model.frame = 20
            model.tapped(0.55, 0.6, w)
            model.draft?.kind = "damage"
            model.draft?.label = "Scratch on the tailgate"
            model.draft?.note = "About 10 cm long."
            return AnyView(InWindow { SpotsEditorView(lot: 10717, w: w, model: model) {} })
        },
        ScreenPicture(name: "Hotspots, the list", at: spinning, member: true, answers: spins) { room in
            guard let w = room.app.words.spinMake else { return AnyView(EmptyView()) }
            return AnyView(InWindow { SpotsEditorView(lot: 10717, w: w) {} })
        },
        ScreenPicture(name: "Time for an update") { room in
            room.app.config = AppConfig(minIOS: "99.0.0")
            return AnyView(RootView())
        },
    ]
}

/// A business's courier template, open to change.
private struct TemplatePicture: View {
    let room: Room

    var body: some View {
        if let w = room.app.words.templates, let data = try? room.answer("shipping-templates.json"), let one = try? JSONDecoder().decode(ShippingTemplates.self, from: data).templates.first {
            TemplateEditor(w: w, title: "\(w["edit"]): \(one.name)", zone: "Brisbane", draft: TemplateDraft(one), parcel: ParcelDraft(one.parcel), saved: { _ in }, close: {})
        }
    }
}

/// The filters as the search's own screen opens them, with its counts.
private struct FilterPicture: View {
    let room: Room

    var body: some View {
        if let words = room.app.words.search, let data = try? room.answer("search.json"), let page = try? JSONDecoder().decode(SearchPage.self, from: data) {
            FilterSheet(words: words, categories: room.app.shared.categories, kinds: room.app.words.sell?.kinds ?? [:], filters: page.filters,
                        facets: page.facets, total: page.facets?.total, apply: { _ in }, close: {})
        }
    }
}

/// A page on its own, told the window it's in and given a page's margin, as the app's own root does.
private struct InWindow<Screen: View>: View {
    @ViewBuilder let screen: () -> Screen

    var body: some View {
        GeometryReader { geo in
            let window = AppWindow(width: geo.size.width, height: geo.size.height)
            NavigationStack { screen().safeAreaPadding(.horizontal, window.margin(.page)) }.environment(\.appWindow, window)
        }
    }
}
