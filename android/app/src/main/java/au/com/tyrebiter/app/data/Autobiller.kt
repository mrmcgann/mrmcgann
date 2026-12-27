package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.format.DateTimeParseException

/**
 * Autobiller (migration 133; src/lib/autobiller.ts), the reference site's "post-paid option" for the balance: what a member owes in
 * Tyrebiter fees charged each Thursday to a saved card they chose, emailed the day before. It's turned on, changed and
 * turned off on the website, as the reference site's is; the app shows it on the balance (my_balance()'s autobiller) and opens the
 * website's page to manage it. The lines are the website's, held by app.json's autobiller and autobillerDays cases.
 */
@Serializable
data class AutobillerCharge(
    val id: Long = 0,
    /** The charge day, "YYYY-MM-DD" (Brisbane's). */
    @SerialName("due_on") val dueOn: String = "",
    val owed: Double = 0.0,
    val fee: Double = 0.0,
    val total: Double = 0.0,
    /** What was charged, once it's being taken. */
    val charged: Double? = null,
    /** "told", "charging", "paid", "failed" or "cancelled". */
    val status: String = "told",
    val card: String? = null,
)

/** The card Autobiller charges, as the API names it. */
@Serializable
data class AutobillerCard(val id: Long = 0, val name: String? = null)

/**
 * A member's Autobiller as my_balance() gives it (autobiller_doc()): on or off, the card it charges, what's owed, the
 * next charge day and the week's charge. Never Stripe's ids.
 */
@Serializable
data class AutobillerState(
    val on: Boolean = false,
    val card: AutobillerCard? = null,
    val balance: Double = 0.0,
    val owe: Double = 0.0,
    @SerialName("next_on") val nextOn: String? = null,
    val charge: AutobillerCharge? = null,
)

/** Autobiller's words (shared.json's words.autobiller = AUTOBILLER_LIMITS, AUTOBILLER_BALANCE and PAY_AUTOBILLER). */
@Serializable
data class AutobillerWords(
    val limits: Limits = Limits(),
    /** The balance's lines, by key ("on", "setUp", "onWebsite"). */
    val balance: Map<String, String> = emptyMap(),
    /** The plan picker's, by key ("covers"). */
    val pay: Map<String, String> = emptyMap(),
) {
    /** The charge day (ISO: 4 is Thursday), its hour, how far below zero fees can go while it's on, and the least it charges. */
    @Serializable
    data class Limits(val day: Int = 4, val hour: Int = 9, val limit: Double = 500.0, val least: Double = 1.0)

    /** One of the balance's lines, its blanks filled ("{card}"). */
    fun word(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(balance[key] ?: "", blanks)
}

/** Autobiller's sums and sentences, word for word with src/lib/autobiller.ts. */
object AutobillerLines {
    private val WEEKDAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

    private fun day(s: String?): LocalDate? {
        val d = (s ?: "").take(10)
        if (!Regex("""\d{4}-\d{2}-\d{2}""").matches(d)) return null
        return try { LocalDate.parse(d) } catch (_: DateTimeParseException) { null }
    }

    /** "Thursday 31 December" (chargeDay()): fixed names, no year; "" for a day that isn't one. */
    fun chargeDay(day: String?): String {
        val d = day(day) ?: return ""
        return "${WEEKDAYS[d.dayOfWeek.value - 1]} ${d.dayOfMonth} ${MONTHS[d.monthValue - 1]}"
    }

    /** The next charge day after a day ("YYYY-MM-DD"): next Thursday, never the day itself (nextChargeDay()). */
    fun nextChargeDay(today: String, chargeDay: Int = 4): String {
        val next = (day(today) ?: return "").plusDays(1)
        return next.plusDays(((chargeDay - next.dayOfWeek.value + 7) % 7).toLong()).toString()
    }

    /** The balance's line (balanceLine()): on, with its card; or what it does. */
    fun balanceLine(a: AutobillerState?, words: AutobillerWords): String =
        if (a?.on != true) words.word("off") else words.word("on", mapOf("card" to (a.card?.name ?: "card")))

    /** Under the balance when it's below zero and Autobiller's on: when it's charged (owesLine()); null otherwise. */
    fun owesLine(a: AutobillerState?, words: AutobillerWords): String? {
        if (a?.on != true || a.owe <= 0) return null
        val c = a.charge
        if (c != null && (c.status == "told" || c.status == "charging")) {
            return words.word("owesCharge", mapOf("total" to MemberWords.money(c.charged ?: c.total, true), "day" to chargeDay(c.dueOn)))
        }
        val next = a.nextOn?.takeIf { it.isNotEmpty() } ?: return null
        return words.word("owesNext", mapOf("day" to chargeDay(next)))
    }
}
