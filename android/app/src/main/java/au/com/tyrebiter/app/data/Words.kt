package au.com.tyrebiter.app.data

import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The same words and numbers as the website (src/lib/format.ts): "$20,000", "6d 01h 13m". */
object Words {
    /** Whole dollars, the Australian way: $20,000. */
    fun money(n: Double?): String = MemberWords.money(n, cents = false)

    /** The seconds in what's left: part of one is one, so it never says there's none while it's open. */
    private fun seconds(left: Duration): Long = left.seconds + if (left.nano > 0) 1 else 0

    /** Time left, as the website's countdown(): "6d 01h 13m", "3h 05m 09s", "9m 04s", or "Ended". */
    fun countdown(left: Duration): String {
        if (left.isNegative || left.isZero) return "Ended"
        val s = seconds(left)
        val d = s / 86400; val h = (s % 86400) / 3600; val m = (s % 3600) / 60; val sec = s % 60
        fun pad(v: Long) = v.toString().padStart(2, '0')
        return when {
            d > 0 -> "${d}d ${pad(h)}h ${pad(m)}m"
            h > 0 -> "${h}h ${pad(m)}m ${pad(sec)}s"
            else -> "${m}m ${pad(sec)}s"
        }
    }

    fun countdown(endsAt: String?, now: Instant = Instant.now()): String =
        instant(endsAt)?.let { countdown(Duration.between(now, it)) } ?: "–"

    /** The API's timestamps ("2026-12-16T18:00:00+10:00") as an instant; null when missing or unreadable. */
    fun instant(iso: String?): Instant? = try {
        if (iso.isNullOrBlank()) null else OffsetDateTime.parse(iso.replace(' ', 'T')).toInstant()
    } catch (_: Exception) {
        null
    }

    private val AU = Locale.forLanguageTag("en-AU")

    /** When a listing closes, on its own state's clock, as the website's closeLabel(): "Wednesday 16 December at 6pm Melbourne time". */
    fun closeLabel(endsAt: String?, zone: au.com.tyrebiter.app.data.Zone): String {
        val at = instant(endsAt) ?: return "–"
        val local = at.atZone(ZoneId.of(zone.tz))
        val day = DateTimeFormatter.ofPattern("EEEE d MMMM", AU).format(local)
        val hour = local.hour % 12
        val time = "${if (hour == 0) 12 else hour}${if (local.minute == 0) "" else ":" + local.minute.toString().padStart(2, '0')}${if (local.hour < 12) "am" else "pm"}"
        return "$day at $time ${zone.name} time"
    }

