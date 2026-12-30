package au.com.tyrebiter.app.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.net.URI
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/** When the app can't reach Tyrebiter (docs/legal-basis.md section 59): the banner's words and the status page's own (shared.json's words.status, from src/lib/appStatus.ts), and how often the app looks. */
@Serializable
data class ReachWords(
    /** Nothing on the status page says what's wrong: "We can't reach Tyrebiter right now". */
    val unreachable: String = "",
    /** "Try again in a few minutes." */
    val tryAgain: String = "",
    /** The link to the status page: "See what's happening ›". */
    val link: String = "",
    /** Nothing can be reached: "You're offline", and that we'll carry on. */
    val offline: String = "",
    val offlineLine: String = "",
    /** What's on the screen isn't new ({time}), and the way to load it again once it can be. */
    val from: String = "",
    val reload: String = "",
    /** The status page once the API has stopped updating it: "Tyrebiter may not be working properly". */
    val staleState: String = "",
    /** How the status page says Tyrebiter's going, by its state (ok, minor, major, maintenance). */
    val pageStates: Map<String, String> = emptyMap(),
    /** Where a post is up to, by its kind (incident, maintenance): its statuses in order, each in members' words. */
    val postStatuses: Map<String, List<Label>> = emptyMap(),
    val times: Times = Times(),
    /** After how many minutes without an update the status page says Tyrebiter may not be working. */
    val staleMinutes: Int = 15,
) {
    @Serializable
    data class Label(val key: String = "", val label: String = "")

    /** In seconds: the fewest between checks while all's well, how long before each look again while Tyrebiter can't be reached
     *  (the last of them over and over), and how long each check waits. */
    @Serializable
    data class Times(val gap: Int = 10, val again: List<Double> = listOf(1.0, 2.0, 4.0, 8.0, 15.0, 30.0), val timeout: Int = 10)
}

/** What the banner says: a title, a line under it (or none), then the link to the status page. */
data class ReachBanner(val title: String, val line: String?)

/**
 * Across the top of every screen (appTop() in src/lib/appStatus.ts): what's wrong, how old what's on the screen is when it
 * isn't new, and what can be pressed.
 */
data class ReachTop(val title: String? = null, val line: String? = null, val old: String? = null, val press: Press? = null) {
    enum class Press(val key: String) { Status("status"), Reload("reload") }
}

/** /api/health's answer as the outside watcher reads it (readHealth() in src/lib/watchWords.ts). */
enum class ApiSaw(val key: String) { Ok("ok"), Check("check"), Clock("clock"), Database("database"), Unreachable("unreachable") }

/** The website's rules for the banner (src/lib/appStatus.ts), held to its answers by app.json. */
object ReachLines {
    /** troubled(): a call that couldn't connect (0), or an answer of 500 or more, starts a check. */
    fun troubled(status: Int): Boolean = status == 0 || status >= 500

