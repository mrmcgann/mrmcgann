package au.com.tyrebiter.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant

/**
 * Live prices (build 25): a screen that's showing a listing asks what's newer than what it has, and is kept waiting until there's
 * something, so a bid is on it as soon as it's made (GET /api/live). When it can't be told it looks for itself every few seconds.
 * The numbers are shared.json's words.live and the rules the website's (src/lib/livePrices.ts), held to its answers by app.json's
 * toFollow, liveAddress, askAgainIn, lookAgainIn, lookAsWell, bidsNow and inFront. The iPhone app's LivePrices.
 */
@Serializable
data class LiveRules(
    /** The most listings followed in one go. */
    val most: Int = 60,
    /** An answer that hasn't come in this long (seconds) isn't coming. */
    val wait: Double = 30.0,
    /** At least this long from one answer to asking again. */
    val gap: Double = 0.5,
    /** Looking for itself: every [close] seconds for one that closes within [near], else every [otherwise]. */
    val near: Double = 120.0,
    val close: Double = 2.0,
    @SerialName("else") val otherwise: Double = 5.0,
    /** And it asks to be told again after so many seconds, the last of these over and over. */
    val again: List<Double> = listOf(2.0, 5.0, 15.0, 30.0),
    /** In a list, a listing's followed once it closes within this many minutes. */
    val soon: Double = 60.0,
) {
    /**
     * toFollow(): all of a screen's listings that can move (a member's [own] lists), or in a list anybody has, the ones closing
     * within the hour; the soonest first when there are more than can be asked about at once, always in the order of their numbers.
     */
    fun toFollow(list: List<Followed>, now: Instant, own: Boolean): List<Followed> {
        fun ends(l: Followed) = l.endsAt?.toEpochMilli() ?: Long.MAX_VALUE
        return list.filter { it.canMove && (own || (it.endsAt != null && ends(it) - now.toEpochMilli() < soon * 60_000)) }
            .distinctBy { it.id }.sortedWith(compareBy(::ends).thenBy { it.id }).take(most).sortedBy { it.id }
    }

    /** askAgainIn(): how long until it asks to be told again, after [tries] that didn't get anywhere ([random], 0 to 1). */
    fun askAgain(tries: Int, random: Double): Double = again[minOf(maxOf(1, tries), again.size) - 1] * (0.75 + random / 2)

    /** lookAgainIn(): and how long until it next looks for itself meanwhile, by what's closing soonest. */
    fun lookAgain(list: List<Followed>, now: Instant): Double =
        if (list.any { l -> l.endsAt != null && l.endsAt.toEpochMilli() - now.toEpochMilli() < near * 1_000 }) close else otherwise

    /** lookAsWell(): whether it looks for itself as well while it waits to be told: in an auction's last two minutes, and once it
     *  couldn't be told ([tries]), until it has been again. */
    fun looksAsWell(list: List<Followed>, now: Instant, tries: Int): Boolean = tries > 0 || lookAgain(list, now) <= close

    companion object {
        /** liveAddress(): each listing's number and the copy the screen has. [bids]: with its last ten; [extra]: something the screen
         *  can do without, the first to go when we're full. */
        fun address(list: List<Followed>, bids: Boolean = false, extra: Boolean = false): String =
            "/api/live?l=${list.sortedBy { it.id }.joinToString(",") { "${it.id}.${maxOf(0, it.rev)}" }}${if (bids) "&h=1" else ""}${if (extra) "&x=1" else ""}"

        /** lookAddress(): the same question answered at once, by the API itself. */
        fun look(list: List<Followed>, bids: Boolean = false): String = address(list, bids).replace("/api/live", "/api/lots/live")

        /** bidsNow(): a listing's bids as they are now: the last ten, as we're told them, then the older ones the screen has. */
        fun bidsNow(last: List<BidRow>, had: List<BidRow>): List<BidRow> {
            val oldest = if (last.size >= 10) Words.instant(last.last().createdAt) else null
            return if (oldest == null) last else last + had.filter { b -> Words.instant(b.createdAt)?.isBefore(oldest) == true }
        }

        /** The most of the member's own among a listing's last bids: past what they'd bid as far as this screen knows, they've bid
         *  from somewhere else (their phone, with this open on their tablet). */
        fun theirs(last: List<BidRow>?, mask: String?): Double = if (mask == null) 0.0 else last.orEmpty().filter { it.bidderMask == mask }.maxOfOrNull { it.amount } ?: 0.0

        /** isLeading(): whether the member's the one in front, by the name their own bids go by on it ([mask]). */
        fun leading(leader: String?, mask: String?): Boolean = mask != null && leader == mask

        /** isWinner(): whether it went to them, by that or by their purchase. */
        fun won(winner: String?, mask: String?, invoiceId: String?): Boolean = invoiceId != null || (mask != null && winner == mask)
    }
}

