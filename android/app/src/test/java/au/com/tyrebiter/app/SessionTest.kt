package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.DeviceSigner
import au.com.tyrebiter.app.data.Details
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.util.Collections

/** A request as the fake API saw it: the method, the path (and query), the token sent, the JSON body, the phone's name for itself, and
 *  the key it signs with and what it signed. */
data class Seen(
    val method: String, val path: String, val token: String?, val body: String?, val device: String? = null, val key: String? = null, val proof: String? = null,
) {
    val json: JsonObject? get() = body?.let { runCatching { TyrebiterApi.json.parseToJsonElement(it).jsonObject }.getOrNull() }
    fun str(key: String) = json?.get(key)?.jsonPrimitive?.content
}

/** The API, answered here: each request's status and body (a negative status: offline). */
class FakeApi(private val answer: (Seen) -> Pair<Int, String>) : Interceptor {
    val requests: MutableList<Seen> = Collections.synchronizedList(mutableListOf())

    override fun intercept(chain: Interceptor.Chain): Response {
        val r = chain.request()
        val body = r.body?.let { b -> Buffer().also { b.writeTo(it) }.readUtf8() }
        val seen = Seen(r.method, r.url.encodedPath + (r.url.encodedQuery?.let { "?$it" } ?: ""), r.header("Authorization")?.removePrefix("Bearer "), body, r.header("X-Device"),
            r.header("X-Device-Key"), r.header("X-Device-Proof"))
        requests += seen
        val (status, text) = answer(seen)
        if (status < 0) throw IOException("offline")
        return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(status).message("answer")
            .body(text.toResponseBody("application/json".toMediaType())).build()
    }

    fun api(store: MemoryTokenStore = MemoryTokenStore(), device: String? = null, signer: DeviceSigner? = null, fresh: (suspend () -> Boolean)? = null) =
        TyrebiterApi("https://tyrebiter.com.au", OkHttpClient.Builder().addInterceptor(this).build(), Auth(store), device, signer = signer, fresh = fresh)
}

/** What a call threw, for checking (nothing thrown fails the test). */
inline fun failure(block: () -> Unit): ApiFailure {
    try {
        block()
    } catch (f: ApiFailure) {
        return f
    }
    fail("expected the API to refuse")
    throw AssertionError()
}

/**
 * Signing in the app's way: the session comes back in the answer, is kept, is sent with the member's calls, and is
 * refreshed once when it's run out, however many calls notice at once. The iPhone app's tests are the same.
 */
class SessionTest {
    private fun session(access: String, refresh: String) =
        """{"ok":true,"user":{"id":"u1","email":"tia@example.com"},"twoStep":false,"session":{"access_token":"$access","refresh_token":"$refresh","expires_at":1766040000,"expires_in":3600,"token_type":"bearer"}}"""

