import Foundation
import Testing
@testable import TyrebiterKit

/// Shipping estimates and Book a courier (migration 162): the parcel, an estimate put on a listing or a template, what's wrong
/// with a booking, and what each side's told about one, word for word with the website's (tests/fixtures/words/app.json's
/// "parcelFrom", "withEstimate" and "courier…" cases), and the API's answers. The Android app's CourierTest reads the same.
struct CourierTests {
    private let site = URL(string: "https://tyrebiter.example")!
    private func words() throws -> CourierWords { try #require(try Fixture.shared().words.courier) }
    private func read<T: Decodable>(_ type: T.Type, _ json: JSON?) throws -> T { try JSONDecoder().decode(type, from: try JSONEncoder().encode(json)) }
    private func saved<T: Decodable>(_ type: T.Type, _ name: String) throws -> T { try JSONDecoder().decode(type, from: try Fixture.api(name)) }
    private func strings(_ j: JSON?) -> [String] { if case let .array(a) = j { a.compactMap(\.string) } else { [] } }
    private func draft(_ j: JSON?) -> ParcelDraft {
        ParcelDraft(kind: j?["kind"]?.string ?? "?", length: j?["length"]?.string ?? "?", width: j?["width"]?.string ?? "?", height: j?["height"]?.string ?? "?", weight: j?["weight"]?.string ?? "?", count: j?["count"]?.string ?? "?")
    }

    @Test func aParcel() throws {
        let w = try words(), cases = MemberWordsTests.list("parcelFrom")
        #expect(cases.count >= 15)
        for c in cases {
            let d = draft(c["draft"])
            #expect(d.typed.json == c["parcel"], "\(c)")
            #expect(w.problem(d.typed) == c["problem"]?.string, "\(c)")
            #expect(d.started == (c["started"] == .bool(true)), "\(c)")
            guard c["problem"] == .null else { continue }
            let p = try read(Parcel.self, c["parcel"])
            #expect(CourierWords.line(p) == c["line"]?.string, "\(c)")
            #expect(ParcelDraft(p) == draft(c["back"]), "\(c)")
        }
        #expect(ParcelDraft(nil) == ParcelDraft() && !ParcelDraft().started && CourierWords.line(nil) == "")
        #expect(w.limits.bag.side == 45 && w.limits.box.kg == 25 && w.limits.count == 10 && w.never.count >= 5 && w.help.map(\.key) == ["missed", "late", "damaged", "price", "other"])
    }

    @Test func anEstimate() throws {
        let w = try words(), e = try saved(CourierEstimate.self, "courier-estimate.json")
        #expect(w.asked(e) == "From Eagle Farm QLD 4009. Box, 40 × 30 × 20 cm, 7.5 kg.")
        #expect(e.states.count == 8 && e.choices.map(\.key) == ["region", "city", "wide"])
        let nsw = try #require(e.states.first { $0.state == "NSW" }), act = try #require(e.states.first { $0.state == "ACT" })
        #expect(w.state("NSW") == "New South Wales" && w.state("NT") == "Northern Territory" && w.state("ACT") == "ACT")
        #expect(w.cell(nsw, regional: false).hasSuffix(" (Sydney)") && w.cell(nsw, regional: true).hasSuffix(" (Dubbo)") && w.cell(nsw, regional: false).hasPrefix("$"))
        #expect(w.cell(act, regional: false).hasSuffix(" (Canberra)") && w.cell(act, regional: true) == "")
        #expect(w.cell(CourierEstimate.State(state: "WA", city: nil, region: nil), regional: true) == "No courier goes")
        // put on a listing in place of the last one's, after the seller's own
        for c in MemberWordsTests.list("withEstimate") {
            var form = ListingForm()
            func rows(_ j: JSON?) -> [ShipRow] { if case let .array(a) = j { a.map { ShipRow(label: $0["label"]?.string ?? "", cost: $0["cost"]?.jsNumber.isNaN == false ? Words.costText($0["cost"]!.jsNumber) : "", to: $0["to"]?.string) } } else { [] } }
            form.shipping = rows(c["own"])
            form.use(try read([EstimateOption].self, c["add"]), most: 10)
            #expect(form.shipping == rows(c["out"]), "\(c)")
        }
        // and on a template, with how long each takes
        var t = TemplateDraft()
        t.mode("costs")
        t.set(rows: [ShipRow(label: "Brisbane metro", cost: "8", to: "QLD"), ShipRow(label: "Courier to Queensland", cost: "15", to: "QLD")])
        t.time(0, "1-2"); t.time(1, "2-5")
        t.use(e.choices[2].options, most: 10)
        #expect(t.form.shipping.map(\.label) == ["Brisbane metro", "Courier Australia-wide"] && t.form.shipping[1].to == "AU" && t.times == ["1-2", e.choices[2].options[0].time] && !t.times[1].isEmpty)
        #expect(t.asKept.shipping.count == 2)
    }

    private func party(_ j: JSON?) throws -> CourierParty? { j == nil || j == .null ? nil : try read(CourierParty.self, j) }

    @Test func whatsWrongBeforeItsPaidFor() throws {
        let w = try words(), cases = MemberWordsTests.list("courierProblem")
        #expect(cases.count >= 15)
        for c in cases {
            let b = c["booking"]
            let order = CourierOrder(option: b?["option"]?.string, day: b?["day"]?.string, from: try party(b?["from"]), to: try party(b?["to"]), contents: b?["contents"]?.string ?? "", note: b?["note"]?.string ?? "", agree: b?["agree"] == .bool(true))
            #expect(w.problem(order) == c["out"]?.string, "\(c)")
        }
        for c in MemberWordsTests.list("courierPickup") { #expect(CourierWords.pickup(c["day"]?.string, c["from"]?.string, c["to"]?.string) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("courierReady") {
            #expect(w.dayLine(role: c["role"]?.string ?? "", when: c["when"]?.string) == c["out"]?.string && w.agreeLine(role: c["role"]?.string ?? "") == c["agree"]?.string, "\(c)")
        }
        for c in MemberWordsTests.list("courierUnder") { #expect(w.under(role: c["role"]?.string ?? "", try read(CourierOption.self, c["option"])) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("courierOver") { #expect(w.over(c["price"]!.jsNumber, paid: c["paid"] == .null ? nil : c["paid"]!.jsNumber) == c["out"]?.string, "\(c)") }
    }

    @Test func whatEachSidesTold() throws {
        let w = try words()
        for c in MemberWordsTests.list("courierTodo") { #expect(w.todo(try read(CourierBooking.self, c["booking"])) == strings(c["out"]), "\(c)") }
        for c in MemberWordsTests.list("courierSaleLine") { #expect(w.saleLine(try read(CourierBooking.self, c["booking"]), seller: c["seller"] == .bool(true)) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("courierFacts") {
            let want: [[String]] = if case let .array(a) = c["out"] { a.map(strings) } else { [] }
            #expect(w.facts(try read(CourierBooking.self, c["booking"])).map { [$0.label, $0.value] } == want, "\(c)")
        }
        for c in MemberWordsTests.list("courierAsked") {
            #expect(w.asked(c["what"]?.string ?? "") == c["asked"]?.string && w.answer(c["what"]?.string ?? "") == c["answer"]?.string, "\(c)")
        }
        #expect(["title", "lede", "book", "other", "none", "confirming", "tracking", "copy", "copied", "todo", "label", "labelWait", "labelNone", "invoice", "sale", "events", "cancel", "cancelAsk", "cancelYes", "keep", "help", "helpLead",
                 "helpNote", "helpGo", "helpClose", "notFound", "failed"].allSatisfy { !w.page[$0].isEmpty })
        #expect(["title", "seller", "buyer", "other", "from", "to", "name", "company", "line1", "line2", "suburb", "state", "postcode", "phone", "phoneHint", "business", "contents", "contentsHint", "see", "seeing", "prices", "paid", "paidFree",
                 "print", "noPrint", "day", "dayWhen", "dayHint", "dayBuyer", "agreeBuyer", "note", "noteHint", "never", "neverFoot", "agree", "terms", "cover", "pay", "unpaid", "sent", "booked", "open", "sendCost", "sentCost", "authenticate", "topUp", "changed", "off"].allSatisfy { !w.form[$0].isEmpty })
        #expect(["book", "lead", "again", "see", "label", "cost", "buyer", "track"].allSatisfy { !w.sale[$0].isEmpty })
    }

    @Test func theAPIsAnswers() throws {
        let w = try words()
        let form = try saved(CourierForm.self, "courier-form.json")
        #expect(form.on && form.role == "seller" && form.title == "Brembo brake calipers, front pair" && form.from?.place == "Eagle Farm QLD 4009" && form.to?.line1 == "7 Example Street" && form.paid == 14 && form.why == nil && form.authenticated)
        #expect(form.parcel == Parcel(kind: "box", length: 40, width: 30, height: 20, weight: 7.5))
        let prices = try saved(CourierPrices.self, "courier-prices.json")
        #expect(prices.options.map(\.name) == ["Sample Road, Road", "Sample Express, Overnight"] && prices.options[0].eta == "1–2 business days" && prices.options[0].pickup.count == 5 && !prices.quote.isEmpty)
        #expect(prices.options[0].pickup[0].label.hasPrefix("Wednesday 30") && prices.options[1].door == w.form["signed"] && prices.options[0].when == "between 9am and 5pm")
        let bought = try saved(ServiceBought.self, "courier-booked.json")
        #expect(bought.paid && bought.sale?.kind == "courier" && bought.courier?.status == "booked")
        let one = try saved(CourierBooking.self, "courier.json")
        #expect(one.mine && one.label && one.canCancel && one.canAsk && one.price == 12.74 && one.number == "SR00004AU" && one.lookAgain == nil && one.carrying && !one.missed && one.name == "Sample Road, Road" && one.lot == 10987 && one.invoice != nil)
        #expect(w.todo(one).count == 3 && w.facts(one).first == CourierWords.Fact(label: "Pick-up", value: "Wednesday 30 December, between 9am and 5pm"))
        let way = try saved(CourierBooking.self, "courier-way.json")
        #expect(way.title == "On its way" && way.tone == "good" && way.events.map(\.what) == ["On its way", "Picked up from the sender"] && w.todo(way).isEmpty && !way.label)
        let utc = try #require(TimeZone(identifier: "UTC")), noon = try #require(ISO8601DateFormatter().date(from: "2026-12-28T12:00:00Z"))
        #expect(way.events.first?.when(zone: utc, now: noon) == "8:00 pm" && way.events.last?.when(zone: utc, now: noon) == "3:00 am")
        let all = try saved(Couriers.self, "couriers.json")
        #expect(all.on && all.couriers.map(\.status) == ["booked", "cancelled", "collected", "delivered"] && all.couriers[1].sale?.refunded == true)
        // on a sale, for its seller and its buyer
        struct Answer: Decodable { var listings: [MyListing] }
        let listings = try saved(Answer.self, "seller-couriers.json").listings
        let sales = try #require(listings.first).sales.compactMap(\.sale)
        #expect(sales.map(\.courierCan) == ["book", nil, "price", nil, nil])
        #expect(Set(sales.compactMap(\.courier?.role)) == ["seller", "buyer"])
        let toSend = Words.toSendList(listings)
        #expect(toSend.count == 2 && toSend.filter { $0.courier != nil }.allSatisfy { $0.state == "due" && $0.courier!.hasPrefix("Sample Road picks it up on ") })
        let coming = try #require(sales.first { $0.courier?.role == "buyer" }?.courier)
        #expect(coming.label && coming.price == nil && w.saleLine(coming, seller: true).hasPrefix("Your buyer has sent a courier. Have it packed and out on Wednesday 30 December"))
        let got = try saved(PurchaseDetail.self, "purchase-courier.json"), send = try saved(PurchaseDetail.self, "purchase-send.json")
        #expect(got.courier?.title == "On its way" && got.courier?.price == nil && got.courierCan == nil)
        #expect(send.courier == nil && send.courierCan == "book" && send.delivery?.kind == "pickup")
    }

    @Test func theCalls() async throws {
        let booked = String(decoding: try Fixture.api("courier-booked.json"), as: UTF8.self), one = String(decoding: try Fixture.api("courier.json"), as: UTF8.self)
        let estimate = String(decoding: try Fixture.api("courier-estimate.json"), as: UTF8.self), prices = String(decoding: try Fixture.api("courier-prices.json"), as: UTF8.self)
        let form = String(decoding: try Fixture.api("courier-form.json"), as: UTF8.self), all = String(decoding: try Fixture.api("couriers.json"), as: UTF8.self)
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/services", "/api/services/confirm": (200, booked)
            case "/api/couriers/estimate": (200, estimate)
            case "/api/couriers/prices": (200, prices)
            case "/api/couriers": (200, all)
            case let p where p.hasPrefix("/api/couriers/form"): (200, form)
            case "/api/couriers/4/label": (409, #"{"error":"The label's on its way. Try again in a minute."}"#)
            default: (200, one)
            }
        }
        let api = TyrebiterAPI(site: site, transport: fake)
        let home = CourierParty(name: "Sally Seller", line1: "12 Sample Street", suburb: "Eagle Farm", state: "QLD", postcode: "4009", phone: "0491 570 156")
        let box = ParcelDraft(kind: "box", length: "40", width: "30", height: "20", weight: "7.5", count: "1").typed
        _ = try await api.courierEstimate(from: home, parcel: box)
        #expect(fake.requests.last?.json == ["from": ["suburb": "Eagle Farm", "state": "QLD", "postcode": "4009", "business": false], "parcel": ["kind": "box", "length": 40, "width": 30, "height": 20, "weight": 7.5, "count": 1]])
        _ = try await api.courierForm(sale: "00000000-0000-4000-8000-000000001620")
        #expect(fake.requests.last?.path == "/api/couriers/form?invoice=00000000-0000-4000-8000-000000001620")
        _ = try await api.courierForm()
        #expect(fake.requests.last?.path == "/api/couriers/form")
        _ = try await api.courierPrices(sale: "s1", from: home, to: CourierParty(suburb: "Geelong", state: "VIC", postcode: "3220", business: true), parcel: box)
        #expect(fake.requests.last?.json?["invoice"] == "s1" && fake.requests.last?.json?["to"] == ["suburb": "Geelong", "state": "VIC", "postcode": "3220", "business": true])
        let order = CourierOrder(quote: "q", option: "swift", day: "2027-01-05", from: home, to: CourierParty(name: "Bo", company: "Bo's Garage", line1: "1 High St", line2: "Unit 2", phone: "0491570157"), contents: "Brake calipers", note: "By the door", agree: true)
        #expect(try await api.buyCourier(order, how: .saved(card: 9)).courier?.id == 4)
        let sent = try #require(fake.requests.last?.json)
        #expect(sent["kind"] == "courier" && sent["method"] == "card" && sent["card"] == 9 && sent["app"] == true && sent["booking"]?["agree"] == true && sent["booking"]?["day"] == "2027-01-05" && sent["booking"]?["quote"] == "q")
        #expect(sent["booking"]?["from"] == ["name": "Sally Seller", "company": .null, "line1": "12 Sample Street", "line2": .null, "phone": "0491 570 156"])
        #expect(sent["booking"]?["to"] == ["name": "Bo", "company": "Bo's Garage", "line1": "1 High St", "line2": "Unit 2", "phone": "0491570157"])
        #expect(try await api.couriers().couriers.count == 4)
        #expect(try await api.confirmCourier(session: "cs_test_1")?.id == 4)
        _ = try await api.cancelCourier(4)
        #expect(fake.requests.last?.path == "/api/couriers/4" && fake.requests.last?.json == ["op": "cancel"])
        _ = try await api.askAboutCourier(4, reason: "missed", note: "All day")
        #expect(fake.requests.last?.json == ["op": "help", "reason": "missed", "note": "All day"])
        await #expect(throws: APIFailure.self) { _ = try await api.courierLabel(4) }
        // what it's sent in is kept with a listing and a template, and left alone unless it's given
        _ = try? await api.saveListing(id: 7, step: "delivery", form: ListingForm(["title": "Calipers"]), parcel: box.json)
        #expect(fake.requests.last?.json?["parcel"] == box.json)
        _ = try? await api.saveListing(id: 7, step: "delivery", form: ListingForm(), parcel: .null)
        #expect(fake.requests.last?.json?["parcel"] == .null)
        _ = try? await api.saveListing(id: 7, step: "delivery", form: ListingForm())
        #expect(fake.requests.last?.json?["parcel"] == nil)
        _ = try? await api.saveTemplate(TemplateDraft(), parcel: box.json)
        #expect(fake.requests.last?.json?["template"]?["parcel"] == box.json)
        _ = try? await api.saveTemplate(TemplateDraft())
        #expect(fake.requests.last?.json?["template"]?["parcel"] == nil)
    }

    @Test func itsLinks() {
        #expect(Route.fromLink("/account/couriers") == .couriers() && Route.fromLink("/account/couriers?service=41&session=cs_test_a1B2") == .couriers(session: "cs_test_a1B2"))
        #expect(Route.fromLink("https://tyrebiter.com.au/account/couriers/12") == .courier(id: 12) && Route.fromLink("/account/couriers/x") == nil)
        #expect(Route.fromLink("/account/couriers/new?sale=ab-1") == .newCourier(sale: "ab-1") && Route.fromLink("/account/couriers/new") == .newCourier(sale: nil))
        #expect(Route.courier(id: 12).home == .account && Route.newCourier(sale: "x").menu == .couriers() && Route.couriers(session: "cs_1").beside)
    }
}