    private val DAY_SHORT = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
    private val MONTH_SHORT = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    /** When it closes, the way the reference site's listing says it, on the listing's own clock (closesLine() in
     *  src/lib/listingPlans.ts): "Closes: Fri 18th Dec, 7:00pm Brisbane time". Fixed names, never the system's. */
    fun closesLine(endsAt: String?, zone: au.com.tyrebiter.app.data.Zone): String {
        val at = instant(endsAt) ?: return "–"
        val local = at.atZone(ZoneId.of(zone.tz))
        val day = local.dayOfMonth
        val ord = if (day % 100 in 11..13) "th" else when (day % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
        val h12 = if (local.hour % 12 == 0) 12 else local.hour % 12
        val time = "$h12:${local.minute.toString().padStart(2, '0')}${if (local.hour < 12) "am" else "pm"}"
        return "Closes: ${DAY_SHORT[local.dayOfWeek.value - 1]} $day$ord ${MONTH_SHORT[local.monthValue - 1]}, $time ${zone.name} time"
    }

    /** Time left in words, the way the reference site's listing counts down (timeLeft() in src/lib/format.ts):
     *  "13 days, 23 hours, 56 minutes"; under a day with the seconds; "Closed" once it's over. */
    fun timeLeft(left: Duration): String {
        if (left.isNegative || left.isZero) return "Closed"
        val s = seconds(left)
        val d = s / 86400; val h = (s % 86400) / 3600; val m = (s % 3600) / 60; val sec = s % 60
        fun n(v: Long, w: String) = "$v $w${if (v == 1L) "" else "s"}"
        return when {
            d > 0 -> "${n(d, "day")}, ${n(h, "hour")}, ${n(m, "minute")}"
            h > 0 -> "${n(h, "hour")}, ${n(m, "minute")}, ${n(sec, "second")}"
            else -> "${n(m, "minute")}, ${n(sec, "second")}"
        }
    }

    /** The seller's feedback in a line, as the website's summaryLine(): "98% positive feedback (52)", "No feedback yet". */
    fun feedbackLine(s: au.com.tyrebiter.app.data.FeedbackSummary?): String = when {
        s == null || s.total == 0 -> "No feedback yet"
        else -> "${s.percent?.let { "${if (it % 1.0 == 0.0) it.toLong().toString() else it.toString()}% positive feedback" } ?: "No positive or negative feedback"} (${s.total})"
    }

    private val DAY_LONG = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    private val MONTH_LONG = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

    /** "Member since Friday, 1 August 2008" (Brisbane's day), as the website's sinceLine(). Fixed names, never the system's. */
    fun sinceLine(iso: String?): String = instant(iso)?.atZone(ZoneId.of("Australia/Brisbane"))?.let {
        "Member since ${DAY_LONG[it.dayOfWeek.value - 1]}, ${it.dayOfMonth} ${MONTH_LONG[it.monthValue - 1]} ${it.year}"
    } ?: ""

    /** A number the way the website's JavaScript writes it in a sentence: 4.2, 5 (never 5.0). */
    fun plain(n: Double): String = if (n % 1.0 == 0.0) n.toLong().toString() else n.toString()

    /** What a listing is in a line, as the website's specLine() (src/lib/vehicles.ts): "142,000 km · Automatic · Diesel". */
    fun specLine(lot: au.com.tyrebiter.app.data.CardLot, shared: au.com.tyrebiter.app.data.Shared): String {
        val n = { v: Long -> String.format(AU, "%,d", v) }
        val kind = shared.kindLabel(lot.category, lot.kind)
        val parts: List<String?> = when (lot.category) {
            "motorbikes" -> listOf(lot.odometer?.let { "${n(it)} km" }, lot.engineCc?.takeIf { it > 0 }?.let { "${n(it.toLong())} cc" }, if (lot.lams == true) "LAMS" else null)
            "caravans" -> listOf(kind, lot.berths?.takeIf { it > 0 }?.let { "Sleeps $it" }, lot.lengthM?.takeIf { it > 0 }?.let { "${plain(it)} m" })
            "boats" -> listOf(kind, lot.lengthM?.takeIf { it > 0 }?.let { "${plain(it)} m" }, lot.hours?.let { "${n(it)} hrs" })
            "machinery" -> listOf(kind, lot.hours?.let { "${n(it)} hrs" }, lot.fuel)
            "trailers" -> listOf(kind, lot.gvmKg?.takeIf { it > 0 }?.let { "ATM ${n(it.toLong())} kg" }, lot.lengthM?.takeIf { it > 0 }?.let { "${plain(it)} m" })
            else -> listOf(lot.odometer?.let { "${n(it)} km" }, lot.transmission, lot.fuel)
        }
        // new or a demonstrator, said first (migration 168; a part's card says its own condition)
        val tag = if (shared.category(lot.category)?.parts == true) null else shared.words.condition.tag(lot.condition, part = false)
        return (listOf(tag) + parts).filterNot { it.isNullOrBlank() }.joinToString(" · ")
    }

    /** The details of a part or gear (partFacts()): new or used, its type, then what it suits or its own brand, model and size. */
    fun partFacts(lot: au.com.tyrebiter.app.data.CardLot, variant: String?, category: Category): List<Pair<String, String>> {
        val own = mapOf("make" to lot.make, "model" to lot.model, "variant" to variant)
        return listOf(
            "Condition" to when (lot.condition) { "new" -> "New"; "used" -> "Used"; else -> null },
            "Type" to category.kinds[lot.kind],
        ).plus(category.rows.map { r -> r.label to r.of.mapNotNull { own[it]?.ifEmpty { null } }.joinToString(" ") })
            .mapNotNull { (k, v) -> v?.takeIf { it.isNotEmpty() }?.let { k to it } }
    }

    /** The card's line under the title, as the website's market card: parts by condition and kind, the rest by specLine. */
    fun cardSpec(lot: au.com.tyrebiter.app.data.CardLot, shared: au.com.tyrebiter.app.data.Shared): String? {
        val parts = if (shared.category(lot.category)?.parts == true) {
            listOf(when (lot.condition) { "new" -> "New"; "used" -> "Used"; else -> null }, shared.kindLabel(lot.category, lot.kind))
        } else {
            listOf(specLine(lot, shared).ifBlank { listOfNotNull(lot.year?.toString(), lot.make).joinToString(" ") }, if (lot.registration == "unregistered") "Unregistered" else null)
        }
        return parts.filterNot { it.isNullOrBlank() }.joinToString(" · ").ifBlank { null }
    }

    /** "1,234" the Australian way. */
    fun count(n: Int): String = String.format(AU, "%,d", n)

    /** The kilometres on the clock: "142,000 km". */
    fun km(n: Long?): String? = n?.let { String.format(AU, "%,d km", it) }
}
