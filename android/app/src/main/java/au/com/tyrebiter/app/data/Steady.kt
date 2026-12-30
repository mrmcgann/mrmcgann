package au.com.tyrebiter.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Headers
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLHandshakeException

/**
 * Keeping on when an answer doesn't come (build 24): how often something's asked for again, what a press is called so it's only
 * ever done once, and what's said when we never heard. The website's own (shared.json's words.steady, from src/lib/steady.ts).
 */
@Serializable
data class SteadyWords(
    /** The header a press's name goes in. */
    val header: String = "Idempotency-Key",
    /** Seconds before each time a press is sent again, and never begun again once this long has gone by. */
    val presses: List<Double> = emptyList(),
    val enough: Double = 20.0,
    /** Minutes a press that was never answered keeps its name, so pressing it again can't do it twice. */
    val same: Double = 10.0,
    /** Minutes after which what's on the screen says when it's from. */
    val old: Double = 3.0,
    /** Seconds one try at a press gets. */
    val press: Double = 35.0,
    /** Seconds before each time what a screen shows is asked for again. */
    val reads: List<Double> = emptyList(),
    /** With a copy on the device from last time: how many seconds a new one gets, how many once it's known that nothing's answering, and how many hours a copy is kept. */
    val copy: Double = 6.0,
    val known: Double = 2.0,
    val keep: Double = 24.0,
    /** A press nobody answered; and a bid that turned out to be in, or not. */
    val unsure: String = "",
    val bidIn: String = "",
    val bidOut: String = "",
    /** Beside paying by card while cards can't be taken: the way to pay without one. */
    val topUp: String = "",
)

/** What came back one of the times something was sent: 0 when nothing did. */
data class Heard(val status: Int, val said: JsonElement?)

/** The website's rules (src/lib/steady.ts), held to its answers by app.json. */
object SteadyRules {
    /** What our own "not now" says when it's worth asking again. */
    private val notYet = setOf("busy", "stripe_waiting", "unreached")