    /** readHealth(): 200 {"ok":true}, or 503 {"ok":false,"reason":…}; anything else means the API can't be reached. */
    fun health(status: Int, body: String): ApiSaw {
        val j = try {
            TyrebiterApi.json.parseToJsonElement(body)
        } catch (_: Exception) {
            return ApiSaw.Unreachable
        }
        val o = j as? JsonObject ?: JsonObject(emptyMap())
        val ok = (o["ok"] as? JsonPrimitive)?.takeIf { !it.isString }?.content
        if (status == 200 && ok == "true") return ApiSaw.Ok
        val reason = (o["reason"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (status == 503 && ok == "false") ApiSaw.entries.firstOrNull { it.key == reason && it != ApiSaw.Ok && it != ApiSaw.Unreachable }?.let { return it }
        return ApiSaw.Unreachable
    }

    /** appReach(): fine while the API answers (all's well, a check failing or its clock stopped: the app still works), down when it doesn't but the status page does, else offline. */
    fun reach(health: ApiSaw, pageAnswered: Boolean): Reach.Found = when (health) {
        ApiSaw.Ok, ApiSaw.Check, ApiSaw.Clock -> Reach.Found.Fine
        ApiSaw.Database, ApiSaw.Unreachable -> if (pageAnswered) Reach.Found.Down else Reach.Found.Offline
    }

    /** statusPageFor(): status.<the site's domain> (the www. left off), for a site on a domain; else none. */
    fun statusPage(site: String): String? {
        var host = try {
            URI(site).takeIf { it.scheme != null }?.host?.lowercase()
        } catch (_: Exception) {
            null
        } ?: return null
        if (host.startsWith("www.")) host = host.removePrefix("www.")
        if (host.isEmpty() || !host.contains('.') || host.startsWith("[") || host.contains(':') || host.all { it in '0'..'9' || it == '.' }) return null
        return "https://status.$host"
    }

    /** serverNow() in src/lib/statusSite.ts: the time by the server that answered (its Date, plus the Age of a copy the CDN kept), so a phone's clock being out never makes the banner say Tyrebiter may not be working; else the phone's (ms). */
    fun serverNow(date: String?, age: String?, fallback: Long): Long {
        val at = try {
            ZonedDateTime.parse(date ?: return fallback, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli()
        } catch (_: Exception) {
            return fallback
        }
        val seconds = (age ?: "0").trim().toDoubleOrNull() ?: Double.NaN
        return if (seconds.isFinite() && seconds > 0) at + (seconds * 1000).toLong() else at
    }

    private fun text(v: JsonElement?): String = (v as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim() ?: ""

    /**
     * appBanner(): staff's notice first (its title: the page has the rest); else the problem posted (or maintenance under
     * way) and where it's up to; else, once the API has stopped updating the page, that Tyrebiter may not be working;
     * else how the page says Tyrebiter's going when it isn't all working; else that we can't reach it.
     */
    fun banner(status: JsonElement?, notice: JsonElement?, now: Instant, words: ReachWords): ReachBanner {
        val tryAgain = words.tryAgain
        if (notice is JsonObject && text(notice["title"]).isNotEmpty() && text(notice["body"]).isNotEmpty()) return ReachBanner(text(notice["title"]), null)
        val page = status as? JsonObject
        val at = Words.instant((page?.get("at") as? JsonPrimitive)?.takeIf { it.isString }?.content)
        if (page == null || at == null) return ReachBanner(words.unreachable, tryAgain)
        val current = ((page["current"] as? JsonArray) ?: JsonArray(emptyList())).mapNotNull { p ->
            val o = p as? JsonObject ?: return@mapNotNull null
            val kind = (o["kind"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it == "incident" || it == "maintenance" } ?: return@mapNotNull null
            Triple(kind, text(o["title"]).takeIf { it.isNotEmpty() } ?: return@mapNotNull null, text(o["status"]))
        }
        val post = current.firstOrNull { it.first == "incident" } ?: current.firstOrNull { it.first == "maintenance" && it.third == "in_progress" }
        if (post != null) {
            val said = words.postStatuses[post.first]?.firstOrNull { it.key == post.third }?.label ?: post.third
            return ReachBanner(post.second, if (said.isEmpty()) tryAgain else "$said.")
        }
        // stale once more than staleMinutes old, in whole milliseconds as the website counts them
        if (!(now.toEpochMilli() - at.toEpochMilli() <= words.staleMinutes * 60_000L)) return ReachBanner(words.staleState, tryAgain)
        val state = (page["state"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: "ok"
        if (state != "ok") words.pageStates[state]?.let { return ReachBanner(it, tryAgain) }
        return ReachBanner(words.unreachable, tryAgain)
    }

    /**
     * appTop(): the banner while Tyrebiter can't be reached, that they're offline when nothing can, and with either, or on its
     * own, when what's on the screen is from (null while it's all new), once that's [minutes] ago. Null: nothing to say.
     */
    fun top(state: Reach.State, from: Long?, now: Long, minutes: Double, words: ReachWords, said: (Long) -> String): ReachTop? {
        val old = SteadyRules.fromLine(from, now, minutes, words.from, said)
        return when (state) {
            is Reach.State.Down -> ReachTop(state.banner.title, state.banner.line, old, ReachTop.Press.Status)
            Reach.State.Offline -> ReachTop(words.offline, words.offlineLine, old)
            Reach.State.Fine -> old?.let { ReachTop(old = it, press = ReachTop.Press.Reload) }
        }
    }
}

/**
 * Whether Tyrebiter can be reached, as the app finds out. Each call to the API tells it how it went ([interceptor], on the
 * app's own HTTP client): one that couldn't connect, or got an answer of 500 or more, starts a check (no more than one
 * every `gap` seconds): /api/health (never kept at the edge) and the status page kept apart from the site, side by side.
 * The API answering (even with a check failing) is all's well; not answering while the status page does is the banner,
 * with what the status page says; neither answering, the device is offline, and the banner says that. Either way it's
 * looked at again, a little later each time, until it's back, and any new answer from the API means it is (but while its own
 * database is away, what it has by heart still comes: then it's asked first). Nothing about the member goes to the status page.
 */
class Reach(
    private val siteUrl: String,
    statusPage: String?,
    private val words: ReachWords,
    /** The client the checks use: never the app's own (it would tell this about its own checks). */
    private val probe: OkHttpClient = OkHttpClient.Builder().callTimeout(words.times.timeout.toLong(), TimeUnit.SECONDS).build(),
    private val clock: () -> Long = System::currentTimeMillis,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    /** Looks again while it can't be reached (off in the tests, which look when they choose). */
    private val lookAgain: Boolean = true,
    private val random: () -> Double = Math::random,
) {
    enum class Found { Fine, Down, Offline }

    sealed interface State {
        data object Fine : State
        data class Down(val banner: ReachBanner) : State
        data object Offline : State
    }

    private val now = MutableStateFlow<State>(State.Fine)
    /** How it is now: the banner while it's [State.Down]. */
    val state: StateFlow<State> = now.asStateFlow()

    /** Where the status page is: what the API last said (/api/app/config's status), else status.<the site's domain>. */
    @Volatile var statusPage: String? = statusPage

    private val lock = Any()
    private var checking = false
    private var lastCheck: Long? = null
    /** Answers from the API so far: one during a check means it's back, whatever the check found. */
    private var answers = 0L
    private var again: Job? = null
    /** The API said its own database is away. */
    private var apart = false
    /** When the API last gave something new. */
    @Volatile var heardAt: Long? = null
        private set

    /** OkHttp's, on the app's client: tells this how each call to the API went. A call the app cancelled tells it nothing; one
     *  that ran out of time does (OkHttp cancels that one itself). */
    val interceptor = Interceptor { chain ->
        // (one that's kept waiting on purpose says nothing when it doesn't come: LivePrices)
        if (chain.request().tag(HeldAsk::class.java) != null) return@Interceptor chain.proceed(chain.request())
        val began = System.nanoTime()
        val response = try {
            chain.proceed(chain.request())
        } catch (e: IOException) {
            val limit = chain.call().timeout().timeoutNanos()
            if (!chain.call().isCanceled() || (limit > 0 && System.nanoTime() - began >= limit * 0.95)) saw(0)
            throw e
        }
        saw(response.code, old = SteadyRules.oldBy(response.header("X-Old-Copy"), null) > 0)
        response
    }

    /** How a call to the API went: its status, or 0 when it couldn't connect; and whether it was only a last good copy
     *  (X-Old-Copy), which says nothing's new. */
    fun saw(status: Int, old: Boolean = false) {
        if (!ReachLines.troubled(status) && !old) {
            heardAt = clock()
            val sure = synchronized(lock) {
                if (apart) false else { answers++; true }
            }
            if (sure) set(State.Fine) else look()
            return
        }
        val start = synchronized(lock) {
            when {
                now.value != State.Fine || checking -> false
                lastCheck?.let { clock() - it < words.times.gap * 1000L } == true -> false
                else -> {
                    checking = true
                    true
                }
            }
        }
        if (start) scope.launch { check() }
    }

    /** The device says its network has come back, or gone: it's looked at straight away when that matters. */
    fun network(there: Boolean) {
        if (there == (now.value != State.Fine)) look()
    }

    private fun look() {
        val start = synchronized(lock) { if (checking) false else { checking = true; true } }
        if (start) scope.launch { check() }
    }

    /** Looks now: /api/health and the status page side by side, then the banner, or none. */
    suspend fun check() {
        val before = synchronized(lock) {
            checking = true
            lastCheck = clock()
            answers
        }
        val page = statusPage?.trimEnd('/')
        val (saw, status, notice) = coroutineScope {
            val api = async { health() }
            val s = async { file(page?.let { "$it/status.json" }) }
            val n = async { file(page?.let { "$it/notice.json" }) }
            Triple(api.await(), s.await(), n.await())
        }
        val found = ReachLines.reach(saw, status != null)
        // an answer from the API while it looked: it's back
        val back = synchronized(lock) {
            checking = false
            apart = saw == ApiSaw.Database
            answers != before
        }
        if (back && found != Found.Fine) return
        when (found) {
            Found.Fine -> set(State.Fine)
            Found.Offline -> set(State.Offline)
            Found.Down -> {
                val at = ReachLines.serverNow(status?.headers?.get("date"), status?.headers?.get("age"), clock())
                set(State.Down(ReachLines.banner(status?.json, notice?.json, Instant.ofEpochMilli(at), words)))
            }
        }
    }

    /** /api/health, read as the outside watcher reads it. */
    private suspend fun health(): ApiSaw = withContext(Dispatchers.IO) {
        try {
            val request = Request.Builder().url(siteUrl.trimEnd('/') + "/api/health").header("Accept", "application/json").build()
            probe.newCall(request).execute().use { res -> ReachLines.health(res.code, res.body.string()) }
        } catch (_: IOException) {
            ApiSaw.Unreachable
        } catch (_: IllegalArgumentException) {
            ApiSaw.Unreachable
        }
    }

    private class File(val json: JsonElement?, val headers: Map<String, String>)

    /** One of the status page's files, when it answered 200: as JSON (null when it isn't), with its Date and Age. */
    private suspend fun file(url: String?): File? = if (url == null) null else withContext(Dispatchers.IO) {
        try {
            val request = Request.Builder().url(url).header("Accept", "application/json").build()
            probe.newCall(request).execute().use { res ->
                if (res.code != 200) {
                    null
                } else {
                    val headers = listOfNotNull(res.header("Date")?.let { "date" to it }, res.header("Age")?.let { "age" to it }).toMap()
                    File(runCatching { TyrebiterApi.json.parseToJsonElement(res.body.string()) }.getOrNull(), headers)
                }
            }
        } catch (_: IOException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun set(next: State) {
        synchronized(lock) {
            now.value = next
            if (next == State.Fine) {
                again?.cancel()
                again = null
            } else if (again == null && lookAgain) {
                val waits = words.times.again.ifEmpty { listOf(30.0) }
                again = scope.launch {
                    var tries = 0
                    while (isActive) {
                        // (never everyone's app at the same moment)
                        delay((waits[minOf(tries, waits.size - 1)] * (0.75 + 0.5 * random()) * 1000).toLong())
                        tries++
                        check()
                    }
                }
            }
        }
    }
}
