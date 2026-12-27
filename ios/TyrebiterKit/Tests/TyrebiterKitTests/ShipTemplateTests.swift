import Foundation
import Testing
@testable import TyrebiterKit

/// Shipping templates (migrations 92 to 94), as the website's page has them: the API's answer as it gives it
/// (tests/fixtures/api/shipping-templates.json), the lines and counts word for word with the website's
/// (tests/fixtures/words/app.json's templateLines, timeRows and templateCounts), one being made, and the calls. The Android
/// app's ShipTemplateTest is the same.
struct ShipTemplateTests {
    static func texts(_ j: JSON?) -> [String] {
        if case let .array(a) = j { return a.compactMap(\.string) }
        return []
    }
    static func template(_ j: JSON?) throws -> ShippingTemplate { try JSONDecoder().decode(ShippingTemplate.self, from: try JSONEncoder().encode(j ?? .null)) }
    static func words() throws -> TemplateWords { try #require(try Fixture.shared().words.templates) }
    static func mine() throws -> ShippingTemplates { try JSONDecoder().decode(ShippingTemplates.self, from: try Fixture.api("shipping-templates.json")) }

    @Test func theLinesReadAsTheWebsites() throws {
        let w = try Self.words()
        let lines = MemberWordsTests.list("templateLines")
        #expect(lines.count == 6)
        for c in lines { #expect(w.lines(try Self.template(c["t"]), zone: c["zone"]?.string ?? "") == Self.texts(c["out"]), "\(c)") }
        for c in MemberWordsTests.list("timeRows") {
            let t = try Self.template(c["t"])
            #expect(Words.timeRows(shipFree: t.shipFree, rows: t.shipping.count, times: t.times) == Self.texts(c["out"]), "\(c)")
        }
        let counts = MemberWordsTests.cases["templateCounts"] ?? .null
        func each(_ key: String, _ say: (Int, Int) -> String) {
            guard case let .array(all) = counts[key] else { Issue.record("no \(key) cases"); return }
            for c in all { #expect(say(Int(c["n"]?.number ?? 0), Int(c["kept"]?.number ?? 0)) == c["out"]?.string, "\(key) \(c)") }
        }
        each("on") { n, _ in w.on(n) }
        each("removeAsk") { n, _ in w.removeAsk(n) }
        each("deleted") { n, _ in w.deleted(n) }
        each("useGo") { n, _ in w.useGo(n) }
        each("saved") { w.saved(changed: $0, kept: $1) }
        each("used") { w.used(applied: $0, kept: $1) }
        #expect(w["title"] == "Shipping templates")
        #expect(w["pickOn", ["name": "Pallet"]] == "On your template Pallet. Change anything here and it comes off the template.")
        #expect(w.times.contains { $0.value == "2-5" } && w.handling.count == 11 && w.cutoffs.first?.label == "6am" && w.limits.max == 20)
    }

    @Test func theAPIsAnswerDecodes() throws {
        let v = try Self.mine(), w = try Self.words()
        #expect(v.templates.map(\.name) == ["Courier parcel", "Free satchel", "Pallet"])
        let courier = v.templates[0]
        #expect(courier.listings == 2 && courier.combine == 2 && courier.handling == 2 && courier.cutoff == "14:00" && courier.times == ["2-5", "1"])
        #expect(w.lines(courier, zone: "Brisbane") == [
            "Pick-up from the seller", "Courier Australia-wide: $15 (2–5 business days)", "Brisbane metro (Queensland only): $8.50 (1 business day)",
            "Combined shipping, with another item from this seller: $2",
            "Sent within 2 business days of payment (paid by 2pm Brisbane time on a business day counts from that day).",
            "On a listing of several, each shipping cost is for each item",
        ])
        // one that's had a sale can't go on another
        #expect(v.listings?.map(\.can) == [true, true, false, true] && v.listings?.first?.stockRef == "HL-204-L")
    }

    @Test func oneBeingMade() throws {
        let w = try Self.words()
        var d = TemplateDraft(blank: w.blank)
        #expect(d.pickup == "allowed" && d.cutoff == "12:00" && d.handling.isEmpty && !d.ships && d.form.shipMode == "none")
        // the seller's own costs: a row to fill in, and it ships once one's named and priced
        d.mode("costs")
        #expect(d.form.shipping == [ShipRow()] && d.times == [""] && !d.ships)
        d.time(0, "2-5")
        d.set(rows: [ShipRow(label: "Courier Australia-wide", cost: "15", to: "AU")])
        // a delivery time chosen before the rest stays with its row
        #expect(d.ships && d.times == ["2-5"])
        d.addRow()
        d.set(rows: [ShipRow(label: "Courier Australia-wide", cost: "15", to: "AU"), ShipRow(label: "Brisbane metro", cost: "8.50", to: "QLD")])
        d.time(1, "1")
        #expect(d.times == ["2-5", "1"])
        (d.name, d.combine, d.handling, d.cutoff) = ("  Courier   parcel ", "", "2", "14:00")
        let sent = d.json
        #expect(sent["name"] == "Courier parcel" && sent["combine"]?.number == 0 && sent["handling"]?.number == 2 && sent["cutoff"] == "14:00" && Self.texts(sent["times"]) == ["2-5", "1"])
        #expect(sent["shipping"] == [["label": "Courier Australia-wide", "cost": "15", "to": "AU"], ["label": "Brisbane metro", "cost": "8.50", "to": "QLD"]])
        // a price that isn't a number goes as it's typed, so the API says what's wrong with it
        d.combine = "two"
        #expect(d.json["combine"] == "two")
        (d.handling, d.combine) = ("", nil)
        #expect(d.json["handling"]?.isNull == true && d.json["combine"]?.isNull == true)
        // a cost taken off takes its time with it, and the last one combined shipping too
        d.combine = "2"
        d.removeRow(0)
        #expect(d.times == ["1"] && d.form.shipping.map(\.label) == ["Brisbane metro"] && d.combine == "2")
        var none = d
        none.removeRow(0)
        #expect(none.combine == nil && none.times.isEmpty)
        // picked up, or not shipped at all: nothing left to combine or time
        var must = d
        must.pick("must")
        #expect(must.combine == nil && must.form.shipping.isEmpty && !must.ships && must.pickup == "must")
        var free = d
        free.mode("free")
        #expect(free.ships && free.combine == nil && free.times == ["1"] && free.form.flag("ship_free"))
        free.mode("later")
        #expect(!free.ships)
        // one of theirs, opened and sent back as it was
        let t = try Self.mine().templates[0]
        let again = TemplateDraft(t)
        #expect(again.id == t.id && again.combine == "2" && again.handling == "2" && again.times == t.times)
        #expect(again.form.shipping == [ShipRow(label: "Courier Australia-wide", cost: "15", to: "AU"), ShipRow(label: "Brisbane metro", cost: "8.50", to: "QLD")])
        #expect(w.lines(again.asKept, zone: "Brisbane") == w.lines(t, zone: "Brisbane"))
    }

    @Test func theCallsAndAListingOnOne() async throws {
        let answer = #"{"id":3,"changed":2,"kept":1,"listings":2,"applied":1,"templates":[{"id":3,"name":"Pallet","listings":2}]}"#
        let saved = String(decoding: try Fixture.api("shipping-templates.json"), as: UTF8.self)
        let fake = FakeAPI { r in
            switch (r.method, r.path) {
            case ("GET", "/api/seller/shipping-templates"): (200, #"{"max":20,"templates":[]}"#)
            case ("GET", "/api/seller/shipping-templates?listings=1"): (200, saved)
            case ("POST", "/api/seller/shipping-templates"): (200, answer)
            case ("POST", "/api/listings"): (200, #"{"ok":true,"id":42}"#)
            default: (404, "{}")
            }
        }
        let api = TyrebiterAPI(site: CardsTests.site, transport: fake), w = try Self.words()
        #expect(try await api.shippingTemplates().listings == nil)
        #expect(try await api.shippingTemplates(listings: true).listings?.count == 4)
        var d = TemplateDraft(blank: w.blank)
        d.name = "Pallet"
        d.mode("later")
        let change = try await api.saveTemplate(d)
        #expect(w.saved(changed: change.changed, kept: change.kept) == "Saved. 2 listings changed with it. 1 listing with a bid or a sale keeps its shipping until it's relisted.")
        #expect(fake.requests.last?.json?["op"] == "save" && fake.requests.last?.json?["template"]?["name"] == "Pallet" && change.templates.first?.listings == 2)
        _ = try await api.deleteTemplate(3)
        #expect(fake.requests.last?.json == ["op": "delete", "id": 3])
        _ = try await api.useTemplate(3, on: [10716, 10718])
        #expect(fake.requests.last?.json == ["op": "apply", "id": 3, "lots": [10716, 10718]])

        // a listing's form on a template: its pick-up and shipping, where each cost delivers to with it; and off it
        let t = try Self.mine().templates[0]
        var form = ListingForm(["category": "car-parts", "pickup": "none", "ship_free": true])
        form.use(t)
        #expect(form.text("pickup") == "allowed" && !form.flag("ship_free") && form.shipMode == "costs" && form.shipping[1].to == "QLD" && form.category == "car-parts")
        _ = try await api.saveListing(id: nil, step: "delivery", form: form, template: t.id)
        #expect(fake.requests.last?.json?["shipTemplate"]?.number == 1)
        #expect(fake.requests.last?.json?["form"]?["shipping"] == [["label": "Courier Australia-wide", "cost": "15", "to": "AU"], ["label": "Brisbane metro", "cost": "8.50", "to": "QLD"]])
        _ = try await api.saveListing(id: 42, step: "delivery", form: form)
        #expect(fake.requests.last?.json?["shipTemplate"]?.isNull == true)
    }

    @Test func itsScreenAndLink() {
        #expect(Route.fromLink("https://tyrebiter.com.au/sell/shipping-templates") == .shippingTemplates)
        #expect(Route.shippingTemplates.home == .account && Route.shippingTemplates.menu == .myListings(tab: nil))
    }
}
