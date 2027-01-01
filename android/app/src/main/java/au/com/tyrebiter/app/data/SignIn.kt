package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.SecureRandom
import java.time.Instant
import java.time.ZoneId
import java.util.Base64

/**
 * A login's second step, as the API asks for it ({ check: { ticket, methods, to, channel, channels } }): our own sign-in,
 * once a member has added one (a passkey, an authenticator app, codes to their mobile by WhatsApp or text message), or
 * an emailed code for a phone it hasn't seen before.
 */
@Serializable
data class SecondStepCheck(
    val ticket: String = "",
    /** "passkey", "totp", "sms" or "email", then "recovery": the order to offer them in (the one they chose first). */
    val methods: List<String> = emptyList(),
    /** Where a code went ("r•••@gmail.com", "•••• ••• 678"), when one was sent at login. */
    val to: String? = null,
    /** Which way a code to their mobile went ("whatsapp" or "sms"), when one was sent at login. */
    val channel: String? = null,
    /** The ways a code to their mobile can go, theirs first (both while WhatsApp is on, else "sms"). */
    val channels: List<String> = emptyList(),
    /** Why no code went as they logged in, when one should have (whoever sends them isn't answering us). */
    val trouble: String? = null,
) {
    /** The ways this phone can do, in the API's order: a passkey only where the phone has them. */
    fun usable(passkeys: Boolean): List<String> = methods.filter { it != "passkey" || passkeys }

    /** The way the member chose for their codes. */
    val mine: String get() = channels.firstOrNull() ?: "sms"

    /** The other way a code to their mobile can go from [now] (theirs when null), while both are on offer. */
    fun other(now: String?): String? = SecurityLines.other(channels, now)
}

/**
 * A code sent again (where it went, and which way a code to their mobile went), or a passkey's challenge for this login
 * (the options for the phone's prompt).
 */
@Serializable
data class CheckSent(val to: String? = null, val channel: String? = null, val options: JsonObject? = null)

/** The first code of codes being added to their mobile: where it went and which way. */
@Serializable
data class CodeSent(val to: String = "", val channel: String = "sms")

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
    /** A code's mobile, as a hint ("•••• ••• 678"). */
    val phone: String? = null,
    /** Which way a code to their mobile goes: "whatsapp" or "sms". */
    val channel: String? = null,
    /** Whether that's still the checked mobile on their account (null: not a code to their mobile). */
    val current: Boolean? = null,
)

/** Somewhere they're logged in. */
@Serializable
data class SecurityWhere(
    val id: String = "",
    val device: String = "",
    /** The state it's in ("QLD"), or "overseas", when that's known. */
    val place: String? = null,
    val began: String = "",
    val seen: String = "",
    /** This one. */
    val here: Boolean = false,
)

/** Something that's been changed about how they log in, or where their money goes. */
@Serializable
data class SecurityChange(val kind: String = "", val what: String = "", val device: String = "", val place: String? = null, val at: String = "")

/**
 * Log-in and security: the second steps, the step asked for first, the recovery codes left, whether codes can go by WhatsApp,
 * everywhere they're logged in and what's been changed lately (migration 181).
 */
@Serializable
data class SecurityPage(
    val factors: List<SecurityFactor> = emptyList(),
    val recoveryLeft: Int = 0,
    val admin: Boolean = false,
    val email: String = "",
    /** The step asked for first when they log in (their choice, else the strongest they have). */
    val first: String? = null,
    /** Codes can go by WhatsApp here (else only by text message). */
    val whatsApp: Boolean = false,
    val sessions: List<SecurityWhere> = emptyList(),
    val changes: List<SecurityChange> = emptyList(),
) {
    /** The steps that work (one being added isn't one yet). */
    val steps: List<SecurityFactor> get() = factors.filter { it.verified }

    fun has(kind: String): Boolean = steps.any { it.kind == kind }

    /** How many kinds of second step they have: with more than one, they choose which is asked for first. */
    val kinds: Int get() = steps.map { it.kind }.toSet().size
}

/** A new email: Supabase's sign-in emails links ({ message }); ours emails the new address a code ({ code: true }). */
@Serializable
data class EmailChange(val message: String? = null, val code: Boolean = false)

@Serializable
private class RecoveryCodes(val recoveryCodes: List<String> = emptyList())

// Our own sign-in's calls (the API's Endpoints/AuthEndpoints.Own.cs): each answers 404 while Supabase signs members in.

/**
 * The emailed code again, a code to their mobile (the way given, else the last way, else theirs: where and which way it
 * went come back), or a passkey's challenge for this login.
 */
suspend fun TyrebiterApi.checkSend(ticket: String, method: String, channel: String? = null): CheckSent =
    decode(CheckSent.serializer(), call("POST", "/api/auth/check/send", buildJsonObject {
        put("ticket", ticket)
        put("method", method)
        if (channel != null) put("channel", channel)
    }))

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

@Serializable
private class FreshAnswer(val check: SecondStepCheck? = null)

/**
 * Showing it's them again, before something that matters is changed (the API said "fresh"): null when they have in the last quarter of an
 * hour, else the check to make, with a code on its way when that's the first of their ways. check() finishes it.
 */