    private fun text(said: JsonElement?, key: String): String = ((said as? JsonObject)?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content ?: ""

    /** noAnswer(): nothing got through (0), or whoever answered is only passing on that we didn't, or can't just yet. */
    fun noAnswer(status: Int, said: JsonElement?): Boolean {
        if (status == 0) return true
        if (status != 502 && status != 503 && status != 504) return false
        return text(said, "error").isEmpty() || text(said, "code") in notYet
    }

    /** saysNothing(): no answer, something of ours went wrong, or we've been asked too often. */
    fun saysNothing(status: Int, said: JsonElement?): Boolean = noAnswer(status, said) || status == 500 || status == 429 || status == 408

    /** pressAgain(): no answer, or the first one's still going. */
    fun pressAgain(status: Int, said: JsonElement?): Boolean = noAnswer(status, said) || (status == 409 && text(said, "code") == "running")

    /** waitBefore(): about as long as the list says, no sooner than we asked for (half a minute at most); null once there have been enough. */
    fun wait(list: List<Double>, tries: Int, random: Double, retryAfter: String?): Double? {
        if (tries < 1 || tries > list.size) return null
        val said = (retryAfter ?: "").trim()
        val asked = if (said.length in 1..4 && said.all { it in '0'..'9' }) minOf(said.toDouble(), 30.0) else 0.0
        return Math.round(maxOf(list[tries - 1], asked) * (0.75 + 0.5 * random) * 1000) / 1000.0
    }

    /** Whether something that was sent may have been done, from what came back each time. */
    fun maybeDone(heard: List<Heard>): Boolean = heard.any { h ->
        h.status != 409 && (text(h.said, "error").isEmpty() || text(h.said, "code") == "unreached" ||
            (((h.said as? JsonObject)?.get("unsure") as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true))
    }

    /** pressSaid(): our own words only when every answer was us saying it hadn't been done; else that we can't say. */
    fun pressSaid(heard: List<Heard>, unsure: String): String =
        if (maybeDone(heard)) unsure else text(heard.lastOrNull()?.said, "error").ifEmpty { unsure }

    /** The device says it never got as far as us (it's offline, or couldn't connect): nothing can have been done. */
    fun neverSent(e: Throwable): Boolean = e is UnknownHostException || e is ConnectException || e is NoRouteToHostException || e is SSLHandshakeException

    /** What anyone can see, by what the API says about keeping it (its Cache-Control): never a member's own. */
    fun anyones(cacheControl: String?): Boolean = cacheControl?.contains("public") == true

    /** oldBy(): how many seconds old an answer is when it's a last good copy (X-Old-Copy, then the edge's Age); 0 for a new one. */
    fun oldBy(oldCopy: String?, age: String?): Long {
        fun seconds(v: String?): Long = (v ?: "").trim().let { s -> if (s.length in 1..9 && s.all { it in '0'..'9' }) s.toLong() else 0 }
        val was = seconds(oldCopy)
        return if (was > 0) was + seconds(age) else 0
    }

    /** fromLine(): "What you can see is from 9:41 pm…", or null while it's new. */
    fun fromLine(at: Long?, now: Long, old: Double, words: String, said: (Long) -> String): String? =
        if (at == null || now - at < old * 60_000) null else words.replace("{time}", said(at))
}

/**
 * What this app remembers while answers don't come: what each press nobody answered was called, and what isn't new on each
 * screen. The iPhone app's Steady.
 */
class Steady(
    val words: SteadyWords,
    internal val clock: () -> Long = System::currentTimeMillis,
    internal val random: () -> Double = Math::random,
    internal val pause: suspend (Double) -> Unit = { delay((it * 1000).toLong()) },
) {
    private val lock = Any()
    private val unheard = HashMap<String, Pair<String, Long>>()
    /** What isn't new on each screen: the address it came from, and when it's from. */
    private val copies = HashMap<String, HashMap<String, Long>>()
    private var screen = ""
    private val from = MutableStateFlow<Long?>(null)
    /** When the oldest thing on the screen is from; null while it's all new. */
    val oldest: StateFlow<Long?> = from.asStateFlow()

    /** What to call this press: the name it had last time when we never heard back about that, else a new one. */
    internal fun name(press: String): String = synchronized(lock) {
        val now = clock()
        unheard.values.removeAll { now - it.second > words.same * 60_000 }
        unheard[press]?.first ?: UUID.randomUUID().toString()
    }

    internal fun unsure(press: String, name: String) = synchronized(lock) { unheard[press] = name to clock() }

    internal fun settled(press: String) { synchronized(lock) { unheard.remove(press) } }

    /** The screen that's showing. */
    internal val showing: String get() = synchronized(lock) { screen }

    /** What this screen has from this address is from then (null: it's new). The screen is the one it was asked for on: they
     *  may have gone on to another since. */
    internal fun given(address: String, at: Long?, on: String) = synchronized(lock) {
        val here = copies.getOrPut(on) { HashMap() }
        if (at != null && clock() - at >= words.old * 60_000) here[address] = at else here.remove(address)
        say()
    }

    /** Another screen's showing: what isn't new on it is its own (what was, when it's one that's been gone back to). */
    fun turned(to: String) = synchronized(lock) {
        screen = to
        if (copies.size > 40) copies.keys.retainAll(setOf(to))
        say()
    }

    private fun say() { from.value = copies[screen]?.values?.minOrNull() }
}

/**
 * The last good copy of what anyone can see (what's for sale, never a member's own), for when there's no new one: a file each in
 * the app's cache folder, which the device clears when it's short of room.
 */
class Copies(private val folder: File, private val most: Long = 60_000_000) {
    class Copy(val body: ByteArray, val at: Long)

    private var puts = 0

    private fun file(address: String): File =
        File(folder, MessageDigest.getInstance("SHA-256").digest(address.toByteArray()).joinToString("") { "%02x".format(it) })

    fun get(address: String): Copy? = try {
        file(address).takeIf { it.isFile }?.let { Copy(it.readBytes(), it.lastModified()) }
    } catch (_: IOException) {
        null
    }

    /** Kept whole or not at all; nothing's lost if it can't be. */
    fun put(address: String, body: ByteArray, at: Long) {
        try {
            folder.mkdirs()
            val part = File.createTempFile("part", null, folder)
            part.writeBytes(body)
            part.setLastModified(at)
            if (!part.renameTo(file(address))) part.delete()
            if (++puts % 50 == 1) makeRoom()
        } catch (_: IOException) {
        }
    }

    /** The oldest go once there's more than there should be. */
    private fun makeRoom() {
        var had = 0L
        folder.listFiles()?.sortedByDescending { it.lastModified() }?.forEach { f ->
            had += f.length()
            if (had > most) f.delete()
        }
    }
}

/** What came back: the body, the status and the headers. */
internal class Answer(val body: ByteArray, val status: Int, val headers: Headers) {
    val text: String get() = body.decodeToString()
}

/** One thing asked of the API. */
internal class Ask(
    val request: Request,
    /** Something pressed, as it was sent, so the same thing pressed again is known for it; null for what isn't one. */
    val press: String? = null,
    /** Asked for, or sent, just the once: it's asked for again in a moment anyway (a live price), or nobody pressed it. */
    val once: Boolean = false,
    /** Beside what's on the screen (the app's settings, the ads), so it says nothing about how old that is. */
    val beside: Boolean = false,
    /** How long there is for all of it, however often it's sent (seconds). */
    val within: Double? = null,
)

/**
 * The network, kept on with: what a screen shows is asked for again before it's given up on, then the last good copy on this
 * device is given (anyone's: what's for sale, never a member's own); and a press is sent again under the same name until we
 * answer, so it's done once however often it's sent. The iPhone app's SteadyTransport.
 */
internal class SteadyCalls(
    client: () -> OkHttpClient,
    private val steady: Steady?,
    private val copies: Copies? = null,
    /** Whether we already know that nothing's answering: a copy's given sooner then. */
    private val away: () -> Boolean = { false },
) {
    private val client: OkHttpClient by lazy(client)
    /** The same, for a press: it's given longer than anything else (a bank's asked, say). */
    private val pressing: OkHttpClient by lazy {
        this.client.newBuilder().callTimeout(0, TimeUnit.SECONDS).readTimeout(40, TimeUnit.SECONDS).writeTimeout(40, TimeUnit.SECONDS).build()
    }

    suspend fun send(ask: Ask): Answer = withContext(Dispatchers.IO) {
        when {
            steady == null || ask.once -> once(client, ask.request, null)
            ask.press != null -> withContext(NonCancellable) { press(steady, ask, ask.press) }
            ask.request.method == "GET" -> read(steady, ask)
            else -> once(client, ask.request, null)
        }
    }

    private fun once(by: OkHttpClient, request: Request, seconds: Double?): Answer {
        val call = by.newCall(request)
        if (seconds != null) call.timeout().timeout((seconds * 1000).toLong(), TimeUnit.MILLISECONDS)
        return call.execute().use { Answer(it.body.bytes(), it.code, it.headers) }
    }

    private fun said(a: Answer): JsonElement? = if (a.status < 400) null else runCatching { TyrebiterApi.json.parseToJsonElement(a.text) }.getOrNull()

    private fun gone(steady: Steady, since: Long): Double = (steady.clock() - since) / 1000.0

    private suspend fun read(steady: Steady, ask: Ask): Answer {
        val words = steady.words
        val address = ask.request.url.toString()
        val began = steady.clock()
        val on = steady.showing
        val open = ask.request.header("Authorization") == null
        val last = if (open) copies?.get(address)?.takeIf { began - it.at <= words.keep * 3_600_000 } else null
        // with a copy to give, a new one gets a few seconds, and hardly any once it's known that nothing's answering
        val known = last != null && away()
        val room = if (last == null) words.enough / 2 else if (known) words.known else words.copy
        var tries = 0
        while (true) {
            var failed: IOException? = null
            val a = try {
                once(client, ask.request, if (last == null) null else maxOf(1.0, room - gone(steady, began)))
            } catch (e: IOException) {
                failed = e
                null
            }
            if (a != null && !SteadyRules.saysNothing(a.status, said(a))) {
                if (a.status in 200..299) {
                    val behind = SteadyRules.oldBy(a.headers["X-Old-Copy"], a.headers["Age"])
                    val now = steady.clock()
                    if (!ask.beside) steady.given(address, if (behind > 0) now - behind * 1000 else null, on)
                    if (open && behind == 0L && SteadyRules.anyones(a.headers["Cache-Control"])) copies?.put(address, a.body, now)
                }
                return a
            }
            tries++
            val wait = if (known) null else SteadyRules.wait(words.reads, tries, steady.random(), a?.headers?.get("Retry-After"))
            if (wait != null && gone(steady, began) + wait < room) {
                steady.pause(wait)
                continue
            }
            if (last != null) {
                if (!ask.beside) steady.given(address, last.at, on)
                return Answer(last.body, 200, Headers.headersOf())
            }
            return a ?: throw failed ?: ApiFailure.offline()
        }
    }

    private suspend fun press(steady: Steady, ask: Ask, what: String): Answer {
        val words = steady.words
        val began = steady.clock()
        val name = steady.name(what)
        val request = ask.request.newBuilder().header(words.header, name).build()
        val within = ask.within ?: Double.MAX_VALUE
        val heard = ArrayList<Heard>()
        while (true) {
            var a: Answer? = null
            val said = try {
                once(pressing, request, minOf(words.press, maxOf(1.0, within - gone(steady, began)))).let { a = it; said(it) }
            } catch (e: IOException) {
                if (SteadyRules.neverSent(e)) buildJsonObject { put("error", ApiFailure.OFFLINE); put("code", "unsent") } else null
            }
            a?.let {
                if (!SteadyRules.pressAgain(it.status, said)) {
                    steady.settled(what)
                    return it
                }
            }
            heard += Heard(a?.status ?: 0, said)
            val gone = gone(steady, began)
            val wait = if (gone < words.enough) SteadyRules.wait(words.presses, heard.size, steady.random(), a?.headers?.get("Retry-After")) else null
            if (wait != null && gone + wait + 3 < within) {
                steady.pause(wait)
                continue
            }
            // enough: it's safe to press again, and called the same if they do
            steady.unsure(what, name)
            val maybe = SteadyRules.maybeDone(heard)
            val body = buildJsonObject {
                put("error", SteadyRules.pressSaid(heard, words.unsure))
                put("code", if (maybe) "unsure" else ((said as? JsonObject)?.get("code") as? JsonPrimitive)?.content ?: "unsure")
                put("unanswered", maybe)
            }
            return Answer(body.toString().toByteArray(), a?.status ?: 0, Headers.headersOf())
        }
    }
}
