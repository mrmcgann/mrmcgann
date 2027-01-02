package au.com.tyrebiter.app.ui

import android.app.Activity
import android.content.ClipData
import android.content.ClipDescription
import android.os.Build
import android.os.PersistableBundle
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CreateCredentialResponse
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.CodeSent
import au.com.tyrebiter.app.data.SecondStepCheck
import au.com.tyrebiter.app.data.SecurityFactor
import au.com.tyrebiter.app.data.SecurityLines
import au.com.tyrebiter.app.data.SecurityPage
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.check
import au.com.tyrebiter.app.data.checkPasskey
import au.com.tyrebiter.app.data.checkSend
import au.com.tyrebiter.app.data.logOutThere
import au.com.tyrebiter.app.data.newRecoveryCodes
import au.com.tyrebiter.app.data.passkeyAddFinish
import au.com.tyrebiter.app.data.passkeyAddStart
import au.com.tyrebiter.app.data.removeFactor
import au.com.tyrebiter.app.data.security
import au.com.tyrebiter.app.data.setFirst
import au.com.tyrebiter.app.data.smsStart
import au.com.tyrebiter.app.data.smsVerify
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * This phone's passkeys, through Android's Credential Manager (Google Password Manager, or the member's own): it takes
 * the API's options as they are (WebAuthn's JSON) and gives the passkey's answer the same way, so nothing is converted.
 * The website's domain is the relying party, shared with the app by its assetlinks.json (get_login_creds); the API
 * knows the app's own origin from its signing certificate.
 */
class Passkeys(private val activity: Activity) {
    private val manager = CredentialManager.create(activity)

    /** The member's passkey signs the API's challenge (their fingerprint, face or screen lock). */
    suspend fun sign(options: JsonObject): JsonElement {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) throw PasskeyFailed()
        val answer = try {
            manager.getCredential(activity, GetCredentialRequest(listOf(GetPublicKeyCredentialOption(options.toString()))))
        } catch (_: NoCredentialException) {
            // no passkey for Tyrebiter on this phone (or its password manager): the member's told it didn't work
            throw PasskeyFailed()
        }
        val passkey = answer.credential as? PublicKeyCredential ?: throw PasskeyFailed()
        return TyrebiterApi.json.parseToJsonElement(passkey.authenticationResponseJson)
    }

    /** A new passkey for this member, made and kept by the phone's password manager. */
    suspend fun create(options: JsonObject): JsonElement {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) throw PasskeyFailed()
        val made: CreateCredentialResponse = manager.createCredential(activity, CreatePublicKeyCredentialRequest(options.toString()))
        val passkey = made as? CreatePublicKeyCredentialResponse ?: throw PasskeyFailed()
        return TyrebiterApi.json.parseToJsonElement(passkey.registrationResponseJson)
    }

    class PasskeyFailed : Exception()

    companion object {
        /** Passkeys need Android 9 or later. */
        val works: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P

        /** The prompt was closed, or no passkey was chosen: nothing to say. */
        fun cancelled(e: Throwable): Boolean = e is GetCredentialCancellationException || e is CreateCredentialCancellationException
    }
}

/** The phone's passkeys for this screen, or none where it can't have them (and in the screenshots). */
@Composable
fun rememberPasskeys(): Passkeys? {
    val activity = LocalActivity.current
    return remember(activity) { activity?.takeIf { Passkeys.works }?.let(::Passkeys) }
}

/**
 * A login's second step (the website's SecondStep): after the password, or a forgotten password's code, the first way
 * the API offers that this phone can do (a passkey, the authenticator app's code, a code to their mobile by WhatsApp or
 * text message with the other way a tap away, an emailed code for a new phone); "Use another way" lists the rest, and
 * picking one starts it (the passkey's prompt, a code sent). `done` says
 * whether it was a forgotten password's (a new password next); `restart` goes back to the start with the API's words. `bare`: inside
 * the check before something that matters (FreshCheck), which has the heading, so the words are about carrying on.
 */