/** What following needs to know of a listing: [rev] is the number of the copy the screen has. */
data class Followed(val id: Long, val rev: Long, val status: String, val method: String?, val endsAt: Instant?) {
    /** Its price can still change by itself. (An asking price doesn't.) Followed until its result's in, not just until its time's up. */
    val canMove: Boolean get() = status == "live" && method != "classified"
}

/** The copy this screen has, for following it. */
val CardLot.followed: Followed get() = Followed(id, rev, status, method, Words.instant(endsAt))

/** What's newer than what a screen has: each listing as it is now. */
@Serializable
internal data class LiveNews(val lots: List<LiveState>)

/**
 * Follows what a screen shows, as the website does (web/src/app/core/live.ts): one question at a time, kept waiting until something's
 * changed, then asked again. When it can't be told it looks for itself every few seconds, and tries again to be told in a while,
 * looking as well until it has been; in an auction's last two minutes it always does both, since a live service that's stuck can't
 * say that it is.
 */
class LivePrices(private val api: TyrebiterApi, val rules: LiveRules, private val random: () -> Double = Math::random) {
    private class Away(val tries: Int, val until: Double)

    /** After it couldn't be told: how many times, and when to ask again (by the steady clock). What a screen can do without is turned
     *  away sooner, so that's kept apart. */
    private val away = mutableMapOf<Boolean, Away>()

    /** Until it's cancelled (a screen that's gone, or that nobody's looking at). [lots]: what's on the screen, each with the copy it
     *  has, as it is each time it's asked. Both are called where this is. */
    suspend fun follow(own: Boolean = false, bids: Boolean = false, extra: Boolean = false, lots: () -> List<Followed>, news: (List<LiveState>) -> Unit) {
        val clock = api.clock
        var looked = false
        while (true) {
            currentCoroutineContext().ensureActive()
            val list = rules.toFollow(lots(), clock.now(), own)
            if (list.isEmpty()) {
                rest(60.0)
                continue
            }
            // (while it isn't sure what time it is, it asks what's so now, once, before it waits to be told what's next)
            val began = clock.steady()
            val sure = clock.sure
            val may = away[extra]?.let { began >= it.until } ?: true
            val hear = may && (sure || looked)
            looked = !sure
            try {
                val (docs, told) = if (hear) heard(list, bids, extra) else api.look(LiveRules.look(list, bids)) to false
                currentCoroutineContext().ensureActive()
                if (docs.isNotEmpty()) news(docs)
                val took = (clock.steady() - began) / 1_000
                if (!hear) {
                    rest(if (may) rules.gap else rules.lookAgain(rules.toFollow(lots(), clock.now(), own), clock.now()))
                } else if (!told || docs.isNotEmpty() || took >= rules.gap) {
                    // told (or found by looking while it waited): not more often than anyone could read
                    if (told) away.remove(extra)
                    rest(rules.gap - took)
                } else {
                    // "nothing new" at once isn't being kept waiting for news: whoever's saying it isn't who should be
                    putOff(extra)
                }
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                if (hear) putOff(extra) else rest(rules.lookAgain(list, clock.now()))
            }
        }
    }

