import Foundation
import Testing
@testable import TyrebiterKit

/// Selling, word for word with the website (tests/fixtures/words/app.json "sell", from src/lib/sellWords.ts, listItem.ts
/// and listingPlans.ts), the shared words the app ships with, the plan picker's sums and the calls List an item makes.
/// The Android app's tests read the same cases.
struct SellingTests {
    static var sell: JSON { MemberWordsTests.cases["sell"] ?? .null }
    static func list(_ key: String, in group: JSON? = nil) -> [JSON] {
        if case let .array(a) = (group ?? sell)[key] { return a }
        return []
    }
    static func int(_ j: JSON?) -> Int? { j.flatMap { $0.isNull ? nil : Int($0.jsNumber) } }

    @Test func theStepsSentences() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        #expect(Self.list("kind").count >= 10)
        for c in Self.list("kind") { #expect(Words.listKind(c["one"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("photosLine") {
            #expect(Words.listPhotosLine(max: Self.int(c["max"]) ?? 0, one: c["one"]?.string ?? "", parts: c["parts"]?.bool ?? false) == c["out"]?.string)
        }
        for c in Self.list("photosMost") { #expect(Words.listPhotosMost(Self.int(c["max"]) ?? 0) == c["out"]?.string) }
        for c in Self.list("adding") { #expect(Words.listAdding(Self.int(c["n"]) ?? 0) == c["out"]?.string) }
        for c in Self.list("showPhoneHint") { #expect(Words.listShowPhoneHint(c["mobile"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("phoneShown") { #expect(Words.phoneShown(c["raw"]?.string ?? "") == c["out"]?.string, "\(c)") }
        for c in Self.list("askingRuns") { #expect(Words.listAskingRuns(Self.int(c["days"]) ?? 0) == c["out"]?.string) }
        for c in Self.list("days") { #expect(Words.listDays(Self.int(c["d"]) ?? 0, usual: Self.int(c["usual"]) ?? 0) == c["out"]?.string) }
        for c in Self.list("takeTitle") { #expect(Words.listTakeTitle(c["t"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("closesLine") { #expect(Words.listClosesLine(c["when"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("titleExample") {
            #expect(Words.listTitleExample(sell.titleExamples[c["category"]?.string ?? ""], suggestion: c["suggestion"]?.string) == c["out"]?.string)
        }
        // a live listing, changed until the first bid
        #expect(Self.list("saved").count == 6)
        for c in Self.list("kindLive") { #expect(Words.listKindLive(c["label"]?.string ?? "", one: c["one"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("closesLive") { #expect(Words.listClosesLive(c["when"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("saved") { #expect(Words.listSaved(paid: c["paid"]?.string, closes: c["closes"]?.string, account: c["account"]?.bool ?? false) == c["out"]?.string, "\(c)") }
        for c in Self.list("payAndSave") { #expect(Words.listPayAndSave(c["due"]?.number ?? 0) == c["out"]?.string) }
    }

    @Test func aSuggestedTitle() {
        #expect(Self.list("suggestTitle").count == 4)
        for c in Self.list("suggestTitle") {
            let f = c["form"] ?? .null
            let got = Words.suggestTitle(year: f["year"]?.string ?? "", make: f["make"]?.string ?? "", model: f["model"]?.string ?? "",
                                         variant: f["variant"]?.string ?? "", parts: ["car-parts", "car-stereos"].contains(f["category"]?.string ?? ""))
            #expect(got == c["out"]?.string, "\(c)")
        }
    }

    @Test func theHoursAndWhenItCloses() throws {
        for c in Self.list("hourLabel") { #expect(Words.hourLabel(Self.int(c["h"]) ?? 0) == c["out"]?.string) }
        let shared = try Fixture.shared()
        #expect(Self.list("closeAt").count >= 12)
        for c in Self.list("closeAt") {
            let start = try #require(Words.instant(c["start"]?.string))
            let zone = shared.zone(c["state"]?.string)
            let at = Words.closeAt(start, days: Self.int(c["days"]), hour: Self.int(c["hour"]), zone: zone)
            #expect(at == Words.instant(c["out"]?.string), "\(c)")
            #expect(Words.closeLabel(c["out"]?.string, zone: zone) == c["label"]?.string, "\(c)")
            #expect(Words.closesLine(c["out"]?.string, zone: zone) == c["closes"]?.string, "\(c)")
        }
        #expect(Self.list("timeLeft").count >= 10)
        for c in Self.list("timeLeft") { #expect(Words.timeLeft(seconds: Int64(Self.int(c["s"]) ?? 0)) == c["out"]?.string, "\(c)") }
    }

    @Test func thePlanPickersLines() {
        let plan = Self.sell["plan"]
        for c in Self.list("closesLine", in: plan) { #expect(Words.planClosesLine(c["when"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("askingLine", in: plan) { #expect(Words.planAskingLine(Self.int(c["days"]) ?? 0) == c["out"]?.string) }
        for c in Self.list("pricedFor", in: plan) { #expect(Words.planPricedFor(c["band"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("included", in: plan) { #expect(Words.planIncluded(c["pkg"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("subtitleHint", in: plan) { #expect(Words.planSubtitleHint(Self.int(c["max"]) ?? 0) == c["out"]?.string) }
        for c in Self.list("due", in: plan) { #expect(Words.planDue(c["due"]?.jsNumber ?? 0) == c["out"]?.string) }
        for c in Self.list("fromBalance", in: plan) { #expect(Words.planFromBalance(c["balance"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("balanceShort", in: plan) { #expect(Words.planBalanceShort(c["balance"]?.string ?? "") == c["out"]?.string) }
        #expect(Self.list("go", in: plan).count == 6)
        for c in Self.list("go", in: plan) {
            #expect(Words.planGo(due: c["due"]?.jsNumber ?? 0, fromBalance: c["fromBalance"]?.bool ?? false, live: c["live"]?.bool ?? false) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("notLive", in: plan) { #expect(Words.planNotLive(c["why"]?.string ?? "") == c["out"]?.string) }
    }

    @Test func theSharedSellingWords() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        #expect(sell.steps.map(\.value) == ["category", "details", "photos", "price", "delivery", "confirm"])
        #expect(sell.step("delivery") == "Shipping & payment")
        #expect(sell.saleKinds.map(\.key) == ["auction", "classified", "buynow"])
        #expect(sell.fields["cars"]?.map(\.key).contains("registration") == true)
        #expect(sell.fields["car-parts"]?.map(\.key) == ["condition", "make", "model"])
        #expect(sell.fields["cars"]?.first { $0.key == "transmission" }?.choices.isEmpty == false)
        #expect(sell.kinds["cars"]?.isEmpty == false && sell.ones["cars"] == "car")
        #expect(sell.acks.count >= 4 && sell.acks.allSatisfy { !$0.text.isEmpty })
        #expect(sell.included("premium") == ["subtitle", "highlight", "feature", "owing"] && sell.included("standard") == ["subtitle", "owing"] && sell.included("basic").isEmpty)
        #expect(sell.list["saleHow"] == "How do you want to sell it?" && sell.list.list("terms").count == 3)
        #expect(!sell.plan["noPromise"].isEmpty && !sell.done["liveLineAsking"].isEmpty && !sell.gate["authNote"].isEmpty)
        #expect(sell.page["edit"] == "Edit your listing." && !sell.page["yours"].isEmpty && !sell.list["keepPrice"].isEmpty)
        #expect(sell.blank["sale"]?.string == "auction" && sell.blank["show_phone"]?.bool == true)
    }

    @Test func aPlansPrice() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        let inc = sell.included
        // band 2's prices, as the API sends them (listing_price())
        let pk = ["basic": 49.0, "standard": 89.0, "premium": 149.0], ex = ["subtitle": 5.0, "highlight": 9.0, "feature": 29.0]
        #expect(Plans.price(ListingPlan(package: "basic", extras: ["feature", "highlight"]), packagePrices: pk, extraPrices: ex, included: inc) == 87)
        // a package's own extras cost nothing more; an unknown package is Basic
        #expect(Plans.price(ListingPlan(package: "standard", extras: ["subtitle"]), packagePrices: pk, extraPrices: ex, included: inc) == 89)
        #expect(Plans.clean(ListingPlan(package: "gold", extras: ["subtitle", "subtitle", "nope"]), included: inc) == ListingPlan(package: "basic", extras: ["subtitle"]))
        #expect(Plans.has(ListingPlan(package: "premium"), "feature", included: inc))
        // never moved down; more only when there's something new
        let current = ListingPlan(package: "standard", extras: ["highlight"])
        #expect(Plans.merge(current, ListingPlan(package: "basic", extras: ["feature"]), included: inc) == ListingPlan(package: "standard", extras: ["feature", "highlight"]))
        #expect(!Plans.more(current, ListingPlan(package: "basic", extras: ["subtitle"]), included: inc))
        #expect(Plans.more(current, ListingPlan(package: "premium"), included: inc))
        // parts' prices have cents
        #expect(Plans.price(ListingPlan(package: "standard", extras: ["feature"]), packagePrices: ["standard": 0.81], extraPrices: ["feature": 2.83], included: inc) == 3.64)
    }

    @Test func listingAnItemsCalls() async throws {
        let fake = FakeAPI { r in
            switch (r.method, r.path) {
            case ("POST", "/api/listings") where r.json?["op"]?.string == "edit":
                // a higher price band: the amount, until it's sent back as pay
                return r.json?["pay"] == nil ? (402, #"{"error":"It's now in a higher price band: $20 to pay.","code":"edit_fee","due":20,"account":true}"#)
                    : (200, #"{"ok":true,"paid":20,"ends_at":"2026-12-26T08:00:00+00:00","extended":false}"#)
            case ("POST", "/api/listings"): return (200, #"{"ok":true,"id":42}"#)
            case ("GET", "/api/listings?id=43"):
                return (200, #"{"id":43,"status":"live","form":{"category":"cars","sale":"auction"},"photos":[],"confirmed":true,"mediaMax":10,"edit":{"state":"open","locks":["category","state","sale","run_days","end_hour"],"closes":"2026-12-26T08:00:00+00:00"}}"#)
            case ("GET", "/api/listings?id=42"):
                return (200, #"{"id":42,"status":"draft","form":{"category":"cars","sale":"classified","asking_price":"32500","near_offer":true,"shipping":[{"label":"Brisbane","cost":0}]},"photos":[{"id":"b","path":"42/b.jpg","sort":1,"url":"https://p/b.jpg"},{"id":"a","path":"42/a.jpg","sort":0,"url":"https://p/a.jpg"}],"confirmed":true,"address":"","addressNotes":"","bank":{"name":"T Trader","bsb":"064000","account":"12345678","payid":""},"mediaMax":20,"edit":null}"#)
            case ("POST", "/api/listings/photos"): return (200, #"{"ok":true,"photo":{"id":"c","path":"42/c.jpg","sort":2,"url":"https://p/c.jpg"}}"#)
            case ("GET", "/api/listing-fee?lotId=42"):
                return (200, #"{"lotId":42,"status":"draft","state":"QLD","band":4,"bandText":"Under $5,000","prices":{"classified_days":60},"current":{"package":"basic","extras":[]},"paid":0,"hasPaid":false,"runDays":null,"endHour":null,"subtitle":null,"balance":"51.00","authenticated":true,"asking":true,"packagePrices":{"basic":9,"standard":29,"premium":59},"extraPrices":{"subtitle":5,"highlight":9,"feature":29}}"#)
            case ("POST", "/api/listing-fee"): return (200, #"{"paid":true,"live":false,"liveError":"it needs at least one photo"}"#)
            default: return (404, #"{"error":"Not found."}"#)
            }
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: fake)
        var form = ListingForm(["category": "cars"])
        form.set("kind", "ute")
        #expect(try await api.saveListing(id: nil, step: "category", form: form) == 42)
        #expect(fake.requests.last?.json?["op"]?.string == "save" && fake.requests.last?.json?["id"] == nil)
        #expect(fake.requests.last?.json?["form"]?["kind"]?.string == "ute")
        _ = try await api.saveListing(id: 42, step: "details", form: form)
        #expect(fake.requests.last?.json?["id"]?.number == 42 && fake.requests.last?.json?["step"]?.string == "details")

        let draft = try await api.listingDraft(42)
        #expect(draft.photos.map(\.id) == ["a", "b"] && draft.photos.first?.url == "https://p/a.jpg")
        #expect(draft.form.text("asking_price") == "32500" && draft.form.flag("near_offer") && draft.confirmed && draft.mediaMax == 20)
        #expect(draft.form.shipping == [ShipRow(label: "Brisbane", cost: "0")] && draft.shipTemplate == nil)
        #expect(draft.bank?.bsb == "064000" && draft.editState == nil)

        let photo = try await api.addListingPhoto(lotId: 42, jpeg: Data([0xFF, 0xD8, 0xFF, 0xD9]))
        #expect(photo.id == "c" && photo.sort == 2)
        let sent = try #require(fake.requests.last)
        #expect(sent.contentType?.hasPrefix("multipart/form-data; boundary=") == true)
        let body = String(decoding: sent.body ?? Data(), as: UTF8.self)
        #expect(body.contains("name=\"lotId\"\r\n\r\n42\r\n") && body.contains("filename=\"photo.jpg\"\r\nContent-Type: image/jpeg"))

        let view = try await api.planView(lotId: 42)
        #expect(view.asking && view.band == 4 && view.balance == 51 && view.classifiedDays == 60 && view.packagePrices["standard"] == 29)
        let paid = try await api.payPlan(lotId: 42, plan: ListingPlan(package: "standard"), options: ["subtitle": .null])
        #expect(paid == PlanPaid(live: false, liveError: "it needs at least one photo"))
        let pay = try #require(fake.requests.last?.json)
        #expect(pay["method"]?.string == "balance" && pay["plan"]?["package"]?.string == "standard" && pay["lotId"]?.number == 42)

        // a live listing until its first bid: what stays and when it closes; a change into a higher price band asks first
        let live = try await api.listingDraft(43)
        #expect(live.status == "live" && live.editState == "open" && live.locks.contains("state") && live.closes == "2026-12-26T08:00:00+00:00")
        let fee = await #expect(throws: APIFailure.self) { try await api.saveEdit(43, form: live.form) }
        #expect(fee?.code == "edit_fee" && fee?.due == 20 && fee?.account == true && fee?.message.contains("$20") == true)
        #expect(fake.requests.last?.json?["op"]?.string == "edit" && fake.requests.last?.json?["id"]?.number == 43 && fake.requests.last?.json?["pay"] == nil)
        let saved = try await api.saveEdit(43, form: live.form, pay: 20)
        #expect(saved.paid == 20 && saved.endsAt == "2026-12-26T08:00:00+00:00" && !saved.extended)
        #expect(fake.requests.last?.json?["pay"]?.number == 20)
    }
}
