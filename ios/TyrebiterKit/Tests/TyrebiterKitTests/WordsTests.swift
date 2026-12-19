import Foundation
import Testing
@testable import TyrebiterKit

/// The app says money, time and feedback exactly as the website does (src/lib/format.ts, listingPlans.ts, feedback.ts),
/// and as the Android app's WordsTest checks.
struct WordsTests {
    @Test func money() {
        #expect(Words.money(20_000) == "$20,000")
        #expect(Words.money(1_234_567.5) == "$1,234,568")
        #expect(Words.money(0) == "$0")
        #expect(Words.money(nil) == "–")
        #expect(Words.grouped(-1_500) == "-1,500")
    }

    @Test func countdown() {
        #expect(Words.countdown(seconds: 6 * 86_400 + 3_600 + 13 * 60 + 40) == "6d 01h 13m")
        #expect(Words.countdown(seconds: 3 * 3_600 + 5 * 60 + 9) == "3h 05m 09s")
        #expect(Words.countdown(seconds: 9 * 60 + 4) == "9m 04s")
        #expect(Words.countdown(seconds: 0) == "Ended")
        #expect(Words.countdown(seconds: -5) == "Ended")
        let now = Words.instant("2026-12-12T08:00:00Z")!
        #expect(Words.countdown("2026-12-12T19:00:00+10:00", now: now) == "1h 00m 00s")
        #expect(Words.countdown(nil, now: now) == "–")
    }

    @Test func readsTheAPIsTimestamps() {
        let a = Words.instant("2026-12-12T19:00:00+10:00")
        let b = Words.instant("2026-12-12T09:00:00Z")
        #expect(a != nil && a == b)
        #expect(Words.instant("2026-12-11T13:29:56.605914+10:00") != nil)
        #expect(Words.instant("2026-12-11 03:29:56+00") != nil)
        #expect(Words.instant("not a date") == nil)
    }

    @Test func closesOnTheListingsOwnClock() {
        let brisbane = Zone(tz: "Australia/Brisbane", name: "Brisbane")
        let perth = Zone(tz: "Australia/Perth", name: "Perth")
        let melbourne = Zone(tz: "Australia/Melbourne", name: "Melbourne")
        // 7pm in Brisbane is 5pm in Perth, and 8pm in Melbourne (daylight saving)
        #expect(Words.closeLabel("2026-12-12T19:00:00+10:00", zone: brisbane) == "Saturday 12 December at 7pm Brisbane time")
        #expect(Words.closeLabel("2026-12-12T19:00:00+10:00", zone: perth) == "Saturday 12 December at 5pm Perth time")
        #expect(Words.closeLabel("2026-12-12T19:00:00+10:00", zone: melbourne) == "Saturday 12 December at 8pm Melbourne time")
        #expect(Words.closeLabel("2026-12-16T06:30:00+10:00", zone: brisbane) == "Wednesday 16 December at 6:30am Brisbane time")
        #expect(Words.closeLabel("2026-12-17T12:00:00+10:00", zone: brisbane) == "Thursday 17 December at 12pm Brisbane time")
    }

    @Test func feedback() {
        #expect(Words.feedbackLine(FeedbackSummary()) == "No feedback yet")
        #expect(Words.feedbackLine(FeedbackSummary(total: 52, positive: 51, negative: 1, percent: 98)) == "98% positive feedback (52)")
        #expect(Words.feedbackLine(FeedbackSummary(total: 2, neutral: 2)) == "No positive or negative feedback (2)")
        #expect(Words.sinceLine("2026-12-11T13:29:56.605914+10:00") == "Member since Friday, 11 December 2026")
        #expect(Words.sinceLine(nil) == "")
        #expect(Words.km(142_000) == "142,000 km")
    }

    @Test func specLines() throws {
        let shared = try Fixture.shared()
        func lot(_ category: String) -> CardLot { CardLot(id: 1, title: "x", status: "live", category: category) }
        var car = lot("cars"); car.odometer = 142_000; car.transmission = "Automatic"; car.fuel = "Diesel"
        #expect(Words.specLine(car, shared) == "142,000 km · Automatic · Diesel")
        var bare = lot("cars"); bare.year = 2009; bare.make = "Toyota"; bare.registration = "unregistered"
        #expect(Words.cardSpec(bare, shared) == "2009 Toyota · Unregistered")
        var bike = lot("motorbikes"); bike.odometer = 12_000; bike.engineCc = 650; bike.lams = true
        #expect(Words.specLine(bike, shared) == "12,000 km · 650 cc · LAMS")
        var boat = lot("boats"); boat.lengthM = 4.2; boat.hours = 300
        #expect(Words.specLine(boat, shared) == "4.2 m · 300 hrs")
        var van = lot("caravans"); van.berths = 4; van.lengthM = 6
        #expect(Words.specLine(van, shared) == "Sleeps 4 · 6 m")
        var trailer = lot("trailers"); trailer.gvmKg = 2_000
        #expect(Words.specLine(trailer, shared) == "ATM 2,000 kg")
        var part = lot("car-parts"); part.condition = "used"
        #expect(Words.cardSpec(part, shared) == "Used")
        #expect(shared.kindLabel("cars", "ute") == "Ute")
        #expect(shared.kindLabel(nil, "sedan") == "Sedan")
        #expect(shared.kindLabel("cars", "mystery") == "mystery")
        #expect(shared.kindLabel("cars", nil) == nil)
    }
}