    @Test fun signingInKeepsTheSessionAndSendsIt() = runBlocking {
        val store = MemoryTokenStore()
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/signin" -> 200 to session("a1", "r1")
                "/api/me?watched=1" -> if (r.token == "a1") 200 to """{"user":{"id":"u1"},"missing":[],"watched":[5]}""" else 401 to """{"error":"Sign in first."}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api(store)
        val answer = api.signIn("tia@example.com", "correct-horse-battery")
        assertEquals("tia@example.com", answer.user?.email)
        assertEquals(Tokens("a1", "r1", 1_766_040_000), store.load())
        assertEquals(listOf(5L), api.me().watched)
        // the sign-in itself went without a token, as JSON
        val signIn = fake.requests.first()
        assertTrue(signIn.method == "POST" && signIn.token == null)
        assertEquals("tia@example.com", signIn.str("email"))
        assertEquals("correct-horse-battery", signIn.str("password"))
        // a new launch reads the session back
        assertEquals("a1", Auth(store).tokens?.access)
    }

    @Test fun aTokenThatsRunOutIsRefreshedOnceAndTheCallsMadeAgain() = runBlocking {
        val fake = FakeApi { r ->
            if (r.path == "/api/auth/refresh") {
                if (r.str("refresh_token") == "r1") 200 to session("a2", "r2") else 401 to """{"error":"Sign in again.","code":"signed_out"}"""
            } else if (r.token == "a2") {
                200 to "[]"
            } else {
                401 to """{"error":"Sign in first."}"""
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        val all = (1..3).map { async(Dispatchers.IO) { api.notifications() } }.awaitAll()
        assertTrue(all.all { it.isEmpty() })
        assertEquals(1, fake.requests.count { it.path == "/api/auth/refresh" })
        assertEquals(Tokens("a2", "r2", 1_766_040_000), api.auth.tokens)
    }

    @Test fun aSessionThatsOverSignsOut() = runBlocking {
        val fake = FakeApi { r -> if (r.path == "/api/auth/refresh") 401 to """{"error":"Sign in again.","code":"signed_out"}""" else 401 to """{"error":"Sign in first."}""" }
        val store = MemoryTokenStore(Tokens("a1", "r1"))
        val api = fake.api(store)
        assertTrue(failure { api.watchlist() }.signedOut)
        assertNull(store.load())
        // signed out, a member's call goes without a token and the API says so
        val f = failure { api.watchlist() }
        assertEquals("Sign in first.", f.message)
        assertTrue(f.signedOut)
    }

    @Test fun offlineKeepsTheSession() = runBlocking {
        val fake = FakeApi { r -> if (r.path == "/api/auth/refresh") -1 to "" else 401 to "{}" }
        val store = MemoryTokenStore(Tokens("a1", "r1"))
        val api = fake.api(store)
        assertTrue(failure { api.balance() }.offline)
        assertEquals("r1", store.load()?.refresh)
        val down = FakeApi { -1 to "" }.api()
        val f = failure { down.me() }
        assertTrue(f.offline)
        assertEquals("We couldn't reach Tyrebiter. Check your connection and try again.", f.message)
    }

    @Test fun refusalsComeBackInTheApisWords() = runBlocking {
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/join" -> 400 to """{"errors":{"email":"That email already has an account. Sign in instead.","terms":"Tick the box."}}"""
                "/api/auth/signin" -> 403 to """{"error":"Confirm your email first, using the code or the link we sent you.","code":"confirm_email"}"""
                "/api/account/delete" -> 409 to """{"ok":false,"blockers":["You have ${'$'}20 on your balance."]}"""
                else -> 500 to "not json"
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("a", "r")))
        val join = failure { api.join("x@example.com", "p", "", false) }
        assertEquals("That email already has an account. Sign in instead.", join.fields["email"])
        assertEquals(2, join.fields.size)
        val signIn = failure { api.signIn("x@example.com", "p") }
        assertTrue(signIn.code == "confirm_email" && signIn.status == 403)
        assertEquals(listOf("You have $20 on your balance."), failure { api.deleteAccount() }.blockers)
        assertEquals("Something went wrong. Please try again.", failure { api.markNotificationsRead() }.message)
    }

    @Test fun joiningTheMembersWay() = runBlocking {
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/join" -> 200 to """{"ok":true,"confirm":true}"""
                "/api/auth/join/verify" -> if (r.str("code") == "111111") 200 to session("a1", "r1") else 400 to """{"error":"That code doesn't match or has expired."}"""
                "/api/auth/join/resend" -> 200 to """{"ok":true,"message":"New code sent."}"""
                "/api/profile", "/api/verify/send", "/api/verify/check", "/api/member-name", "/api/notify-settings", "/api/watch", "/api/favourites", "/api/push" -> 200 to """{"ok":true}"""
                "/api/balance" -> 200 to """{"topup":{"id":7,"amount":20,"fee":1,"total":21,"method":"payid","reference":"TU0000007"}}"""
                "/api/auth/signout" -> 200 to """{"ok":true}"""
                else -> 404 to "{}"
            }
        }
        val store = MemoryTokenStore()
        val api = fake.api(store)
        assertTrue(api.join("tia@example.com", "correct-horse-battery", "BRISVEGAS", true).confirm)
        assertNull(store.load())
        failure { api.joinCode("tia@example.com", "000000") }
        assertEquals("New code sent.", api.joinResend("tia@example.com"))
        api.joinCode("tia@example.com", "111111")
        assertEquals("a1", store.load()?.access)
        api.saveDetails(Details(firstName = "Tia", mobile = "0412 345 678", intent = "both"))
        api.sendMobileCode()
        api.checkMobileCode("123456")
        val started = api.topUp(20.0, "payid")
        assertTrue(started.topup.reference == "TU0000007" && !started.paid)
        api.saveNotifySettings(mapOf("outbid" to mapOf("push" to true, "email" to false)), null)
        api.remind(10432, null, always = true)
        api.note(10432, "Ask about the tow bar")
        api.favourite("rory_qld", false)
        api.registerPush("fcm-token:abc_123", "2.0.0")
        val sent = fake.requests.toList()
        fun body(path: String) = sent.last { it.path == path }.json
        assertEquals(obj("email" to "tia@example.com", "password" to "correct-horse-battery", "creator" to "BRISVEGAS", "terms" to true), sent.first().json)
        val profile = body("/api/profile")!!
        assertEquals(listOf("Tia", "0412 345 678", "both"), listOf("first_name", "mobile", "intent").map { profile.getValue(it).jsonPrimitive.content })
        assertEquals(obj("op" to "topup", "amount" to 20.0, "method" to "payid"), body("/api/balance"))
        assertEquals(
            buildJsonObject { put("notify", buildJsonObject { put("outbid", buildJsonObject { put("push", true); put("email", false) }) }); put("remindDefault", JsonNull) },
            body("/api/notify-settings"),
        )
        // a reminder of none is sent as null (no change would be leaving it out)
        val watches = sent.filter { it.path == "/api/watch" }.mapNotNull { it.json }
        assertEquals(buildJsonObject { put("lotId", 10432); put("remindHours", JsonNull); put("always", true) }, watches.first())
        assertEquals(buildJsonObject { put("lotId", 10432); put("note", "Ask about the tow bar") }, watches.last())
        // this phone's alerts: Google's push service, on Android
        assertEquals(obj("token" to "fcm-token:abc_123", "platform" to "android", "service" to "fcm", "version" to "2.0.0"), body("/api/push"))
        val before = fake.requests.size
        api.signOut()
        assertTrue(before < fake.requests.size)
        assertEquals(obj("refresh_token" to "r1"), fake.requests.last().json)
        assertEquals("a1", fake.requests.last().token)
        assertNull(store.load())
        assertFalse(api.auth.signedIn)
    }

    private fun obj(vararg pairs: Pair<String, Any>): JsonObject = JsonObject(pairs.associate { (k, v) ->
        k to when (v) {
            is String -> JsonPrimitive(v)
            is Boolean -> JsonPrimitive(v)
            is Number -> JsonPrimitive(v)
            is JsonElement -> v
            else -> error("not JSON")
        }
    })
}
