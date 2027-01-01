package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.DeviceKey
import au.com.tyrebiter.app.data.DeviceSigner
import au.com.tyrebiter.app.data.MeConfig
import au.com.tyrebiter.app.data.CodeSent
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Puzzle
import au.com.tyrebiter.app.data.SecondStepCheck
import au.com.tyrebiter.app.data.SecurityLines
import au.com.tyrebiter.app.data.SecurityPage
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.check
import au.com.tyrebiter.app.data.checkPasskey
import au.com.tyrebiter.app.data.checkSend
import au.com.tyrebiter.app.data.confirmEmail
import au.com.tyrebiter.app.data.freshCheck
import au.com.tyrebiter.app.data.logOutThere
import au.com.tyrebiter.app.data.newRecoveryCodes
import au.com.tyrebiter.app.data.passkeyAddFinish
import au.com.tyrebiter.app.data.passkeyAddStart
import au.com.tyrebiter.app.data.passkeyLogIn
import au.com.tyrebiter.app.data.passkeyOptions
import au.com.tyrebiter.app.data.removeFactor
import au.com.tyrebiter.app.data.security
import au.com.tyrebiter.app.data.setFirst
import au.com.tyrebiter.app.data.smsStart
import au.com.tyrebiter.app.data.smsVerify
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.ZoneId

/**
 * Our own sign-in from the phone: the second step after the password, passkeys, this phone's device key, and Log-in
 * and security, each the API's (Endpoints/AuthEndpoints.Own.cs) and in the website's words. The iPhone app's tests are
 * the same.
 */
class SignInTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private val session = """{"ok":true,"user":{"id":"u1","email":"tia@example.com"},"session":{"access_token":"a1","refresh_token":"r1","expires_at":1766040000}}"""

    @Test fun aSecondStepComesBeforeTheSession() = runBlocking {
        val store = MemoryTokenStore()
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/signin" -> 200 to """{"ok":true,"check":{"ticket":"t1","methods":["passkey","totp","sms","recovery"]}}"""
                "/api/auth/check" -> 200 to session
                else -> 404 to "{}"
            }
        }
        val api = fake.api(store)
        val first = api.signIn("tia@example.com", "correct-horse-battery")
        val check = first.check!!
        assertTrue(check.ticket == "t1" && check.to == null && first.session == null && store.load() == null)
        // a phone without passkeys is asked for the app's code first
        assertEquals(listOf("totp", "sms", "recovery"), check.usable(false))
        assertEquals("passkey", check.usable(true).first())
        val done = api.check("t1", "totp", "123456")
        assertTrue(done.session?.access == "a1" && store.load()?.refresh == "r1")
        assertEquals(json.parseToJsonElement("""{"ticket":"t1","method":"totp","code":"123456"}"""), fake.requests[1].json)
    }

    @Test fun thePhonesDeviceKeyGoesOnlyToTheSignIn() = runBlocking {
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/signin" -> 200 to session
                "/api/me?watched=1" -> 200 to """{"user":{"id":"u1"},"missing":[],"watched":[]}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api(device = "the-phones-own-key-made-once-and-kept-here")
        api.signIn("tia@example.com", "correct-horse-battery")
        api.me()
        assertEquals(listOf("the-phones-own-key-made-once-and-kept-here", null), fake.requests.map { it.device })
        val key = DeviceKey.make()
        assertTrue(key.length == 43 && Regex("^[A-Za-z0-9_-]+$").matches(key))
        assertNotEquals(key, DeviceKey.make())
    }

    @Test fun aTextCodeAndAPasskeyFinishTheStep() = runBlocking {
        val credential = """{"id":"AQID","rawId":"AQID","type":"public-key","response":{"clientDataJSON":"BA","authenticatorData":"BQ","signature":"Bg","userHandle":"Bw"},"clientExtensionResults":{},"authenticatorAttachment":"platform"}"""
        val fake = FakeApi { r ->
            when {
                r.path == "/api/auth/check/send" && r.str("method") == "sms" -> 200 to """{"ok":true,"to":"•••• ••• 678"}"""
                r.path == "/api/auth/check/send" -> 200 to """{"ok":true,"options":{"challenge":"Y2hhbGxlbmdl","rpId":"tyrebiter.com.au","allowCredentials":[{"type":"public-key","id":"AQID"}]}}"""
                r.path == "/api/auth/check" -> 200 to session
                r.path == "/api/auth/passkey/options" -> 200 to """{"ok":true,"ticket":"pk1","options":{"challenge":"AAEC"}}"""
                r.path == "/api/auth/passkey" -> 200 to session
                else -> 404 to "{}"
            }
        }
        val api = fake.api()
        assertEquals("•••• ••• 678", api.checkSend("t2", "sms").to)
        // Credential Manager takes the API's options as they are
        assertEquals("tyrebiter.com.au", api.checkSend("t2", "passkey").options!!["rpId"]!!.jsonPrimitive.content)
        api.checkPasskey("t2", json.parseToJsonElement(credential))
        assertEquals(json.parseToJsonElement("""{"ticket":"t2","method":"passkey","credential":$credential}"""), fake.requests.last().json)
        val start = api.passkeyOptions()
        assertEquals("pk1", start.ticket)
        assertEquals("a1", api.passkeyLogIn(start.ticket, json.parseToJsonElement("""{"id":"AQID"}""")).session?.access)
        assertEquals(json.parseToJsonElement("""{"ticket":"pk1","credential":{"id":"AQID"}}"""), fake.requests.last().json)
    }

    @Test fun loginAndSecurity() = runBlocking {
        val page = """{"factors":[{"id":"f1","kind":"passkey","name":"Pixel 9","verified":true,"created":"2026-12-19T01:00:00Z","used":null,"phone":null},{"id":"f2","kind":"totp","name":"","verified":false,"created":"2026-12-19T02:00:00Z"}],"recoveryLeft":10,"admin":false,"sessions":[{"id":"s1","device":"Chrome on Mac","place":"QLD","began":"2026-12-19T01:00:00Z","seen":"2027-01-02T01:00:00Z","here":true,"tied":true},{"id":"s2","device":"the Tyrebiter app on Android","place":"overseas","began":"2026-12-20T01:00:00Z","seen":"2027-01-01T01:00:00Z","here":false,"tied":false}],"changes":[{"kind":"step_added","what":"A passkey","device":"Chrome on Mac","place":null,"at":"2027-01-02T01:00:00Z"}],"email":"tia@example.com"}"""
        val codes = """{"ok":true,"recoveryCodes":["aaaaa-bbbbb","ccccc-ddddd"]}"""
        val fake = FakeApi { r ->
            when {
                r.method == "GET" && r.path == "/api/auth/security" -> 200 to page
                r.path != "/api/auth/security" -> 404 to "{}"
                r.str("op") == "end" -> 200 to """{"ok":true,"message":"Logged out there."}"""
                r.str("op") == "end-rest" -> 200 to """{"ok":true,"message":"Logged out everywhere else."}"""
                r.str("op") == "sms-start" -> 200 to """{"ok":true,"to":"•••• ••• 678","channel":"whatsapp"}"""
                r.str("op") == "sms-verify" || r.str("op") == "recovery-new" -> 200 to codes
                r.str("op") == "passkey-start" -> 200 to """{"ok":true,"ticket":"pk2","options":{"challenge":"AAEC","rp":{"name":"Tyrebiter","id":"tyrebiter.com.au"},"user":{"id":"dTE","name":"tia@example.com"}}}"""
                else -> 200 to """{"ok":true}"""
            }
        }
        val api = fake.api()
        val p = api.security()
        assertTrue(p.recoveryLeft == 10 && p.steps.map { it.id } == listOf("f1") && p.has("passkey") && !p.has("totp"))
        assertTrue(p.sessions.map { it.here } == listOf(true, false) && p.sessions.last().device == "the Tyrebiter app on Android" && p.sessions.last().place == "overseas")
        assertTrue(p.changes.single().kind == "step_added" && p.changes.single().what == "A passkey" && p.changes.single().place == null)
        assertEquals("Logged out there.", api.logOutThere("s2"))
        assertEquals("Logged out everywhere else.", api.logOutThere(null))
        assertEquals(CodeSent("•••• ••• 678", "whatsapp"), api.smsStart("whatsapp"))
        assertEquals(listOf("aaaaa-bbbbb", "ccccc-ddddd"), api.smsVerify("333444", "whatsapp"))
        api.setFirst("sms")
        val start = api.passkeyAddStart()
        assertEquals("pk2", start.ticket)
        assertEquals(emptyList<String>(), api.passkeyAddFinish("pk2", json.parseToJsonElement("""{"id":"CQ"}"""), "Pixel 9"))
        api.removeFactor("f1")
        assertEquals(2, api.newRecoveryCodes().size)
        val bodies = fake.requests.mapNotNull { it.json }
        assertTrue(json.parseToJsonElement("""{"op":"end","id":"s2"}""").jsonObject in bodies && json.parseToJsonElement("""{"op":"end-rest"}""").jsonObject in bodies)
        assertTrue(json.parseToJsonElement("""{"op":"remove","factorId":"f1"}""").jsonObject in bodies)
        assertTrue(json.parseToJsonElement("""{"op":"sms-start","channel":"whatsapp"}""").jsonObject in bodies)
        assertTrue(json.parseToJsonElement("""{"op":"sms-verify","code":"333444","channel":"whatsapp"}""").jsonObject in bodies)
        assertTrue(json.parseToJsonElement("""{"op":"first","kind":"sms"}""").jsonObject in bodies)
        assertTrue(json.parseToJsonElement("""{"op":"passkey-finish","ticket":"pk2","credential":{"id":"CQ"},"name":"Pixel 9"}""").jsonObject in bodies)
    }

    /** Codes to their mobile by WhatsApp or text message (migration 138), the reference site's way: the way they went, and the other. */
    @Test fun codesByWhatsAppOrTextMessage() = runBlocking {
        val check = json.decodeFromString(SecondStepCheck.serializer(), """{"ticket":"t9","methods":["sms","recovery"],"to":"•••• ••• 678","channel":"whatsapp","channels":["whatsapp","sms"]}""")
        assertTrue(check.channel == "whatsapp" && check.mine == "whatsapp" && check.other("whatsapp") == "sms" && check.other(null) == "sms" && check.other("sms") == "whatsapp")
        val old = json.decodeFromString(SecondStepCheck.serializer(), """{"ticket":"t1","methods":["totp","recovery"]}""")
        assertTrue(old.channels.isEmpty() && old.mine == "sms" && old.other(null) == null)
        assertNull(SecurityLines.other(listOf("sms"), "sms"))

        val fake = FakeApi { r -> if (r.path == "/api/auth/check/send") 200 to """{"ok":true,"to":"•••• ••• 678","channel":"sms"}""" else 404 to "{}" }
        val api = fake.api()
        val sent = api.checkSend("t9", "sms", "sms")
        assertTrue(sent.to == "•••• ••• 678" && sent.channel == "sms")
        api.checkSend("t9", "sms")
        assertEquals(
            listOf(json.parseToJsonElement("""{"ticket":"t9","method":"sms","channel":"sms"}"""), json.parseToJsonElement("""{"ticket":"t9","method":"sms"}""")),
            fake.requests.map { it.json },
        )

        val page = json.decodeFromString(SecurityPage.serializer(), """{"factors":[{"id":"f1","kind":"totp","name":"","verified":true,"created":"2026-12-19T01:00:00Z","channel":null},{"id":"f2","kind":"sms","name":"WhatsApp","verified":true,"created":"2026-12-19T01:05:00Z","phone":"•••• ••• 678","channel":"whatsapp","current":false}],"recoveryLeft":9,"admin":false,"email":"tia@example.com","first":"sms","whatsApp":true}""")
        assertTrue(page.first == "sms" && page.whatsApp && page.kinds == 2)
        assertTrue(page.steps.last().channel == "whatsapp" && page.steps.last().current == false && page.steps.first().current == null)
        val older = json.decodeFromString(SecurityPage.serializer(), """{"factors":[],"recoveryLeft":0,"admin":false,"email":"tia@example.com"}""")
        assertTrue(older.first == null && !older.whatsApp && older.kinds == 0)
    }

    /** A key that signs by writing what it was given the other way round: what's signed, and when, is what's being tried. */
    private class FakeSigner(override val publicKey: String? = "the-devices-public-key", private val can: Boolean = true) : DeviceSigner {
        override fun sign(text: String): String? = if (can) text.reversed() else null
    }

    @Test fun aSessionIsCarriedOnByThisDevicesOwnKey() = runBlocking {
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/refresh", "/api/auth/signin" -> 200 to session
                "/api/balance" -> if (r.token == "old") 401 to """{"error":"Log in first."}""" else 200 to """{"ok":true}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("old", "r0")), signer = FakeSigner())
        api.call("GET", "/api/balance")
        // the key goes only with logging in, and the proof only with carrying one on: of that refresh token, and no other
        assertEquals(listOf("/api/balance", "/api/auth/refresh", "/api/balance"), fake.requests.map { it.path })
        assertEquals(listOf(null, "the-devices-public-key", null), fake.requests.map { it.key })
        assertEquals(listOf(null, "tyrebiter refresh r0".reversed(), null), fake.requests.map { it.proof })
        api.signIn("tia@example.com", "correct-horse-battery")
        assertTrue(fake.requests.last().key == "the-devices-public-key" && fake.requests.last().proof == null)

        // it can't sign just now: still logged in, and asked again later
        val waiting = MemoryTokenStore(Tokens("old", "r0", tied = true))
        val sent = fake.requests.size
        assertTrue(failure { fake.api(waiting, signer = FakeSigner(can = false)).call("GET", "/api/balance") }.offline)
        assertTrue(waiting.load()?.refresh == "r0" && fake.requests.size == sent + 1)

        // a device that can't keep a key, so its session isn't tied to one: as it was before there were any
        val plain = MemoryTokenStore(Tokens("old", "r0"))
        fake.api(plain, signer = FakeSigner(null, can = false)).call("GET", "/api/balance")
        assertTrue(fake.requests.takeLast(2).first().proof == null && plain.load()?.refresh == "r1")
    }

    @Test fun aSmallSumFirstThenTheSameLogIn() = runBlocking {
        val asks = """{"error":"We couldn't check that in time. Try again.","code":"puzzle","puzzle":{"id":"aaaaaaaaaaaaaaaaaaaaaa","bits":8,"until":2000000000,"sig":"sss"}}"""
        val fake = FakeApi { r -> if (r.json?.get("puzzle")?.jsonObject?.get("n") == null) 403 to asks else 200 to session }
        assertEquals("a1", fake.api().signIn("tia@example.com", "correct-horse-battery").session?.access)
        assertEquals(
            json.parseToJsonElement("""{"email":"tia@example.com","password":"correct-horse-battery","puzzle":{"id":"aaaaaaaaaaaaaaaaaaaaaa","bits":8,"until":2000000000,"sig":"sss","n":924}}"""),
            fake.requests.last().json,
        )
        // once: one that isn't taken is said, in the API's words
        val never = FakeApi { 403 to asks }
        assertEquals("We couldn't check that in time. Try again.", failure { never.api().signIn("tia@example.com", "x") }.message)
        assertEquals(2, never.requests.size)
    }

    @Test fun theSumIsTheWebsites() {
        assertTrue(list("puzzles").size >= 3)
        for (c in list("puzzles")) {
            val p = Puzzle(c.str("id").orEmpty(), c.str("bits")!!.toInt())
            val n = c.str("n")!!.toLong()
            assertTrue("$c", p.right(n) && (0 until n).none { p.right(it) })
            c.str("wrong")?.let { assertFalse(p.right(it.toLong())) }
        }
        assertNull(Puzzle.of(json.parseToJsonElement("""{"id":"aaaaaaaaaaaaaaaaaaaaaa","bits":40,"sig":"s"}""")))
        assertTrue(Puzzle.of(null) == null && Puzzle.of(json.parseToJsonElement("""{"bits":8}""")) == null)
    }

    @Test fun whatMattersIsAskedForAgainOnceTheyveShownItsThem() = runBlocking {
        var times = 0
        var says = true
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/account/close" -> if (times == 0 || !says) 403 to """{"error":"Check it's you first.","code":"fresh"}""" else 200 to """{"ok":true}"""
                "/api/auth/fresh" -> 200 to """{"ok":true,"check":{"ticket":"t9","methods":["email"],"to":"t•••@example.com"}}"""
                "/api/auth/check" -> 200 to """{"ok":true,"fresh":true}"""
                else -> 404 to "{}"
            }
        }
        val store = MemoryTokenStore(Tokens("a0", "r0"))
        val api = fake.api(store, fresh = { times++; says })
        val why = json.parseToJsonElement("""{"why":"moving"}""").jsonObject
        api.call("POST", "/api/account/close", why)
        assertEquals(1, times)
        assertEquals(listOf(why, why), fake.requests.map { it.json })
        // they said no: it isn't done, and the refusal is the API's own
        says = false
        assertEquals("fresh", failure { api.call("POST", "/api/account/close", why) }.code)
        assertTrue(times == 2 && fake.requests.size == 3)
        // the check itself: what they have, then finished without a new session
        val check = api.freshCheck()!!
        assertTrue(check.ticket == "t9" && check.methods == listOf("email"))
        assertTrue(api.check("t9", "email", "123456").session == null && store.load()?.access == "a0")
    }

    @Test fun aNewEmailIsConfirmedByItsCode() = runBlocking {
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/auth/email" -> 200 to """{"ok":true,"code":true,"message":"We've emailed a code to new@example.com. Enter it to change your email."}"""
                "/api/auth/email/verify" -> 200 to """{"ok":true,"email":"new@example.com","message":"Email changed."}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api()
        val change = api.changeEmail("new@example.com")
        assertTrue(change.code && change.message == "We've emailed a code to new@example.com. Enter it to change your email.")
        assertEquals("Email changed.", api.confirmEmail("555666"))
        assertEquals("555666", fake.requests.last().str("code"))
    }

    @Test fun whoSignsMembersIn() {
        assertFalse(json.decodeFromString(MeConfig.serializer(), """{"stripe":false}""").ownSignIn)
        assertTrue(json.decodeFromString(MeConfig.serializer(), """{"stripe":false,"signin":"own"}""").ownSignIn)
    }

    @Test fun securityLinesWordForWordWithTheWebsite() {
        assertTrue(list("stepName").size >= 5)
        assertTrue(list("stepName").any { it.str("channel") == "whatsapp" })
        for (c in list("stepName")) assertEquals("$c", c.str("out"), SecurityLines.name(c.str("kind").orEmpty(), c.str("name"), c.str("phone"), shared.words.authLabels, c.str("channel")))
        assertTrue(list("stepLine").size >= 3)
        for (c in list("stepLine")) {
            assertEquals("$c", c.str("out"), SecurityLines.line(c.str("created").orEmpty(), c.str("used"), shared.words.loginSecurity))
            assertEquals(c.str("date"), SecurityLines.date(c.str("created")))
        }
        val w = shared.words
        for (c in list("changeTitle")) assertEquals("$c", c.str("out"), SecurityLines.changeTitle(c.str("kind").orEmpty(), c.str("what").orEmpty(), w.accountChanges))
        assertTrue(list("changeLine").size >= 5)
        for (c in list("changeLine")) {
            val (zone, now) = ZoneId.of(c.str("zone")) to Words.instant(c.str("now"))!!
            assertEquals("$c", c.str("out"), SecurityLines.changeLine(c.str("at").orEmpty(), c.str("device"), c.str("place"), w.statePlaces, zone, now))
        }
        for (c in list("sessionName")) assertEquals("$c", c.str("out"), SecurityLines.sessionName(c.str("device"), w.loginSecurity))
        assertTrue(list("sessionLine").size >= 3)
        for (c in list("sessionLine")) {
            val (zone, now) = ZoneId.of(c.str("zone")) to Words.instant(c.str("now"))!!
            assertEquals("$c", c.str("out"), SecurityLines.sessionLine(c.str("began").orEmpty(), c.str("seen").orEmpty(), c.str("place"), w.statePlaces, w.loginSecurity, zone, now))
        }
        assertEquals("Log in with a passkey", shared.words.label("passkeyLogin"))
        assertTrue(shared.words.security("recoveryLeft", mapOf("n" to "9")).startsWith("9 of 10 left."))
        assertNull(SecurityLines.date(null).takeIf { it.isNotEmpty() })
    }
}