@Composable
fun SecondStep(check: SecondStepCheck, shared: Shared, done: (reset: Boolean) -> Unit, restart: (String) -> Unit, bare: Boolean = false) {
    val member = LocalMember.current
    val api = member.api
    val w = shared.words
    val passkeys = rememberPasskeys()
    val scope = rememberCoroutineScope()
    val usable = check.usable(passkeys != null)
    var chosen by remember(check.ticket) { mutableStateOf<String?>(null) }
    var sentTo by remember(check.ticket) { mutableStateOf<String?>(null) }
    // which way a code to their mobile went, once one has
    var sentBy by remember(check.ticket) { mutableStateOf<String?>(null) }
    var code by remember(check.ticket) { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf(false) }
    val method = chosen ?: usable.firstOrNull() ?: "email"
    val others = usable.filter { it != method }
    // where the code went: a new one's, else the API's when it sent one for this way at login
    val to = sentTo ?: check.to.takeIf { method == check.methods.firstOrNull() }
    // which way a code to their mobile went: a new one's, else the API's when it sent one at login
    val by = sentBy ?: check.channel.takeIf { method == check.methods.firstOrNull() }
    // the other way a code to their mobile can go, while both are on offer
    val other = check.other(by)
    val whatsApp = check.mine == "whatsapp"
    // no code went as they logged in, and why: said until one has gone or they've picked another way, which is there to pick
    val trouble = check.trouble.takeIf { chosen == null && to == null }

    fun fail(x: Throwable) {
        if (x is ApiFailure && x.code == "check_expired") restart(x.message.orEmpty()) else error = member.words(x)
    }

    fun run(work: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                if (Passkeys.cancelled(x)) return@launch
                if (x is Passkeys.PasskeyFailed || (x !is ApiFailure && method == "passkey")) error = w.auth("passkeyFailed") else fail(x)
            } finally {
                busy = false
            }
        }
    }

    // the emailed code again, or a code to their mobile: the way given (the other way), else the way the last one went, else theirs
    fun send(channel: String? = null) {
        val again = method == "email" || (to != null && channel == null)
        val way = if (method == "sms") channel ?: by else null
        notice = null
        run {
            val sent = api.checkSend(check.ticket, method, way)
            sent.to?.let { sentTo = it }
            (sent.channel ?: way)?.let { sentBy = it }
            if (again) notice = w.auth("newCode")
        }
    }

    fun usePasskey() {
        val p = passkeys ?: return
        run {
            val options = api.checkSend(check.ticket, "passkey").options ?: throw Passkeys.PasskeyFailed()
            done(api.checkPasskey(check.ticket, p.sign(options)).reset)
        }
    }

    fun submit() {
        val typed = if (method == "recovery") code.trim().lowercase() else code.filter(Char::isDigit)
        val ok = if (method == "recovery") typed.count(Char::isLetterOrDigit) == 10 else typed.length == 6
        if (!ok) {
            error = w.auth(if (method == "recovery") "recoveryEnter" else if (method == "totp") "totpEnter" else "sixDigits")
            return
        }
        run { done(api.check(check.ticket, method, typed).reset) }
    }

    fun pick(m: String) {
        chosen = m
        sentTo = null
        sentBy = null
        code = ""
        choosing = false
        error = null
        notice = null
        if (m == "passkey") usePasskey()
        if (m == "sms") send()
    }

    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        if (!bare) Text("${w.label("checkTitle")}.", style = T.d2.copy(letterSpacing = (-1.2).sp), modifier = Modifier.semantics { heading() })
        when {
            method == "passkey" -> {
                Text(w.auth(if (bare) "freshPasskeyAsk" else "checkPasskeyAsk"), style = T.muted)
                PillButton(w.label(if (busy) "checking" else "checkPasskey"), ::usePasskey, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
            }
            method == "sms" && to == null -> {
                Text(w.auth(if (whatsApp) "checkWhatsAppAsk" else "checkSmsAsk"), style = T.muted)
                PillButton(w.label(if (whatsApp) "checkWhatsAppSend" else "checkSmsSend"), { send() }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
            }
            else -> {
                val prompt = when (method) {
                    "email" -> w.auth(if (bare) "freshEmail" else "checkEmail", mapOf("to" to to.orEmpty()))
                    "sms" -> w.auth(if (by == "whatsapp") (if (bare) "freshWhatsApp" else "checkWhatsApp") else if (bare) "freshSms" else "checkSms", mapOf("to" to to.orEmpty()))
                    "recovery" -> w.auth("recoveryEnter")
                    else -> w.auth("checkTotp")
                }
                Text(prompt, style = T.muted)
                if (method == "recovery") {
                    Field(w.label("recoveryCode"), code, { code = it }, kind = FieldKind.Email, placeholder = "xxxxx-xxxxx")
                } else {
                    Field(w.label("code"), code, { code = it }, kind = FieldKind.Code, placeholder = "••••••")
                }
                PillButton(w.label(if (busy) "checking" else "continue"), ::submit, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
            }
        }
        (error ?: trouble)?.let { Notice(it) }
        notice?.let { Notice(it, ok = true) }
        if (method == "email" || (method == "sms" && to != null)) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { TextLink(w.label("sendCode"), { send() }) }
        }
        if (method == "sms" && other != null) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                TextLink(w.label(if (other == "whatsapp") "sendWhatsAppInstead" else "sendSmsInstead"), { if (!busy) send(other) })
            }
        }
        if (others.isNotEmpty()) {
            if (choosing || trouble != null) {
                others.forEach { m ->
                    val way = when (m) {
                        "passkey" -> "checkPasskey"
                        "totp" -> "checkApp"
                        "sms" -> if (whatsApp) "checkWhatsAppSend" else "checkSmsSend"
                        else -> "checkRecovery"
                    }
                    PillButton(w.label(way), { pick(m) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
                }
            } else {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { TextLink(w.label("checkOther"), { choosing = true }, colour = C.muted) }
            }
        }
    }
}

