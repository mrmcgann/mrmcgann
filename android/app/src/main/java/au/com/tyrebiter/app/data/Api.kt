package au.com.tyrebiter.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException

/**
 * The Tyrebiter API: one contract for the website, this app and the iPhone app. Public reads are cached at the edge
 * (Fastly) for a few seconds and go without a token; a member's own calls send theirs, refreshed once when it's run out.
 */
class TyrebiterApi(
    private val siteUrl: String,
    /** The HTTP client (a fake in the tests); made on the first call, so drawing a screen never needs one. */
    http: OkHttpClient? = null,
    val auth: Auth = Auth(MemoryTokenStore()),
    /** This phone's key for our own sign-in (KeystoreTokenStore.deviceKey()), sent as X-Device on /api/auth calls, so a
     *  phone the member has logged in on before isn't asked for an emailed code. Null: none sent. */
    private val device: String? = null,
    /** Keeping on when an answer doesn't come (src/lib/steady.ts), with the last good copies kept on this device and whether we
     *  already know that nothing's answering; null: each call's made once. */
    steady: Steady? = null,
    copies: Copies? = null,
    away: () -> Boolean = { false },
    /** What time it is by the API's clock, as its answers say (told by its interceptor on [http]). */
    val clock: ServerClock = ServerClock(),
    /** This device's own key, which a session that began here can't be carried on without. Null: none (the tests, the screenshots). */
    private val signer: DeviceSigner? = null,
    /** Asks the member to show it's them again, before something that matters ("fresh"), and says whether they did: then the same call's
     *  made again by itself. Null: nobody to ask, so the refusal's all there is. */
    private val fresh: (suspend () -> Boolean)? = null,
) {
    private val client: OkHttpClient by lazy { http ?: OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build() }
    private val calls = SteadyCalls({ client }, steady, copies, away)
    /** The same, for what takes longer than an answer does: a spin's pictures sent (several megabytes), its background blurred. */
    private val patient: OkHttpClient by lazy { client.newBuilder().callTimeout(6, TimeUnit.MINUTES).writeTimeout(60, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build() }

    /** And for what's kept waiting on purpose, until there's something to say (LivePrices). */
    private val waiting: OkHttpClient by lazy { client.newBuilder().callTimeout(0, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build() }

    /** An address on the website for a path the API gave ("/lot-photos/…"), or the address as it is. */
    fun address(path: String): String = if (path.startsWith("/") && !path.startsWith("//")) siteUrl.trimEnd('/') + path else path

    /** A public read: no token, so the edge can keep it. [once]: it's asked for again in a moment anyway (a live price).
     *  [beside]: it isn't what's on the screen (the app's settings, the ads). */
    private suspend fun get(path: String, once: Boolean = false, beside: Boolean = false): String {
        val a = calls.send(Ask(Request.Builder().url(siteUrl.trimEnd('/') + path).header("Accept", "application/json").build(), once = once, beside = beside))
        if (a.status == 404) throw NotFound()
        if (a.status !in 200..299) throw IOException("HTTP ${a.status}")
        return a.text
    }

    /** What's sent, as it's written; nothing with a GET. */
    private fun written(method: String, body: JsonElement?): String? =
        (body ?: if (method == "GET") null else JsonObject(emptyMap()))?.let { json.encodeToString(JsonElement.serializer(), it) }

    /** One request as it is (no Origin header, so the API treats it as an app): what came back, or offline. [once]: nobody
     *  pressed it, or it's sent again in a moment anyway. */
    private suspend fun raw(method: String, path: String, body: JsonElement?, token: String?, once: Boolean = false): Pair<String, Int> {
        val text = written(method, body)
        return rawBody(method, path, text?.toRequestBody(JSON_TYPE), text, token, once = once)
    }

    /** [text]: the body, when it's JSON: something pressed, then, unless it's [once] or carries a password. [within]: all the seconds there are for it. */
    private suspend fun rawBody(
        method: String, path: String, body: RequestBody?, text: String?, token: String?, long: Boolean = false, once: Boolean = false, within: Double? = null,
        proof: String? = null,
    ): Pair<String, Int> {
        val ours = path.startsWith("/api/auth/")
        val key = if (ours && signer != null) withContext(Dispatchers.IO) { signer.publicKey } else null
        val request = Request.Builder().url(siteUrl.trimEnd('/') + path).header("Accept", "application/json")
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .apply { if (device != null && ours) header("X-Device", device) }
            .apply { if (key != null) header("X-Device-Key", key) }
            .apply { if (proof != null) header("X-Device-Proof", proof) }
            .method(method, body)
            .build()
        val press = if (method == "GET" || text == null || ours) null else "$method $path $text"
        return try {
            if (long) withContext(Dispatchers.IO) { patient.newCall(request).answer { it.body.string() to it.code } }
            else calls.send(Ask(request, press, once, within = within)).let { it.text to it.status }
        } catch (_: IOException) {
            throw ApiFailure.offline()
        }
    }

    /**
     * A call as the member signed in (or as nobody when no one is): the answer, or the API's refusal in its words. A
     * token that's run out is refreshed once and the call made again; a session that's over signs the member out.
     */
    suspend fun call(method: String, path: String, body: JsonElement? = null, once: Boolean = false, within: Double? = null): String {
        val text = written(method, body)
        return callBody(method, path, text?.toRequestBody(JSON_TYPE), json = text, once = once, within = within)
    }

    /** A call with a body of its own kind (a photo, as multipart form data), refreshed the same way. [long]: one that may take
     *  minutes, not seconds. [json]: the body, when that's what it is. When the API wants something first (a small sum from a device it
     *  doesn't know, or the member to show it's them again), that's seen to and the same call made once more. */
    suspend fun callBody(
        method: String, path: String, body: RequestBody?, long: Boolean = false, json: String? = null, once: Boolean = false, within: Double? = null,
    ): String = try {
        called(method, path, body, long, json, once, within)
    } catch (f: ApiFailure) {
        val asked = f.puzzle?.let { json }?.let { runCatching { Companion.json.parseToJsonElement(it).jsonObject }.getOrNull() }
        when {
            f.status == 403 && f.code == "puzzle" && f.puzzle != null && asked != null -> {
                val text = Companion.json.encodeToString(JsonElement.serializer(), JsonObject(asked + ("puzzle" to f.puzzle.solved())))
                called(method, path, text.toRequestBody(JSON_TYPE), long, text, once, within)
            }
            f.status == 403 && f.code == "fresh" && fresh != null && fresh() -> called(method, path, body, long, json, once, within)
            else -> throw f
        }
    }

    private suspend fun called(method: String, path: String, body: RequestBody?, long: Boolean, json: String?, once: Boolean, within: Double?): String {
        val token = auth.tokens?.access
        var (text, status) = rawBody(method, path, body, json, token, long, once, within)
        if (status == 401 && token != null) {
            when (val answer = auth.refresh(token) { refreshed(it) }) {
                is RefreshAnswer.Fresh -> rawBody(method, path, body, json, answer.tokens.access, long, once, within).let { text = it.first; status = it.second }
                RefreshAnswer.SignedOut -> throw ApiFailure.signedOut()
                RefreshAnswer.Offline -> throw ApiFailure.offline()
            }
        }
        if (status !in 200..299) throw ApiFailure.from(text, status)
        return text
    }

    /** A file the member may have (a tax invoice's PDF), refreshed the same way: its bytes as they came. */
    suspend fun callBytes(path: String): ByteArray {
        val token = auth.tokens?.access
        var (bytes, status) = rawBytes(path, token)
        if (status == 401 && token != null) {
            when (val answer = auth.refresh(token) { refreshed(it) }) {
                is RefreshAnswer.Fresh -> rawBytes(path, answer.tokens.access).let { bytes = it.first; status = it.second }
                RefreshAnswer.SignedOut -> throw ApiFailure.signedOut()
                RefreshAnswer.Offline -> throw ApiFailure.offline()
            }
        }
        if (status !in 200..299) throw ApiFailure.from(bytes.decodeToString(), status)
        return bytes
    }

    private suspend fun rawBytes(path: String, token: String?): Pair<ByteArray, Int> {
        val request = Request.Builder().url(siteUrl.trimEnd('/') + path)
            .apply { if (token != null) header("Authorization", "Bearer $token") }.build()
        return try {
            calls.send(Ask(request)).let { it.body to it.status }
        } catch (_: IOException) {
            throw ApiFailure.offline()
        }
    }

    /** POST /api/auth/refresh with the refresh token: a new session, signed out, or not now. */
    private suspend fun refreshed(refresh: String): RefreshAnswer {
        // one that's tied to this device is never carried on without its proof (the API would end it), so when it can't sign just now it waits
        val proof = signer?.let { withContext(Dispatchers.IO) { it.proof(refresh) } }
        if (proof == null && auth.tokens?.tied == true) return RefreshAnswer.Offline
        val body = written("POST", buildJsonObject { put("refresh_token", refresh) })
        val (text, status) = try {
            rawBody("POST", "/api/auth/refresh", body?.toRequestBody(JSON_TYPE), body, null, proof = proof)
        } catch (_: ApiFailure) {
            return RefreshAnswer.Offline
        }
        if (status == 401) return RefreshAnswer.SignedOut
        if (status !in 200..299) return RefreshAnswer.Offline
        return runCatching { json.decodeFromString(SessionAnswer.serializer(), text).session }.getOrNull()?.let { RefreshAnswer.Fresh(it) } ?: RefreshAnswer.Offline
    }

    internal fun <T> decode(serializer: KSerializer<T>, text: String): T = try {
        json.decodeFromString(serializer, text)
    } catch (e: Exception) {
        throw ApiFailure(200, ApiFailure.FALLBACK)
    }

    /** A public read (no token, so the edge can keep it). */
    internal suspend fun publicGet(path: String, once: Boolean = false, beside: Boolean = false): String = get(path, once, beside)

    /** A public POST as it is, just the once and with no token (an ad's view or tap counted, migration 121): what came back, or offline. */
    internal suspend fun publicPost(path: String, body: JsonElement): Pair<String, Int> = raw("POST", path, body, null, once = true)

    suspend fun home(): Home = parseHome(get("/api/home"))

    /** One page of results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending"). */
    suspend fun search(query: String, page: Int = 1): SearchPage =
        json.decodeFromString(SearchPage.serializer(), get("/api/lots/search?${query.trim('&', '?')}${if (query.isBlank()) "" else "&"}page=$page"))

    suspend fun lot(id: Long): Listing = parseListing(get("/api/lots/$id"))

    /**
     * A look at a listing counted (POST /api/lots/{id}/view, as the website counts one, for its "40 views"), as the member
     * when one's logged in, so it's kept in their Recently viewed (migration 122). The count answers the same either way,
     * so a pass that's run out (by when the API said it would, with half a minute to spare) is refreshed first. Nothing
     * comes back, and a failure is let go.
     */
    suspend fun countView(id: Long, now: Long = System.currentTimeMillis() / 1000) {
        runCatching {
            val t = auth.tokens
            val ends = t?.expiresAt
            if (t != null && ends != null && ends - 30 <= now) auth.refresh(t.access) { refreshed(it) }
            raw("POST", "/api/lots/$id/view", null, auth.tokens?.access, once = true)
        }
    }

    // ---- signing in and joining

    internal suspend fun session(text: String): SessionAnswer {
        val a = decode(SessionAnswer.serializer(), text)
        a.session?.let { auth.set(it) }
        return a
    }

    internal fun said(text: String): String = runCatching { json.parseToJsonElement(text).jsonObject["message"]?.jsonPrimitive?.contentOrNull }.getOrNull() ?: ""

    suspend fun signIn(email: String, password: String): SessionAnswer =
        session(call("POST", "/api/auth/signin", buildJsonObject { put("email", email); put("password", password) }))

    /** Joining: `confirm` when we've emailed a code (the usual), or signed in straight away; each field's problem otherwise. */
    suspend fun join(email: String, password: String, creator: String, terms: Boolean): SessionAnswer =
        session(call("POST", "/api/auth/join", buildJsonObject { put("email", email); put("password", password); put("creator", creator); put("terms", terms) }))

    suspend fun joinCode(email: String, code: String): SessionAnswer =
        session(call("POST", "/api/auth/join/verify", buildJsonObject { put("email", email); put("code", code) }))

    suspend fun joinResend(email: String): String = said(call("POST", "/api/auth/join/resend", buildJsonObject { put("email", email) }))

    suspend fun forgot(email: String): ResetSent = decode(ResetSent.serializer(), call("POST", "/api/auth/forgot", buildJsonObject { put("email", email) }))

    /** The reset code: signed in, to choose a new password. */
    suspend fun forgotCode(email: String, code: String): SessionAnswer =
        session(call("POST", "/api/auth/forgot/verify", buildJsonObject { put("email", email); put("code", code) }))

    suspend fun setPassword(password: String): String = said(call("POST", "/api/auth/password", buildJsonObject { put("password", password) }))

    /** A new email: what the API said, and whether a code went to the new address (our own sign-in) to enter next. */
    suspend fun changeEmail(email: String): EmailChange = decode(EmailChange.serializer(), call("POST", "/api/auth/email", buildJsonObject { put("email", email) }))

    /** Signed out here and at the sign-in service (this session's refresh token stops working), whatever happens. */
    suspend fun signOut() {
        val t = auth.tokens
        runCatching { raw("POST", "/api/auth/signout", t?.let { buildJsonObject { put("refresh_token", it.refresh) } }, t?.access) }
        auth.set(null)
    }

    // ---- the account

    suspend fun me(): Me = decode(Me.serializer(), call("GET", "/api/me?watched=1"))

    /** The details form: each field's problem comes back in `fields`. */
    suspend fun saveDetails(d: Details) { call("POST", "/api/profile", d.json()) }

    suspend fun sendMobileCode() { call("POST", "/api/verify/send", JsonObject(emptyMap())) }

    suspend fun checkMobileCode(code: String) { call("POST", "/api/verify/check", buildJsonObject { put("code", code) }) }

    suspend fun setMemberName(name: String) { call("POST", "/api/member-name", buildJsonObject { put("name", name) }) }

    /** A business membership's details, or a personal member switching to one, for good ([switching]: their word; migration 87). */
    suspend fun saveBusiness(company: String, abn: String, gst: Boolean, switching: Boolean) {
        call("POST", "/api/account/business", buildJsonObject { put("company", company); put("abn", abn); put("gst", gst); put("switch", switching) })
    }

    /** What would stop the account being deleted right now. */
    suspend fun deletionBlockers(): List<String> =
        json.parseToJsonElement(call("GET", "/api/account/delete")).jsonObject["blockers"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull } ?: emptyList()

    /** Deletes the account (the API refuses with `blockers` while something's in progress), then signs out here. */
    suspend fun deleteAccount() {
        call("POST", "/api/account/delete", buildJsonObject { put("confirm", "DELETE") })
        auth.set(null)
    }

    // ---- notifications and alerts

    suspend fun notifications(): List<Notice> = decode(ListSerializer(Notice.serializer()), call("GET", "/api/notifications"))

    suspend fun markNotificationsRead() { call("POST", "/api/notifications/read", JsonObject(emptyMap()), once = true) }

    suspend fun notifySettings(): NotifySettings = decode(NotifySettings.serializer(), call("GET", "/api/notify-settings"))

    /** Each kind's push and email (the marketplace never texts), and the reminder a new watch takes. */
    suspend fun saveNotifySettings(notify: Map<String, Map<String, Boolean>>, remindDefault: Int?) {
        call("POST", "/api/notify-settings", buildJsonObject {
            put("notify", JsonObject(notify.mapValues { (_, ch) -> JsonObject(ch.mapValues { JsonPrimitive(it.value) }) }))
            put("remindDefault", remindDefault?.let { JsonPrimitive(it) } ?: JsonNull)
        })
    }

    /** This phone gets alerts: its token for Google's push service (Firebase Cloud Messaging). */
    suspend fun registerPush(token: String, version: String) {
        call("POST", "/api/push", buildJsonObject { put("token", token); put("platform", "android"); put("service", "fcm"); put("version", version) })
    }

    suspend fun removePush(token: String) { runCatching { call("DELETE", "/api/push", buildJsonObject { put("token", token) }) } }

    // ---- the watchlist

    suspend fun watchlist(): Watchlist = parseWatchlist(call("GET", "/api/watchlist"))

    suspend fun watch(lotId: Long, on: Boolean) { call("POST", "/api/watch", buildJsonObject { put("lotId", lotId); put("on", on) }) }

    /** The reminder before it closes (1, 12 or 24 hours, or none: null), and whether it's the choice for every new watch too. */
    suspend fun remind(lotId: Long, hours: Int?, always: Boolean = false) {
        call("POST", "/api/watch", buildJsonObject {
            put("lotId", lotId)
            put("remindHours", hours?.let { JsonPrimitive(it) } ?: JsonNull)
            if (always) put("always", true)
        })
    }

    /** A private note on a watched listing (nothing at all clears it). */
    suspend fun note(lotId: Long, text: String) { call("POST", "/api/watch", buildJsonObject { put("lotId", lotId); put("note", text) }) }

    suspend fun deleteSearch(id: String) { call("DELETE", "/api/saved-searches", buildJsonObject { put("id", id) }) }

    suspend fun favourite(name: String, on: Boolean) { call("POST", "/api/favourites", buildJsonObject { put("name", name); put("on", on) }) }

    // ---- the balance

    suspend fun balance(): Balance = decode(Balance.serializer(), call("GET", "/api/balance"))

    /** A top-up: by PayID or bank transfer it waits for the money (our details and its reference); by card in test mode it's paid at once. */
    suspend fun topUp(amount: Double, method: String): TopupStarted =
        decode(TopupStarted.serializer(), call("POST", "/api/balance", buildJsonObject { put("op", "topup"); put("amount", amount); put("method", method) }))

    suspend fun cancelTopUp(id: Long) { call("POST", "/api/balance", buildJsonObject { put("op", "cancel-topup"); put("id", id) }) }

    suspend fun withdraw(amount: Double, name: String, bsb: String, account: String) {
        call("POST", "/api/balance", buildJsonObject { put("op", "withdraw"); put("amount", amount); put("name", name); put("bsb", bsb); put("account", account) })
    }

    suspend fun cancelWithdrawal(id: Long) { call("POST", "/api/balance", buildJsonObject { put("op", "cancel-withdrawal"); put("id", id) }) }

    // ---- a listing's bidding

    /** The listing's changing parts, from the edge (no token, so it's shared). */
    suspend fun live(lotId: Long): LiveState = decode(LiveState.serializer(), get("/api/lots/$lotId/live", once = true))

    /** Asked, and kept waiting until something's changed (GET /api/live): none when nothing has for twenty seconds. */
    internal suspend fun hear(path: String, within: Double): List<LiveState> {
        val request = Request.Builder().url(siteUrl.trimEnd('/') + path).header("Accept", "application/json").tag(HeldAsk::class.java, HeldAsk).build()
        return withTimeoutOrNull((within * 1_000).toLong()) { waiting.newCall(request).news() } ?: throw IOException("nothing came")
    }

    /** The same question, answered at once (GET /api/lots/live); let go of as soon as nobody's waiting for it. */
    internal suspend fun look(path: String): List<LiveState> =
        client.newCall(Request.Builder().url(siteUrl.trimEnd('/') + path).header("Accept", "application/json").build()).news()

    private suspend fun Call.news(): List<LiveState> = answer {
        if (it.code != 200) throw IOException("HTTP ${it.code}")
        json.decodeFromString(LiveNews.serializer(), it.body.string()).lots
    }

    /** The latest bids, made-up names only. */
    suspend fun history(lotId: Long): List<BidRow> = decode(ListSerializer(BidRow.serializer()), get("/api/lots/$lotId/history", once = true))

    /** Their side of a listing, asked for until it comes: a bid on it was never answered, and it says whether it's in. Null once it's been long enough. */
    suspend fun sideWhenItComes(lotId: Long, waits: List<Double> = listOf(1.0, 2.0, 4.0, 8.0, 15.0, 30.0), times: Int = 30): LotMe? {
        repeat(times) { i ->
            try {
                lotState(lotId)?.let { return it }
            } catch (_: IOException) {
            }
            delay((waits[minOf(i, waits.size - 1)] * 1000).toLong())
        }
        return null
    }

    /** The member's own side of a listing (nothing when signed out). */
    suspend fun lotState(lotId: Long): LotMe? = decode(LotMeAnswer.serializer(), call("GET", "/api/lots/$lotId/me")).state

    /** A bid in whole dollars, all of which goes in, or an auto-bid: the most they'd pay (migration 154). A 409 means the
     *  Terms have changed since the member accepted them. */
    suspend fun bid(lotId: Long, max: Double, auto: Boolean): BidAnswer =
        decode(BidAnswer.serializer(), call("POST", "/api/bid", buildJsonObject { put("lotId", lotId); put("max", max); put("auto", auto) }))

    /** Takes the member's bid off: the listing as that leaves it (the price is worked out as if they'd never bid). */
    suspend fun withdrawBid(lotId: Long): LiveState? = decode(BidWithdrawn.serializer(), call("DELETE", "/api/bid", buildJsonObject { put("lotId", lotId) })).live

    /** Buy Now: the auction ends and it's theirs, sent how they chose (migration 90: `delivery` and `shipTo`). The purchase's id. */
    suspend fun buyNow(lotId: Long, quantity: Int = 1, delivery: Map<String, JsonElement> = emptyMap()): String =
        json.parseToJsonElement(call("POST", "/api/buy-now", JsonObject(mapOf("lotId" to JsonPrimitive(lotId), "quantity" to JsonPrimitive(quantity)) + delivery)))
            .jsonObject["invoiceId"]?.jsonPrimitive?.contentOrNull ?: throw ApiFailure(200, ApiFailure.FALLBACK)

    /** An offer, once a listing closes below its reserve and the seller declines the highest bid. */
    suspend fun offer(lotId: Long, amount: Double) { call("POST", "/api/offer", buildJsonObject { put("lotId", lotId); put("amount", amount) }) }

    /** The member accepts the current Terms (they've changed since they last did). */
    suspend fun acceptTerms() { call("POST", "/api/terms/accept", JsonObject(emptyMap())) }

    /** A question for the seller: the answer shows on the listing for everyone. */
    suspend fun ask(lotId: Long, question: String) { call("POST", "/api/questions", buildJsonObject { put("lotId", lotId); put("question", question) }) }

    /** An asking-price listing's seller's number (migration 64), to a signed-in member: "0477 000 013" and the number to ring. */
    suspend fun sellerPhone(lotId: Long): Pair<String, String> {
        val a = decode(PhoneAnswer.serializer(), call("GET", "/api/lots/$lotId/phone"))
        if (a.phone.isNullOrEmpty()) throw ApiFailure(200, ApiFailure.FALLBACK)
        return a.phone to (a.tel ?: "")
    }

    /** "Email the seller" (migration 64): the message, the member's name and email go to the seller, who replies direct.
     *  Since migration 79 it can ask a business for a viewing at a day and time it offers (day, time), or offer a trade-in,
     *  with the member's checked mobile and a copy to them if they choose; whether it went on their watchlist comes back. */
    suspend fun emailSeller(
        lotId: Long, message: String, kind: String = "general", viewing: Pair<String, String>? = null, trade: TradeIn? = null,
        phone: Boolean = false, copy: Boolean = false,
    ): EnquirySent = decode(EnquirySent.serializer(), call("POST", "/api/lots/$lotId/enquiry", buildJsonObject {
        put("message", message); put("kind", kind); put("phone", phone); put("copy", copy)
        viewing?.let { (day, time) -> put("viewing", buildJsonObject { put("day", day); put("time", time) }) }
        trade?.let { t -> put("trade", buildJsonObject { put("year", t.year); put("make", t.make); put("model", t.model); put("km", t.km); put("rego", t.rego) }) }
    }))

    /** A concern about a listing, for our team. */
    suspend fun report(lotId: Long, kind: String, details: String) {
        call("POST", "/api/reports", buildJsonObject { put("lotId", lotId); put("type", kind); put("details", details) })
    }

    /** Whether a seller is one of the member's favourites (nothing when the API doesn't know them). */
    suspend fun favouriteState(name: String): FavouriteState? = decode(FavouriteAnswer.serializer(), call("GET", "/api/favourites?name=${enc(name)}")).state

    // ---- purchases and feedback

    suspend fun purchases(): List<PurchaseItem> = decode(ListSerializer(PurchaseItem.serializer()), call("GET", "/api/purchases"))

    suspend fun purchase(id: String): PurchaseDetail = decode(PurchaseDetail.serializer(), call("GET", "/api/purchases/${enc(id)}"))

    /** The buyer has paid the seller: the seller is asked to check their account and confirm it. */
    suspend fun saidPaid(invoiceId: String) { call("POST", "/api/purchase", buildJsonObject { put("invoiceId", invoiceId) }) }

    /** How they'll get it, on their purchase page, once (an auction's winner, migration 90). */
    suspend fun chooseDelivery(invoiceId: String, body: Map<String, JsonElement>) {
        call("POST", "/api/purchase", JsonObject(mapOf("action" to JsonPrimitive("delivery"), "invoiceId" to JsonPrimitive(invoiceId)) + body))
    }

    /** Feedback for the other person after a sale (or changed, within 30 days). */
    suspend fun leaveFeedback(invoiceId: String, rating: String, comment: String) {
        call("POST", "/api/feedback", buildJsonObject { put("invoiceId", invoiceId); put("rating", rating); put("comment", comment) })
    }

    /** One reply to feedback about the member. */
    suspend fun replyFeedback(id: Long, reply: String) { call("POST", "/api/feedback", buildJsonObject { put("id", id); put("reply", reply) }) }

    /** Feedback about the member that breaks the rules, for our team. */
    suspend fun reportFeedback(id: Long, report: String) { call("POST", "/api/feedback", buildJsonObject { put("id", id); put("report", report) }) }

    // ---- members

    /** A member's public page (their feedback a page at a time: 20 to a page). */
    suspend fun member(name: String, page: Int = 1): MemberProfile =
        decode(MemberProfile.serializer(), get("/api/members/${enc(name).replace("+", "%20")}${if (page > 1) "?page=$page" else ""}"))

    // ---- a card top-up in the app

    /** A card top-up for Stripe's card sheet: the payment's secret (or paid already, in test mode). */
    suspend fun cardTopUp(amount: Double): CardTopup = decode(
        CardTopup.serializer(),
        call("POST", "/api/balance", buildJsonObject { put("op", "topup"); put("amount", amount); put("method", "card"); put("sheet", true) }),
    )

    /** The card sheet's done: the top-up is recorded once Stripe says it's paid (the webhook records it too). */
    suspend fun confirmCardTopUp(intentId: String): Boolean =
        json.parseToJsonElement(call("POST", "/api/balance", buildJsonObject { put("op", "confirm-intent"); put("intentId", intentId) }))
            .jsonObject["ok"]?.jsonPrimitive?.contentOrNull == "true"

    companion object {
        val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false }
        private val JSON_TYPE = "application/json".toMediaType()

        /** A request's body, as JSON. */
        internal fun body(o: JsonElement): RequestBody = json.encodeToString(JsonElement.serializer(), o).toRequestBody(JSON_TYPE)

        fun parseHome(text: String): Home = json.decodeFromString(Home.serializer(), text)

        /** A query parameter, encoded the way the website's links are ("hilux under 30k" -> "hilux+under+30k"). */
        fun enc(s: String): String = java.net.URLEncoder.encode(s, "UTF-8")

        /** The listing object carries the page's facts as well as the card's: read both from the same JSON. */
        fun parseListing(text: String): Listing {
            // a spin with no pictures is no spin (migration 88), and an inside with no picture no inside (migration 136)
            val bundle = json.decodeFromString(LotBundle.serializer(), text).let { if (it.spin?.urls.isNullOrEmpty()) it.copy(spin = null) else it }
                .let { b -> if (b.spin?.inside?.url.isNullOrBlank() && b.spin?.inside != null) b.copy(spin = b.spin.copy(inside = null)) else b }
            val lot = json.parseToJsonElement(text).jsonObject["lot"]
            val facts = if (lot != null) json.decodeFromJsonElement(ListingFacts.serializer(), lot) else ListingFacts()
            val trade = lot?.let { runCatching { json.decodeFromJsonElement(ListingTrade.serializer(), it) }.getOrNull() } ?: ListingTrade()
            val video = VideoWords.checked(runCatching { lot?.jsonObject?.get("youtube")?.jsonPrimitive?.contentOrNull }.getOrNull())
            return Listing(bundle, facts, trade, video)
        }

        /** Each listing on the watchlist is a card and the member's side of it, in one object. */
        fun parseWatchlist(text: String): Watchlist {
            val root = json.parseToJsonElement(text).jsonObject
            val items = root["items"]?.jsonArray?.mapNotNull { el ->
                runCatching { WatchItem(json.decodeFromJsonElement(CardLot.serializer(), el), json.decodeFromJsonElement(WatchSide.serializer(), el)) }.getOrNull()
            } ?: emptyList()
            val searches = root["searches"]?.let { json.decodeFromJsonElement(ListSerializer(SavedSearch.serializer()), it) } ?: emptyList()
            val sellers = root["sellers"]?.let { json.decodeFromJsonElement(ListSerializer(FavouriteSeller.serializer()), it) } ?: emptyList()
            return Watchlist(items, searches, sellers)
        }
    }
}

/** A long call's answer, the call stopped when whoever wanted it stops waiting (the Wi-Fi went while a spin was being sent). */
private suspend fun <V> Call.answer(read: (Response) -> V): V = suspendCancellableCoroutine { waiting ->
    waiting.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) { if (waiting.isActive) waiting.resumeWithException(e) }
        override fun onResponse(call: Call, response: Response) {
            val answer = runCatching { response.use(read) }
            if (waiting.isActive) waiting.resumeWith(answer)
        }
    })
}

