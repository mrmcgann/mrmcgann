package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.FeedbackSummary
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.Zone
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Duration
import java.time.Instant

/** The app says money, time and feedback exactly as the website does (src/lib/format.ts, listingPlans.ts, feedback.ts). */
class WordsTest {
    @Test fun money() {
        assertEquals("$20,000", Words.money(20000.0))
        assertEquals("$1,234,568", Words.money(1234567.5))
        assertEquals("$0", Words.money(0.0))
        assertEquals("–", Words.money(null))
    }

    @Test fun countdown() {
        assertEquals("6d 01h 13m", Words.countdown(Duration.ofDays(6).plusHours(1).plusMinutes(13).plusSeconds(40)))
        assertEquals("3h 05m 09s", Words.countdown(Duration.ofHours(3).plusMinutes(5).plusSeconds(9)))
        assertEquals("9m 04s", Words.countdown(Duration.ofMinutes(9).plusSeconds(4)))
        assertEquals("Ended", Words.countdown(Duration.ZERO))
        assertEquals("Ended", Words.countdown(Duration.ofSeconds(-5)))
        val now = Instant.parse("2026-12-12T08:00:00Z")
        assertEquals("1h 00m 00s", Words.countdown("2026-12-12T19:00:00+10:00", now))
        assertEquals("–", Words.countdown(null, now))
    }

    @Test fun closesOnTheListingsOwnClock() {
        val perth = Zone("Australia/Perth", "Perth")
        val brisbane = Zone("Australia/Brisbane", "Brisbane")
        val melbourne = Zone("Australia/Melbourne", "Melbourne")
        // 7pm in Brisbane is 5pm in Perth, and 8pm in Melbourne (daylight saving)
        assertEquals("Saturday 12 December at 7pm Brisbane time", Words.closeLabel("2026-12-12T19:00:00+10:00", brisbane))
        assertEquals("Saturday 12 December at 5pm Perth time", Words.closeLabel("2026-12-12T19:00:00+10:00", perth))
        assertEquals("Saturday 12 December at 8pm Melbourne time", Words.closeLabel("2026-12-12T19:00:00+10:00", melbourne))
        assertEquals("Wednesday 16 December at 6:30am Brisbane time", Words.closeLabel("2026-12-16T06:30:00+10:00", brisbane))
        assertEquals("Thursday 17 December at 12pm Brisbane time", Words.closeLabel("2026-12-17T12:00:00+10:00", brisbane))
    }

    @Test fun feedback() {
        assertEquals("No feedback yet", Words.feedbackLine(FeedbackSummary()))
        assertEquals("98% positive feedback (52)", Words.feedbackLine(FeedbackSummary(total = 52, positive = 51, negative = 1, percent = 98.0)))
        assertEquals("No positive or negative feedback (2)", Words.feedbackLine(FeedbackSummary(total = 2, neutral = 2)))
        assertEquals("Member since Friday, 11 December 2026", Words.sinceLine("2026-12-11T13:29:56.605914+10:00"))
        assertEquals("", Words.sinceLine(null))
    }

    @Test fun kilometres() {
        assertEquals("142,000 km", Words.km(142000))
        assertEquals(null, Words.km(null))
    }
}

/** The card's line under the title matches the website's specLine() for each kind of listing. */
class SpecLineTest {
    private val shared = au.com.tyrebiter.app.data.TyrebiterApi.json.decodeFromString(
        au.com.tyrebiter.app.data.Shared.serializer(), java.io.File("src/main/assets/shared.json").readText(),
    )
    private fun lot(category: String) = au.com.tyrebiter.app.data.CardLot(id = 1, title = "x", status = "live", category = category)

    @Test fun cars() {
        assertEquals("142,000 km · Automatic · Diesel", Words.specLine(lot("cars").copy(odometer = 142000, transmission = "Automatic", fuel = "Diesel"), shared))
        // nothing to say: the year and make, and that it's unregistered
        assertEquals("2009 Toyota · Unregistered", Words.cardSpec(lot("cars").copy(year = 2009, make = "Toyota", registration = "unregistered"), shared))
    }

    @Test fun bikesBoatsCaravansTrailers() {
        assertEquals("12,000 km · 650 cc · LAMS", Words.specLine(lot("motorbikes").copy(odometer = 12000, engineCc = 650, lams = true), shared))
        assertEquals("4.2 m · 300 hrs", Words.specLine(lot("boats").copy(lengthM = 4.2, hours = 300), shared))
        assertEquals("Sleeps 4 · 6 m", Words.specLine(lot("caravans").copy(berths = 4, lengthM = 6.0), shared))
        assertEquals("ATM 2,000 kg", Words.specLine(lot("trailers").copy(gvmKg = 2000), shared))
    }

    @Test fun parts() {
        assertEquals("Used", Words.cardSpec(lot("car-parts").copy(condition = "used"), shared))
        // as the website's kindLabel(): the category's own kinds, else the kind as it is
        assertEquals("Ute", shared.kindLabel("cars", "ute"))
        assertEquals("Sedan", shared.kindLabel(null, "sedan"))
        assertEquals("mystery", shared.kindLabel("cars", "mystery"))
        assertEquals(null, shared.kindLabel("cars", null))
    }
}