    /** What it follows of these now, by their numbers: when that changes, what's following is started again. */
    fun following(list: List<Followed>, own: Boolean): List<Long> = rules.toFollow(list, api.clock.now(), own).map { it.id }

    private fun putOff(extra: Boolean) {
        val tries = (away[extra]?.tries ?: 0) + 1
        away[extra] = Away(tries, api.clock.steady() + rules.askAgain(tries, random()) * 1_000)
    }

    private suspend fun rest(seconds: Double) = delay((maxOf(0.0, seconds) * 1_000).toLong())

    /** Told what's changed (true with it); or, when it looks as well (lookAsWell()), found by looking while it waits. */
    private suspend fun heard(list: List<Followed>, bids: Boolean, extra: Boolean): Pair<List<LiveState>, Boolean> = coroutineScope {
        val tries = away[extra]?.tries ?: 0
        val told = async { runCatching { api.hear(LiveRules.address(list, bids, extra), rules.wait) } }
        val looking = async {
            var found = emptyList<LiveState>()
            while (found.isEmpty()) {
                rest(rules.otherwise)
                if (!rules.looksAsWell(list, api.clock.now(), tries)) continue
                found = try {
                    api.look(LiveRules.look(list, bids))
                } catch (c: CancellationException) {
                    throw c
                } catch (_: Exception) {
                    emptyList()
                }
            }
            found
        }
        val got = select { told.onAwait { a -> a.map { it to true } }; looking.onAwait { Result.success(it to false) } }
        told.cancel()
        looking.cancel()
        got.getOrThrow()
    }
}

/** What a card's listing has come to since the screen was given it: null until something has. */
class CardNews internal constructor(internal var lot: CardLot) {
    internal var shown = 0
    internal val said = MutableStateFlow<LiveState?>(null)
    val live: StateFlow<LiveState?> get() = said
}

/**
 * The cards in lists anybody has (search, the home screen, a store): an auction that's closing within the hour changes on its card as
 * people bid. All that are on the screen are asked about in one question, and it's one a list can do without: the first to go when
 * there are too many of us. Everything here is on one thread, [scope]'s (the app's own).
 */
class CardPrices(private val prices: LivePrices, private val scope: CoroutineScope) {
    private val cards = mutableMapOf<Long, CardNews>()
    /** What the last ones scrolled away had come to, so a card that comes back is as it was left. */
    private val gone = object : LinkedHashMap<Long, CardNews>() {
        override fun removeEldestEntry(eldest: Map.Entry<Long, CardNews>): Boolean = size > 200
    }
    private var going: Job? = null
    private var settling: Job? = null
    private var asked = emptyList<Long>()

    /** Whether anybody's looking at the app. */
    var active = false
        set(value) {
            if (field == value) return
            field = value
            settle()
        }

    /** A card's on the screen; [hide] once it isn't. */
    fun show(lot: CardLot): CardNews {
        val one = cards.getOrPut(lot.id) { gone.remove(lot.id) ?: CardNews(lot) }
        if (lot.rev >= one.lot.rev) one.lot = lot
        one.shown++
        settle()
        return one
    }

    fun hide(id: Long) {
        val one = cards[id] ?: return
        if (--one.shown > 0) return
        cards.remove(id)
        if (one.said.value != null) gone[id] = one
        settle()
    }

    private val followed: List<Followed> get() = cards.values.map { it.lot.now(it.said.value).followed }

    /** Cards come and go a row at a time: looked at once they have. */
    private fun settle() {
        if (settling != null) return
        settling = scope.launch {
            delay(50)
            settling = null
            settled()
        }
    }

    private fun settled() {
        if (!active || cards.isEmpty()) {
            going?.cancel()
            going = null
            return
        }
        val now = prices.following(followed, own = false)
        if (going != null && now == asked) return
        going?.cancel()
        asked = now
        going = scope.launch { prices.follow(extra = true, lots = { followed }, news = { docs -> for (d in docs) cards[d.id]?.said?.value = d }) }
    }
}
