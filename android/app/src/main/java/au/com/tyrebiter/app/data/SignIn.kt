package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.SecureRandom
import java.time.ZoneId
import java.util.Base64

/**
 * A login's second step, as the API asks for it ({ check: { ticket, methods, to } }): our own sign-in, once a member has
 * added one (a passkey, an authenticator app, text codes), or an emailed code for a phone it hasn't seen before.
 */
@Serializable
data class SecondStepCheck(
    val ticket: String = "",
    /** "passkey", "totp", "sms" or "email", then "recovery": the order to offer them in. */
    val methods: List<String> = emptyList(),
    /** Where a code went ("r•••@gmail.com", "•••• ••• 678"), when one was sent at login. */
    val to: String? = null,
) {
    /** The ways this phone can do, in the API's order: a passkey only where the phone has them. */
    fun usable(passkeys: Boolean): List<String> = methods.filter { it != "passkey" || passkeys }
}

/** A code sent again (where it went), or a passkey's challenge for this login (the options for the phone's prompt). */
@Serializable
data class CheckSent(val to: String? = null, val options: JsonObject? = null)

/** A passkey's ceremony begun: its ticket, and the options for the phone's passkey prompt. */
@Serializable
data class PasskeyStart(val ticket: String = "", val options: JsonObject = JsonObject(emptyMap()))

/** A second step the member has added (GET /api/auth/security). */
@Serializable
data class SecurityFactor(
    val id: String = "",
    /** "passkey", "totp" or "sms". */
    val kind: String = "",
    val name: String = "",
    val verified: Boolean = false,
    val created: String = "",
    val used: String? = null,
    /** A text code's mobile, as a hint ("•••• ••• 678"). */
    val phone: String? = null,
)

/** Log-in and security: the second steps, the recovery codes left, and whether changes are open (the emailed code entered in the last 15 minutes). */
@Serializable
data class SecurityPage(
    val factors: List<SecurityFactor> = emptyList(),
    val recoveryLeft: Int = 0,
    val admin: Boolean = false,
    val manage: Boolean = false,
    val email: String = "",
) {
    /** The steps that work (one being added isn't one yet). */
    val steps: List<SecurityFactor> get() = factors.filter { it.verified }

    fun has(kind: String): Boolean = steps.any { it.kind == kind }
}

/** A new email: Supabase's sign-in emails links ({ message }); ours emails the new address a code ({ code: true }). */
@Serializable
data class EmailChange(val message: String? = null, val code: Boolean = false)

@Serializable
private class RecoveryCodes(val recoveryCodes: List<String> = emptyList())

@Serializable
private class SentTo(val to: String = "")

// Our own sign-in's calls (the API's Endpoints/AuthEndpoints.Own.cs): each answers 404 while Supabase signs members in.

/** The emailed code again, a text code (where it went comes back), or a passkey's challenge for this login. */
suspend fun TyrebiterApi.checkSend(ticket: String, method: String): CheckSent =
    decode(CheckSent.serializer(), call("POST", "/api/auth/check/send", buildJsonObject { put("ticket", ticket); put("method", method) }))

/** The second step with a code (an app's, a text, an email, or a recovery code): logged in, or a reset carries on (`reset`). */
suspend fun TyrebiterApi.check(ticket: String, method: String, code: String): SessionAnswer =
    session(call("POST", "/api/auth/check", buildJsonObject { put("ticket", ticket); put("method", method); put("code", code) }))

/** The second step with a passkey: what the phone's passkey signed. */
suspend fun TyrebiterApi.checkPasskey(ticket: String, credential: JsonElement): SessionAnswer =
    session(call("POST", "/api/auth/check", buildJsonObject { put("ticket", ticket); put("method", "passkey"); put("credential", credential) }))

/** Logging in with a passkey alone: the challenge first. */
suspend fun TyrebiterApi.passkeyOptions(): PasskeyStart = decode(PasskeyStart.serializer(), call("POST", "/api/auth/passkey/options", JsonObject(emptyMap())))

suspend fun TyrebiterApi.passkeyLogIn(ticket: String, credential: JsonElement): SessionAnswer =
    session(call("POST", "/api/auth/passkey", buildJsonObject { put("ticket", ticket); put("credential", credential) }))