/** What Log-in and security is doing: adding (or moving) codes to their mobile (where and which way they went), showing new recovery codes
 *  once, or what the last log-out said. */
data class SecurityState(
    val smsTo: CodeSent? = null,
    val codes: List<String>? = null,
    val copied: Boolean = false,
    val said: String? = null,
)

/**
 * Log-in and security (the website's /account/security), the reference site's way: the second steps a member has, which is asked
 * for first, and their recovery codes; then everywhere they're logged in, each theirs to log out, and what's been changed
 * lately. Changing anything needs them to show it's them first, asked for as it's needed (FreshCheck); the first step added
 * comes with ten recovery codes, shown once; every change to how they log in is emailed to them. A passkey and codes to their
 * mobile (by WhatsApp or text message, moved to the other way or a new mobile) are added here; an authenticator app on the
 * website, where its QR code can be scanned.
 */
@Composable
fun SecurityScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val api = member.api
    val w = shared.words
    val passkeys = rememberPasskeys()
    val scope = rememberCoroutineScope()
    var page by remember { mutableStateOf<SecurityPage?>(null) }
    var state by remember { mutableStateOf(SecurityState()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            page = api.security()
        } catch (c: CancellationException) {
            throw c
        } catch (f: ApiFailure) {
            // our own sign-in isn't on yet: there's nothing to change here
            if (f.status == 404) nav.back() else error = member.words(f)
        } catch (x: Exception) {
            error = member.words(x)
        }
    }
    LaunchedEffect(Unit) { load() }

    /** One change: the page read again after it, or the API's refusal in its words. */
    fun act(work: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            try {
                work()
                load()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                if (!Passkeys.cancelled(x)) error = if (x is ApiFailure) member.words(x) else w.auth("passkeyFailed")
            } finally {
                busy = false
            }
        }
    }

    val actions = SecurityActions(
        logOut = { id ->
            state = state.copy(said = null)
            act { state = state.copy(said = api.logOutThere(id)) }
        },
        addPasskey = passkeys?.let { p ->
            {
                act {
                    val start = api.passkeyAddStart()
                    // named for the phone that made it ("Pixel 9"), as the website names one for its browser
                    val fresh = api.passkeyAddFinish(start.ticket, p.create(start.options), Build.MODEL.orEmpty())
                    if (fresh.isNotEmpty()) state = state.copy(codes = fresh)
                }
            }
        },
        addTexts = { channel -> act { state = state.copy(smsTo = api.smsStart(channel)) } },
        verifyTexts = { code ->
            val digits = code.filter(Char::isDigit)
            val way = state.smsTo?.channel
            if (digits.length != 6 || way == null) error = w.auth("sixDigits") else act {
                val fresh = api.smsVerify(digits, way)
                state = state.copy(smsTo = null, codes = fresh.ifEmpty { null })
            }
        },
        makeFirst = { f -> act { api.setFirst(f.kind) } },
        cancelTexts = { state = state.copy(smsTo = null) },
        remove = { f -> act { api.removeFactor(f.id) } },
        newCodes = { act { state = state.copy(codes = api.newRecoveryCodes()) } },
        codesSaved = { state = state.copy(codes = null, copied = false) },
        copied = { state = state.copy(copied = true) },
        website = { nav.web("/account/security") },
    )

    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.security("title"), nav)
        SecurityContent(page, state, shared, busy, error, actions)
    }
}

