package au.com.tyrebiter.app.data

import okhttp3.Interceptor
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

/**
 * What a device knows of our clock (OurClock in src/lib/serverClock.ts): how far ahead of its own steady clock ours is, in
 * thousandths of a second, somewhere from [low] to [high]; and whether we've said it as exactly as that.
 */
data class OurClock(val low: Double, val high: Double, val exact: Boolean) {
    /** What to add to the device's steady clock for the time by ours. */
    val ahead: Double get() = (low + high) / 2
}

/** The website's rules (src/lib/serverClock.ts), held to its answers by app.json's ourClock. */
object ClockRules {
    private class Said(val came: Double, val left: Double, val exact: Boolean)

    /** clockSaid(): when a question reached us and when its answer left, by our clock; to the second from an ordinary Date. */
    private fun said(now: String?, date: String?): Said? {
        val two = now.orEmpty().split(' ').filter { it.isNotEmpty() }.take(2).map { it.toDoubleOrNull() ?: Double.NaN }
        if (two.size == 2 && two[0] > 0 && two[1] >= two[0]) return Said(two[0], two[1], true)
        val at = date?.let { runCatching { ZonedDateTime.parse(it, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() }.getOrNull() } ?: return null
        return Said(at + 999.0, at.toDouble(), false)
    }

    /**
     * clockHeard(): what it knows after an answer to a question sent at [sent] that came at [got], by its steady clock. Narrowed
     * down by each one; started again by one that says it's later than we thought it could be; and an old copy, or one the device
     * is let keep, says nothing about now.
     */
    fun heard(was: OurClock?, sent: Double, got: Double, now: String?, date: String?, cache: String?): OurClock? {
        val said = said(now, date) ?: return was
        if ((was?.exact == true && !said.exact) || kept(cache)) return was
        val low = said.left - got
        val high = said.came + 1 - sent
        if (was == null || was.exact != said.exact || low > was.high) return OurClock(low, high, said.exact)
        if (high < was.low) return was
        return OurClock(maxOf(low, was.low), minOf(high, was.high), said.exact)
    }

    /** max-age of a second or more: it may be this device's own copy, from a while ago. (s-maxage is only the edge's.) */
    private fun kept(cache: String?): Boolean =
        cache != null && cache.split(',', ' ').any { it.startsWith("max-age=") && it.getOrNull(8) in '1'..'9' }
}

/**
 * What time it is by our clock, not the device's (build 25): an auction closes on the second we say, so every countdown goes by it.
 * Each answer from the API says when it was asked for and when it left us (X-Now), and this keeps what they come to ([interceptor],
 * on the app's own HTTP client).
 */
class ServerClock(
    /** The device's steady clock, in thousandths of a second: one nobody can set, which goes on while it's asleep. */
    val steady: () -> Double = { android.os.SystemClock.elapsedRealtimeNanos() / 1e6 },
    private val device: () -> Long = System::currentTimeMillis,
) {
    @Volatile private var known: OurClock? = null

    /** The time by our clock: the device's own until we've said. */
    fun now(): Instant = Instant.ofEpochMilli(known?.let { Math.floor(steady() + it.ahead).toLong() } ?: device())

    /** Whether that's to a few thousandths of a second. */
    val sure: Boolean get() = known?.exact == true

    /** An answer came to something that was asked at [sent] (by the steady clock). */
    fun heard(sent: Double, now: String?, date: String?, cache: String?) {
        val got = steady()
        synchronized(this) { known = ClockRules.heard(known, sent, got, now, date, cache) }
    }

    /** OkHttp's, on what goes over the network: never the device's own copy of an answer. */
    val interceptor = Interceptor { chain ->
        val sent = steady()
        chain.proceed(chain.request()).also { heard(sent, it.header("X-Now"), it.header("Date"), it.header("Cache-Control")) }
    }

    companion object {
        /** From [now], how long until the next second begins, in thousandths (a moment after it does, never before): when a countdown's
         *  next drawn, so it changes as each second does and an auction that closes at nine says so at nine. */
        fun untilNext(now: Instant): Long = 1_010 - Math.floorMod(now.toEpochMilli(), 1_000L)
    }
}