/** Marks a question that's kept waiting on purpose until there's something to say: one that doesn't come says nothing about whether
 *  we're answering ([Reach]). */
internal object HeldAsk

/** The listing (or page) isn't there: taken down, or never was. */
class NotFound : IOException("not found")

/** What the API said when it refused something, in its own words (the website's), or that it couldn't be reached. */
class ApiFailure(
    /** 0 when the API couldn't be reached. */
    val status: Int,
    override val message: String,
    /** The API's code for what happened ("signed_out", "confirm_email"…), when it gave one. */
    val code: String? = null,
    /** Each field's problem, as the form shows it. */
    val fields: Map<String, String> = emptyMap(),
    /** What has to finish first (deleting an account). */
    val blockers: List<String> = emptyList(),
    /** What it costs to go ahead (a live listing's change into a higher price band: code "edit_fee"). */
    val due: Double? = null,
    /** And that it goes on the business's monthly account (migration 82), not off the balance. */
    val account: Boolean = false,
    /** Something pressed that was never answered, however often it was sent: it may have been done (SteadyCalls). */
    val unanswered: Boolean = false,
    /** The small sum the API wants first from a device it doesn't know (code "puzzle"). */
    val puzzle: Puzzle? = null,
) : IOException(message) {
    val offline: Boolean get() = status == 0
    /** The Terms have to be agreed to first: a 409 that's about nothing else (one still being done, or done already, says so by its code). */
    val terms: Boolean get() = status == 409 && code == null
    /** Not signed in (or not any more): the member signs in again. */
    val signedOut: Boolean get() = status == 401 && code != "two_step"

    companion object {
        const val FALLBACK = "Something went wrong. Please try again."
        // not "you're offline": it may be Tyrebiter that can't be reached (Reach shows the banner then)
        const val OFFLINE = "We couldn't reach Tyrebiter. Check your connection and try again."

        fun offline() = ApiFailure(0, OFFLINE)
        fun signedOut() = ApiFailure(401, "Log in again.", "signed_out")

        /** The API's refusal as it sent it: { error, code, errors, blockers, due }. */
        fun from(text: String, status: Int): ApiFailure {
            val o = runCatching { TyrebiterApi.json.parseToJsonElement(text).jsonObject }.getOrNull()
            val fields = (o?.get("errors") as? JsonObject)?.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.contentOrNull?.let { k to it } }?.toMap() ?: emptyMap()
            val message = (o?.get("error") as? JsonPrimitive)?.contentOrNull ?: fields.values.sorted().firstOrNull() ?: FALLBACK
            val blockers = (o?.get("blockers") as? kotlinx.serialization.json.JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
            val due = (o?.get("due") as? JsonPrimitive)?.let { it.doubleOrNull ?: it.contentOrNull?.toDoubleOrNull() }?.takeIf { it.isFinite() }
            val account = (o?.get("account") as? JsonPrimitive)?.booleanOrNull == true
            val unanswered = (o?.get("unanswered") as? JsonPrimitive)?.booleanOrNull == true
            return ApiFailure(status, message, (o?.get("code") as? JsonPrimitive)?.contentOrNull, fields, blockers, due, account, unanswered, Puzzle.of(o?.get("puzzle")))
        }
    }
}