/** What Log-in and security's buttons do (the screen's own calls; nothing in the screenshots). */
data class SecurityActions(
    /** Logged out on one of their devices, or (null) on every one but this. */
    val logOut: (String?) -> Unit = {},
    /** Null where the phone can't make passkeys. */
    val addPasskey: (() -> Unit)? = null,
    /** Codes to their checked mobile, the way given ("whatsapp" or "sms"); again to move them to the other way or a new mobile. */
    val addTexts: (String) -> Unit = {},
    val verifyTexts: (String) -> Unit = {},
    /** The step asked for first when they log in. */
    val makeFirst: (SecurityFactor) -> Unit = {},
    val cancelTexts: () -> Unit = {},
    val remove: (SecurityFactor) -> Unit = {},
    val newCodes: () -> Unit = {},
    val codesSaved: () -> Unit = {},
    val copied: () -> Unit = {},
    val website: () -> Unit = {},
)

/** Log-in and security as it's drawn: the steps, the recovery codes, what can be added, where they're logged in and what's changed lately. */
@Composable
fun SecurityContent(page: SecurityPage?, state: SecurityState, shared: Shared, busy: Boolean, error: String?, actions: SecurityActions) {
    val w = shared.words
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var smsCode by remember { mutableStateOf("") }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        ScreenHead(w.security("heading"), w.security("lede"))
        if (page == null) {
            if (error == null) Loading()
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(w.security("stepsHeading"), style = T.title)
                if (page.steps.isEmpty()) Text(w.security("none"), style = T.muted)
                page.steps.forEach { f ->
                    Panel {
                        Text(SecurityLines.name(f.kind, f.name, f.phone, w.authLabels, f.channel), style = T.strong)
                        Text(SecurityLines.line(f.created, f.used, w.loginSecurity), style = T.small)
                        if (page.kinds > 1 && f.kind == page.first) Text(w.security("first"), style = T.label)
                        if (f.kind == "sms" && f.current == false) Text(w.security("notCurrent"), style = T.small.copy(color = C.badInk))
                        if (page.kinds > 1 && f.kind != page.first) TextLink(w.security("makeFirst"), { if (!busy) actions.makeFirst(f) })
                        if (f.kind == "sms" && f.current == false) {
                            TextLink(w.security("useNewMobile"), { if (!busy) actions.addTexts(f.channel ?: "sms") })
                        } else if (f.kind == "sms" && page.whatsApp) {
                            val whatsApp = f.channel == "whatsapp"
                            TextLink(w.security(if (whatsApp) "toSms" else "toWhatsApp"), { if (!busy) actions.addTexts(if (whatsApp) "sms" else "whatsapp") })
                        }
                        TextLink(w.security("remove"), { if (!busy) actions.remove(f) }, colour = C.badInk)
                    }
                }
            }
            val codes = state.codes
            if (codes != null) {
                Panel {
                    Text(w.security("recoveryShow"), style = T.title)
                    Text(w.security("recoveryKeep"), style = T.muted)
                    codes.chunked(2).forEach { pair ->
                        Row(Modifier.fillMaxWidth()) {
                            pair.forEach { Text(it, style = T.body.copy(fontFamily = FontFamily.Monospace), modifier = Modifier.weight(1f)) }
                            if (pair.size == 1) Box(Modifier.weight(1f))
                        }
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        PillButton(w.security(if (state.copied) "copied" else "copy"), {
                            scope.launch {
                                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(w.security("recoveryHeading"), codes.joinToString("\n")).kept()))
                                actions.copied()
                            }
                        }, kind = ButtonKind.Soft)
                        PillButton(w.security("recoveryDone"), actions.codesSaved, kind = ButtonKind.Dark)
                    }
                }
            } else if (page.steps.isNotEmpty()) {
                Panel(fill = C.panel) {
                    Text(w.security("recoveryHeading"), style = T.title)
                    Text(w.security("recoveryLeft", mapOf("n" to page.recoveryLeft.toString())), style = T.muted)
                    PillButton(w.security("recoveryNew"), actions.newCodes, kind = ButtonKind.White, enabled = !busy)
                }
            }
            if (codes == null) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(w.security("addHeading"), style = T.title)
                    val smsTo = state.smsTo
                    if (smsTo != null) {
                        val byWhatsApp = smsTo.channel == "whatsapp"
                        Panel(fill = C.panel) {
                            Text(w.security(if (byWhatsApp) "whatsAppSent" else "smsSent", mapOf("to" to smsTo.to)), style = T.muted.copy(color = C.ink))
                            Field(w.label("code"), smsCode, { smsCode = it }, kind = FieldKind.Code, placeholder = "••••••")
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                PillButton(w.label(if (busy) "checking" else "continue"), { actions.verifyTexts(smsCode) }, enabled = !busy)
                                PillButton(w.label("back"), actions.cancelTexts, kind = ButtonKind.White)
                            }
                            // no WhatsApp: the same code by text message (or back the other way)
                            if (page.whatsApp) {
                                TextLink(w.label(if (byWhatsApp) "sendSmsInstead" else "sendWhatsAppInstead"), { if (!busy) actions.addTexts(if (byWhatsApp) "sms" else "whatsapp") })
                            }
                        }
                    } else {
                        actions.addPasskey?.let { add -> AddOption(w.security("addPasskey"), w.security("passkeyNote"), w.security("addPasskey"), busy, add) }
                        if (!page.has("sms")) {
                            if (page.whatsApp) {
                                Panel(fill = C.panel) {
                                    Text(w.security("addSms"), style = T.strong)
                                    Text(w.security("phoneNote"), style = T.small)
                                    Text(w.security("whatsAppOptIn"), style = T.small)
                                    PillButton(w.security("addWhatsApp"), { actions.addTexts("whatsapp") }, kind = ButtonKind.Dark, enabled = !busy, height = 44.dp)
                                    PillButton(w.security("addText"), { actions.addTexts("sms") }, kind = ButtonKind.White, enabled = !busy, height = 44.dp)
                                }
                            } else {
                                AddOption(w.security("addSms"), w.security("smsNote"), w.security("addSms"), busy, { actions.addTexts("sms") })
                            }
                        }
                        if (!page.has("totp")) AddOption(w.security("addTotp"), w.security("totpApp"), w.security("totpOpen"), busy, actions.website, ButtonKind.White)
                    }
                }
            }
        }
        error?.let { Notice(it) }
        if (page != null) {
            WhereThey(page, state.said, shared, busy, actions.logOut)
            Changed(page, shared)
        }
    }
}

