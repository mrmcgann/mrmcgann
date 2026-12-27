package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.DeviceKey
import au.com.tyrebiter.app.data.MeConfig
import au.com.tyrebiter.app.data.CodeSent
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.SecondStepCheck
import au.com.tyrebiter.app.data.SecurityLines
import au.com.tyrebiter.app.data.SecurityPage
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.check
import au.com.tyrebiter.app.data.checkPasskey
import au.com.tyrebiter.app.data.checkSend
import au.com.tyrebiter.app.data.confirmEmail
import au.com.tyrebiter.app.data.newRecoveryCodes
import au.com.tyrebiter.app.data.passkeyAddFinish
import au.com.tyrebiter.app.data.passkeyAddStart
import au.com.tyrebiter.app.data.passkeyLogIn
import au.com.tyrebiter.app.data.passkeyOptions
import au.com.tyrebiter.app.data.removeFactor
import au.com.tyrebiter.app.data.security
import au.com.tyrebiter.app.data.securityCode
import au.com.tyrebiter.app.data.securityConfirm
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
        val page = """{"factors":[{"id":"f1","kind":"passkey","name":"Pixel 9","verified":true,"created":"2026-12-19T01:00:00Z","used":null,"phone":null},{"id":"f2","kind":"totp","name":"","verified":false,"created":"2026-12-19T02:00:00Z"}],"recoveryLeft":10,"admin":false,"manage":true,"email":"tia@example.com"}"""
        val codes = """{"ok":true,"recoveryCodes":["aaaaa-bbbbb","ccccc-ddddd"]}"""
        val fake = FakeApi { r ->
            when {
                r.method == "GET" && r.path == "/api/auth/security" -> 200 to page
                r.path != "/api/auth/security" -> 404 to "{}"
                r.str("op") == "code" -> 200 to """{"ok":true,"message":"We've emailed a code to t•••@example.com."}"""
                r.str("op") == "sms-start" -> 200 to """{"ok":true,"to":"•••• ••• 678","channel":"whatsapp"}"""
                r.str("op") == "sms-verify" || r.str("op") == "recovery-new" -> 200 to codes
                r.str("op") == "passkey-start" -> 200 to """{"ok":true,"ticket":"pk2","options":{"challenge":"AAEC","rp":{"name":"Tyrebiter","id":"tyrebiter.com.au"},"user":{"id":"dTE","name":"tia@example.com"}}}"""
                else -> 200 to """{"ok":true}"""
            }
        }
        val api = fake.api()
        val p = api.security()
        assertTrue(p.manage && p.recoveryLeft == 10 && p.steps.map { it.id } == listOf("f1") && p.has("passkey") && !p.has("totp"))
        assertEquals("We've emailed a code to t•••@example.com.", api.securityCode())
        api.securityConfirm("111222")
        assertEquals(CodeSent("•••• ••• 678", "whatsapp"), api.smsStart("whatsapp"))
        assertEquals(listOf("aaaaa-bbbbb", "ccccc-ddddd"), api.smsVerify("333444", "whatsapp"))
        api.setFirst("sms")
        val start = api.passkeyAddStart()
        assertEquals("pk2", start.ticket)
        assertEquals(emptyList<String>(), api.passkeyAddFinish("pk2", json.parseToJsonElement("""{"id":"CQ"}"""), "Pixel 9"))
        api.removeFactor("f1")
        assertEquals(2, api.newRecoveryCodes().size)
        val bodies = fake.requests.mapNotNull { it.json }
        assertTrue(json.parseToJsonElement("""{"op":"confirm","code":"111222"}""").jsonObject in bodies)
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

        val page = json.decodeFromString(SecurityPage.serializer(), """{"factors":[{"id":"f1","kind":"totp","name":"","verified":true,"created":"2026-12-19T01:00:00Z","channel":null},{"id":"f2","kind":"sms","name":"WhatsApp","verified":true,"created":"2026-12-19T01:05:00Z","phone":"•••• ••• 678","channel":"whatsapp","current":false}],"recoveryLeft":9,"admin":false,"manage":true,"email":"tia@example.com","first":"sms","whatsApp":true}""")
        assertTrue(page.first == "sms" && page.whatsApp && page.kinds == 2)
        assertTrue(page.steps.last().channel == "whatsapp" && page.steps.last().current == false && page.steps.first().current == null)
        val older = json.decodeFromString(SecurityPage.serializer(), """{"factors":[],"recoveryLeft":0,"admin":false,"manage":false,"email":"tia@example.com"}""")
        assertTrue(older.first == null && !older.whatsApp && older.kinds == 0)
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
        assertEquals("Log in with a passkey", shared.words.label("passkeyLogin"))
        assertTrue(shared.words.security("recoveryLeft", mapOf("n" to "9")).startsWith("9 of 10 left."))
        assertNull(SecurityLines.date(null).takeIf { it.isNotEmpty() })
    }
}