suspend fun TyrebiterApi.freshCheck(): SecondStepCheck? = decode(FreshAnswer.serializer(), call("POST", "/api/auth/fresh", JsonObject(emptyMap()))).check

suspend fun TyrebiterApi.security(): SecurityPage = decode(SecurityPage.serializer(), call("GET", "/api/auth/security"))

private suspend fun TyrebiterApi.securityOp(op: String, extra: JsonObjectBuilder.() -> Unit = {}): String =
    call("POST", "/api/auth/security", buildJsonObject { put("op", op); extra() })

/** Logged out on one of their devices (that one can do nothing more from this moment), or on every one but this: what the API said. */
suspend fun TyrebiterApi.logOutThere(id: String?): String = said(if (id == null) securityOp("end-rest") else securityOp("end") { put("id", id) })

/**
 * Codes to the checked mobile, by WhatsApp or text message (again: the other way, or their new mobile): the first code
 * sent (where and which way it went come back).
 */
suspend fun TyrebiterApi.smsStart(channel: String): CodeSent = decode(CodeSent.serializer(), securityOp("sms-start") { put("channel", channel) })

/**
 * The code that came, the way it was asked for: codes added, or the ones they had now going this way or to this mobile.
 * The first second step comes with ten recovery codes, shown once.
 */
suspend fun TyrebiterApi.smsVerify(code: String, channel: String): List<String> =
    decode(RecoveryCodes.serializer(), securityOp("sms-verify") { put("code", code); put("channel", channel) }).recoveryCodes

/** The step asked for first when they log in (the reference site's "Set as default authentication method"). */
suspend fun TyrebiterApi.setFirst(kind: String) {
    securityOp("first") { put("kind", kind) }
}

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

    /** "A passkey: Chrome on Mac", "An authenticator app", "A code by WhatsApp: •••• ••• 678". */
    fun name(kind: String, name: String?, phone: String?, labels: Map<String, String>, channel: String? = null): String {
        val passkey = labels["methodPasskey"].orEmpty()
        val sms = labels[if (channel == "whatsapp") "methodWhatsApp" else "methodSms"].orEmpty()
        return when (kind) {
            "passkey" -> if (!name.isNullOrEmpty() && name != passkey) "$passkey: $name" else passkey
            "totp" -> labels["methodTotp"].orEmpty()
            else -> if (phone != null) "$sms: $phone" else sms
        }
    }

    /** The other way a code to their mobile can go from [now] (the first when null), when both are on offer (otherChannel()). */
    fun other(channels: List<String>, now: String?): String? {
        val here = now ?: channels.firstOrNull()
        return channels.firstOrNull { it != here }
    }

    /** "Added 19 December 2026 · Last used 20 December 2026". */
    fun line(created: String, used: String?, words: Map<String, String>): String {
        val added = MemberWords.fill(words["added"].orEmpty(), mapOf("date" to date(created)))
        return if (used.isNullOrEmpty()) added else "$added · ${MemberWords.fill(words["used"].orEmpty(), mapOf("date" to date(used)))}"
    }

    /** " on Chrome on Mac, in Queensland": where something was done, and nothing we can't say (doneWhere()). */
    private fun whereDone(device: String?, place: String?, places: Map<String, String>): String {
        val on = if (!device.isNullOrEmpty() && device != "a new device") " on $device" else ""
        val at = if (place == "overseas") "outside Australia" else places[place.orEmpty()]?.let { "in $it" }.orEmpty()
        return if (at.isEmpty()) on else "$on${if (on.isEmpty()) "" else ","} $at"
    }

    /** "Second step added: A passkey" (changeTitle()). */
    fun changeTitle(kind: String, what: String, changes: Map<String, String>): String =
        MemberWords.fill(changes[kind] ?: changes["software"].orEmpty(), mapOf("what" to what))

    /** "Yesterday, 4:05 pm on Chrome on Mac, in Queensland", on the reader's own clock (changeLine()). */
    fun changeLine(at: String, device: String?, place: String?, places: Map<String, String>, zone: ZoneId, now: Instant): String =
        BuyLines.whenOn(at, zone, now) + whereDone(device, place, places)

    /** "Chrome on Mac", "The Tyrebiter app on Android" (sessionName()). */
    fun sessionName(device: String?, words: Map<String, String>): String =
        if (device.isNullOrEmpty() || device == "a new device") words["unknownDevice"].orEmpty() else device.replaceFirstChar(Char::uppercaseChar)

    /** "In Queensland · Last used 5:03 pm · Logged in 22 December 2026" (sessionLine()). */
    fun sessionLine(began: String, seen: String, place: String?, places: Map<String, String>, words: Map<String, String>, zone: ZoneId, now: Instant): String {
        val last = BuyLines.whenOn(seen, zone, now).replaceFirstChar(Char::lowercaseChar)
        return listOf(
            whereDone(null, place, places).trim().replaceFirstChar(Char::uppercaseChar),
            MemberWords.fill(words["seen"].orEmpty(), mapOf("date" to last)),
            MemberWords.fill(words["began"].orEmpty(), mapOf("date" to date(began))),
        ).filter { it.isNotEmpty() }.joinToString(" · ")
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