/** Everywhere they're logged in, as the API gives them, and each but this one theirs to log out. */
@Composable
private fun WhereThey(page: SecurityPage, said: String?, shared: Shared, busy: Boolean, logOut: (String?) -> Unit) {
    if (page.sessions.isEmpty()) return
    val w = shared.words
    val zone = LocalZone.current
    val now = LocalNow.current()
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(w.security("whereHeading"), style = T.title, modifier = Modifier.semantics { heading() })
        Text(w.security("whereLede"), style = T.muted)
        page.sessions.forEach { s ->
            val name = SecurityLines.sessionName(s.device, w.loginSecurity)
            Panel {
                Text(name, style = T.strong)
                Text(SecurityLines.sessionLine(s.began, s.seen, s.place, w.statePlaces, w.loginSecurity, zone, now), style = T.small)
                if (s.here) Text(w.security("here"), style = T.label)
                else TextLink(w.security("logOut"), { if (!busy) logOut(s.id) }, Modifier.semantics { contentDescription = "${w.security("logOut")}, $name" }, colour = C.badInk)
            }
        }
        if (page.sessions.any { !it.here }) PillButton(w.security("logOutRest"), { logOut(null) }, kind = ButtonKind.Soft, enabled = !busy)
        said?.let { Notice(it, ok = true) }
    }
}

@Composable
private fun Changed(page: SecurityPage, shared: Shared) {
    if (page.changes.isEmpty()) return
    val w = shared.words
    val zone = LocalZone.current
    val now = LocalNow.current()
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(w.security("changesHeading"), style = T.title, modifier = Modifier.semantics { heading() })
        Text(w.security("changesLede"), style = T.muted)
        Panel {
            page.changes.forEach { c ->
                Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(SecurityLines.changeTitle(c.kind, c.what, w.accountChanges), style = T.strong)
                    Text(SecurityLines.changeLine(c.at, c.device, c.place, w.statePlaces, zone, now), style = T.small)
                }
            }
        }
    }
}

@Composable
private fun AddOption(title: String, note: String, button: String, busy: Boolean, onClick: () -> Unit, kind: ButtonKind = ButtonKind.Dark) {
    Panel(fill = C.panel) {
        Text(title, style = T.strong)
        Text(note, style = T.small)
        PillButton(button, onClick, kind = kind, enabled = !busy, height = 44.dp)
    }
}

/** Something copied that nobody else should see: the device doesn't show what it says as it's copied. */
private fun ClipData.kept(): ClipData = apply {
    if (Build.VERSION.SDK_INT >= 33) description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
}