suspend fun TyrebiterApi.security(): SecurityPage = decode(SecurityPage.serializer(), call("GET", "/api/auth/security"))

private suspend fun TyrebiterApi.securityOp(op: String, extra: JsonObjectBuilder.() -> Unit = {}): String =
    call("POST", "/api/auth/security", buildJsonObject { put("op", op); extra() })

/** The code that opens changes for 15 minutes, emailed: what the API said. */
suspend fun TyrebiterApi.securityCode(): String = said(securityOp("code"))

suspend fun TyrebiterApi.securityConfirm(code: String) {
    securityOp("confirm") { put("code", code) }
}

/** Text codes to the checked mobile: the first code sent (where it went comes back). */
suspend fun TyrebiterApi.smsStart(): String = decode(SentTo.serializer(), securityOp("sms-start")).to

/** The text code: text codes added. The first second step comes with ten recovery codes, shown once. */
suspend fun TyrebiterApi.smsVerify(code: String): List<String> = decode(RecoveryCodes.serializer(), securityOp("sms-verify") { put("code", code) }).recoveryCodes

/** A new passkey: the options for the phone to make it. */
suspend fun TyrebiterApi.passkeyAddStart(): PasskeyStart = decode(PasskeyStart.serializer(), securityOp("passkey-start"))

/** The passkey the phone made, kept: recovery codes when it's the first second step. */
suspend fun TyrebiterApi.passkeyAddFinish(ticket: String, credential: JsonElement, name: String): List<String> =
    decode(RecoveryCodes.serializer(), securityOp("passkey-finish") { put("ticket", ticket); put("credential", credential); put("name", name) }).recoveryCodes

suspend fun TyrebiterApi.removeFactor(id: String) {
    securityOp("remove") { put("factorId", id) }
}

/** Ten new recovery codes (the old ones stop working). */
suspend fun TyrebiterApi.newRecoveryCodes(): List<String> = decode(RecoveryCodes.serializer(), securityOp("recovery-new")).recoveryCodes

/** The code sent to a new email address: the email changed. */
suspend fun TyrebiterApi.confirmEmail(code: String): String = said(call("POST", "/api/auth/email/verify", buildJsonObject { put("code", code) }))

/** Log-in and security's lines, as the website's (src/lib/authWords.ts: stepName(), stepLine(), securityDate()). */
object SecurityLines {
    private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
    private val BRISBANE = ZoneId.of("Australia/Brisbane")

    /** "19 December 2026": Brisbane's day, fixed month names (never the phone's). */
    fun date(iso: String?): String {
        val d = Words.instant(iso)?.atZone(BRISBANE) ?: return ""
        return "${d.dayOfMonth} ${MONTHS[d.monthValue - 1]} ${d.year}"
    }

    /** "A passkey: Chrome on Mac", "An authenticator app", "Text message codes: •••• ••• 678". */
    fun name(kind: String, name: String?, phone: String?, labels: Map<String, String>): String {
        val passkey = labels["methodPasskey"].orEmpty()
        val sms = labels["methodSms"].orEmpty()
        return when (kind) {
            "passkey" -> if (!name.isNullOrEmpty() && name != passkey) "$passkey: $name" else passkey
            "totp" -> labels["methodTotp"].orEmpty()
            else -> if (phone != null) "$sms: $phone" else sms
        }
    }

    /** "Added 19 December 2026 · Last used 20 December 2026". */
    fun line(created: String, used: String?, words: Map<String, String>): String {
        val added = MemberWords.fill(words["added"].orEmpty(), mapOf("date" to date(created)))
        return if (used.isNullOrEmpty()) added else "$added · ${MemberWords.fill(words["used"].orEmpty(), mapOf("date" to date(used)))}"
    }
}

/**
 * This phone's key for our own sign-in (sent as X-Device on /api/auth calls): made once and kept sealed on the phone
 * (KeystoreTokenStore.deviceKey()), so a login from a phone the member has used before isn't asked for an emailed code.
 * The API keeps only its hash.
 */
object DeviceKey {
    /** 32 random bytes, as base64url (43 characters). */
    fun make(): String = ByteArray(32).also { SecureRandom().nextBytes(it) }.let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
}
