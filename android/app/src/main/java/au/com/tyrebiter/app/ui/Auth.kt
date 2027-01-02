package au.com.tyrebiter.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Birthday
import au.com.tyrebiter.app.data.Details
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.MembershipKind
import au.com.tyrebiter.app.data.MembershipWords
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.SecondStepCheck
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SharedWords
import au.com.tyrebiter.app.data.passkeyLogIn
import au.com.tyrebiter.app.data.passkeyOptions
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** A screen's heading beside its form: the plain words, then the words in the serif. */
fun SharedWords.side(key: String): Pair<String, String> = join.side[key].orEmpty().let { (it.getOrNull(0) ?: "") to (it.getOrNull(1) ?: "") }

/** Is this an email address, by the website's own pattern? */
fun SharedWords.isEmail(s: String): Boolean = Regex(emailPattern).containsMatchIn(s)

/**
 * Signing in, joining and a forgotten password, over whatever's on screen, each leading to the others. `done` closes it
 * (and goes on to wherever they were going): joined, or signed in.
 */
@Composable
fun AuthFlow(start: Route, shared: Shared, nav: Nav, close: () -> Unit, done: (joined: Boolean) -> Unit) {
    var screen by rememberSaveable(start.key, stateSaver = RouteSaver) { mutableStateOf(start) }
    var email by rememberSaveable { mutableStateOf("") }
    var confirming by rememberSaveable { mutableStateOf(false) }
    BackHandler(onBack = close)
    Pane(start.spread, Modifier.fillMaxSize().background(C.bg).systemBarsPadding().displayCutoutPadding().imePadding()) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = Shape.gutter - 8.dp, vertical = 6.dp), horizontalArrangement = Arrangement.End) {
                TextLink("Close", close, colour = C.ink)
            }
            when (val s = screen) {
                Route.Forgot -> ForgotForm(shared, email, { email = it }, { screen = it }) { done(false) }
                is Route.Join -> JoinFlow(s.step, shared, nav, email, { email = it }, confirming, { confirming = it }, { screen = Route.SignIn }) { done(true) }
                else -> SignInForm(shared, email, { email = it }, { next, confirm -> confirming = confirm; screen = next }) { done(false) }
            }
        }
    }
}

/** Routes kept as their keys (the phone turning keeps the flow where it was). */
val RouteSaver = androidx.compose.runtime.saveable.Saver<Route, String>(save = { it.key }, restore = { Route.from(it) })

/** The heading beside a form: "Welcome" and, in the serif, "back." */
@Composable
fun SideHeading(words: Pair<String, String>) {
    Text(
        buildAnnotatedString {
            append(words.first + " ")
            withStyle(SpanStyle(fontFamily = Fraunces, fontStyle = T.serif.fontStyle, fontWeight = T.serif.fontWeight, fontSize = 38.sp, color = C.blue)) { append(words.second) }
        },
        style = T.d2.copy(letterSpacing = (-1.2).sp),
        modifier = Modifier.semantics { heading() },
    )
}

/** The layout every form here shares: a column that scrolls, the gutter around it. */
@Composable
private fun FormColumn(content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter).padding(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp), content = content,
    )
}

/** A step's heading. */
@Composable
private fun StepTitle(text: String) = Text(text, style = T.d2.copy(letterSpacing = (-1.2).sp), modifier = Modifier.semantics { heading() })

/**
 * Signing in: email and password. An account whose email isn't confirmed yet goes to the code we emailed. With our own
 * sign-in a second step can come next (`SecondStep`), and a passkey can log them in on its own.
 */
@Composable
fun SignInForm(shared: Shared, email: String, setEmail: (String) -> Unit, go: (Route, Boolean) -> Unit, done: () -> Unit) {
    val member = LocalMember.current
    val w = shared.words
    val scope = rememberCoroutineScope()
    val passkeys = rememberPasskeys()
    var password by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    /** The second step the API asked for, once the password was right. */
    var check by remember { mutableStateOf<SecondStepCheck?>(null) }
    /** Our own sign-in is on (/api/me's config): "Log in with a passkey" is offered. */
    var ownSignIn by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { ownSignIn = runCatching { member.api.me().config?.ownSignIn == true }.getOrDefault(false) }

    fun loggedIn() {
        scope.launch {
            error = null
            member.signedInNow()
            done()
        }
    }

    check?.let { c ->
        FormColumn {
            SecondStep(c, shared, done = { loggedIn() }, restart = { words ->
                check = null
                error = words
            })
        }
        return
    }
    FormColumn {
        SideHeading(w.side("signin"))
        Field("Email", email, setEmail, kind = FieldKind.Email)
        Field("Password", password, { password = it }, kind = FieldKind.Password)
        TextLink("Forgot your password?", { go(Route.Forgot, false) })
        error?.let { Notice(it) }
        PillButton(shared.words.header[if (busy) "loggingIn" else "logIn"].orEmpty(), {
            val e = email.trim()
            if (e.isEmpty() || password.isEmpty()) {
                error = w.auth("enterBoth")
                return@PillButton
            }
            busy = true
            scope.launch {
                try {
                    val answer = member.api.signIn(e, password)
                    error = null
                    if (answer.check != null) {
                        check = answer.check
                    } else {
                        member.signedInNow()
                        done()
                    }
                } catch (c: CancellationException) {
                    throw c
                } catch (f: ApiFailure) {
                    if (f.code == "confirm_email") {
                        setEmail(e)
                        go(Route.Join(1), true)
                    } else {
                        error = member.words(f)
                    }
                } catch (x: Exception) {
                    error = member.words(x)
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
        if (ownSignIn && passkeys != null) {
            PillButton(w.label("passkeyLogin"), {
                busy = true
                error = null
                scope.launch {
                    try {
                        val start = member.api.passkeyOptions()
                        member.api.passkeyLogIn(start.ticket, passkeys.sign(start.options))
                        member.signedInNow()
                        done()
                    } catch (c: CancellationException) {
                        throw c
                    } catch (f: ApiFailure) {
                        error = member.words(f)
                    } catch (x: Exception) {
                        if (!Passkeys.cancelled(x)) error = w.auth("passkeyFailed")
                    } finally {
                        busy = false
                    }
                }
            }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("New to Tyrebiter?", style = T.muted)
            TextLink("${shared.words.header["signUp"].orEmpty()} ›", { go(Route.Join(1), false) })
        }
        Text(w.join.note, style = T.small)
    }
}

/**
 * Joining, the reference site's way: an account (and the code we email), the member's details, their mobile (a code by SMS),
 * then authentication by a top-up, which can wait. Each step is the API's; My Tyrebiter's "Finish" comes back to one.
 */
@Composable
fun JoinFlow(
    start: Int, shared: Shared, nav: Nav, email: String, setEmail: (String) -> Unit, confirmingAtStart: Boolean, setConfirming: (Boolean) -> Unit,
    toSignIn: () -> Unit, done: () -> Unit,
) {
    val member = LocalMember.current
    val api = member.api
    val w = shared.words
    val scope = rememberCoroutineScope()
    /** 1 the account, 2 details, 3 the mobile, 4 the top-up, 5 ready. */
    var step by rememberSaveable { mutableIntStateOf(start) }
    var confirming by rememberSaveable { mutableStateOf(confirmingAtStart) }
    var password by rememberSaveable { mutableStateOf("") }
    var creator by rememberSaveable { mutableStateOf("") }
    var terms by rememberSaveable { mutableStateOf(false) }
    var code by rememberSaveable { mutableStateOf("") }
    var details by remember { mutableStateOf(Details()) }
    var errors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var started by rememberSaveable { mutableStateOf(false) }
    /** Joining as a business (the first step's choice, migration 87), kept for the details. */
    var asBusiness by rememberSaveable { mutableStateOf(false) }

    fun setConfirm(on: Boolean) {
        confirming = on
        setConfirming(on)
    }

    /** One of the API's steps: busy while it runs, the API's words for a field when it refuses. */
    fun run(field: String, work: suspend () -> Unit) {
        busy = true
        scope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (f: ApiFailure) {
                errors = f.fields.ifEmpty { mapOf(field to member.words(f)) }
            } catch (x: Exception) {
                errors = mapOf(field to member.words(x))
            } finally {
                busy = false
            }
        }
    }

    suspend fun sendCode(silent: Boolean) {
        try {
            api.sendMobileCode()
            if (!silent) notice = w.auth("newCode")
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            errors = mapOf("code" to member.words(x))
        }
    }

    LaunchedEffect(Unit) {
        if (started) return@LaunchedEffect
        started = true
        // signed in already: the first step left to do
        if (member.signedIn) {
            val me = member.load() ?: return@LaunchedEffect
            details = Details.of(me.profile).let { if (asBusiness) it.copy(business = true) else it }
            if (step <= 1 || step !in me.missing) step = me.missing.firstOrNull() ?: 5
            if (step == 3) sendCode(silent = true)
        }
    }

    FormColumn {
        if (step <= 4) StepDots(step)
        when {
            step == 1 && !confirming -> {
                StepTitle(w.join.accountTitle)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Free to sign up. Already have an account?", style = T.muted, modifier = Modifier.weight(1f, fill = false))
                    TextLink("${shared.words.header["logIn"].orEmpty()} ›", toSignIn)
                }
                MembershipChoice(w.account.membership.kinds, asBusiness) { asBusiness = it }
                Field("Email", email, setEmail, error = errors["email"], kind = FieldKind.Email)
                Field("Password", password, { password = it }, error = errors["password"], hint = "At least ${w.passwordMin} characters.", kind = FieldKind.NewPassword)
                Field("Creator code (optional)", creator, { creator = it }, error = errors["creator"], kind = FieldKind.Email, placeholder = "If a creator gave you one")
                TickBox(terms, { terms = it }) { AgreeText(shared, nav) }
                errors["terms"]?.let { Text(it, style = T.small.copy(color = C.badInk)) }
                PillButton(if (busy) "Creating…" else "Continue", {
                    val e = email.trim()
                    val problems = buildMap {
                        if (!w.isEmail(e)) put("email", w.auth("badEmail"))
                        if (password.length < w.passwordMin) put("password", w.auth("shortPassword"))
                        if (!terms) put("terms", w.auth("terms"))
                    }
                    errors = problems
                    if (problems.isNotEmpty()) return@PillButton
                    run("email") {
                        val a = api.join(e, password, creator.trim(), true)
                        setEmail(e)
                        if (a.session != null) {
                            member.signedInNow()
                            details = details.copy(business = asBusiness)
                            step = 2
                        } else {
                            notice = null
                            code = ""
                            setConfirm(true)
                        }
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
                w.join.perks.forEach { perk ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Glyph(Ico.Check, size = 16.dp, color = C.blue)
                        Text(perk, style = T.small.copy(color = C.ink2))
                    }
                }
            }
            step == 1 -> {
                StepTitle(w.join.emailTitle)
                Text(MemberWords.fill(w.join.emailSub, mapOf("email" to email)), style = T.muted)
                Field("Email code", code, { code = it }, error = errors["emailcode"], kind = FieldKind.Code, placeholder = "••••••")
                notice?.let { Notice(it, ok = true) }
                PillButton(if (busy) "Checking…" else "Verify email", {
                    val digits = code.filter(Char::isDigit)
                    if (digits.length != 6) {
                        errors = mapOf("emailcode" to w.auth("sixDigits"))
                        return@PillButton
                    }
                    run("emailcode") {
                        api.joinCode(email, digits)
                        errors = emptyMap()
                        setConfirm(false)
                        member.signedInNow()
                        details = Details.of(member.profile).let { if (asBusiness) it.copy(business = true) else it }
                        step = member.me?.missing?.firstOrNull() ?: 5
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextLink("Send a new code", {
                        scope.launch {
                            notice = try {
                                api.joinResend(email).ifEmpty { w.auth("newCode") }
                            } catch (c: CancellationException) {
                                throw c
                            } catch (x: Exception) {
                                member.words(x)
                            }
                        }
                    })
                }
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextLink("Use a different email", { setConfirm(false); notice = null }, colour = C.muted)
                }
            }
            step == 2 -> {
                StepTitle(w.join.detailsTitle)
                Text(w.join.detailsSub, style = T.muted)
                DetailsFields(details, { details = it }, errors, shared, member.profile)
                val ms = w.account.membership
                if (details.business) {
                    BusinessFields(ms, details, { details = it }, errors)
                    if (member.profile?.isBusiness != true) {
                        Text(ms.forGood, style = T.small)
                        TextLink(ms.personalInstead, { details = details.copy(business = false); asBusiness = false })
                    }
                } else if (member.profile?.detailsDone != true) {
                    TextLink(ms.businessInstead, { details = details.copy(business = true); asBusiness = true })
                }
                Text(w.join.intent, style = T.label)
                ChipRow(w.join.intents.map { it.id to it.label }, details.intent, colour = C.sun) { details = details.copy(intent = it) }
                errors["form"]?.let { Notice(it) }
                PillButton(if (busy) "Saving…" else "Send my verification code", {
                    run("form") {
                        api.saveDetails(details.copy(dob = details.dob.takeIf { Birthday.asked(member.profile, details, refused = errors["dob"] != null) }.orEmpty()))
                        details = details.copy(dob = "")
                        errors = emptyMap()
                        val missing = member.load()?.missing.orEmpty()
                        if (3 in missing) {
                            step = 3
                            sendCode(silent = true)
                        } else {
                            step = missing.firstOrNull() ?: 5
                        }
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
            }
            step == 3 -> {
                StepTitle(w.join.mobileTitle)
                Text(MemberWords.fill(w.join.mobileSub, mapOf("mobile" to MemberWords.maskMobile(member.profile?.mobile))), style = T.muted)
                TextLink("Change number", { step = 2 })
                Field("Verification code", code, { code = it }, error = errors["code"], kind = FieldKind.Code, placeholder = "••••••")
                val config = member.me?.config
                if (config?.testMode == true && !config.sms) Notice(w.join.testCode, ok = true)
                notice?.let { Notice(it, ok = true) }
                PillButton(if (busy) "Checking…" else "Verify mobile", {
                    run("code") {
                        api.checkMobileCode(code.filter(Char::isDigit))
                        errors = emptyMap()
                        notice = null
                        code = ""
                        step = member.load()?.missing?.firstOrNull() ?: 5
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextLink("Resend code", { scope.launch { sendCode(silent = false) } })
                }
            }
            step == 4 -> {
                StepTitle(w.join.topupTitle)
                Text(MemberWords.fill(w.join.topupSub, mapOf("min" to MemberWords.moneyAuto(member.minTopup))), style = T.muted)
                Unlocks(shared)
                TopUpBox(shared, compact = true) { paid ->
                    if (paid) scope.launch { step = member.load()?.missing?.firstOrNull() ?: 5 }
                }
                val free = w.authFree
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextLink("Do it later: ${free.take(1).lowercase()}${free.drop(1)}", done, colour = C.muted)
                }
            }
            else -> {
                StepTitle(w.join.readyTitle)
                Text(w.join.readySub, style = T.muted)
                PillButton("Continue", done, Modifier.fillMaxWidth(), height = 58.dp)
            }
        }
    }
}

/** "I'm 18 or over and agree to the Terms and the Privacy policy…", the two documents opening on the website. */
@Composable
private fun AgreeText(shared: Shared, nav: Nav) {
    val a = shared.words.join.agree
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(listOf("before", "terms", "between", "privacy", "after").joinToString("") { a[it].orEmpty() }, style = T.small.copy(color = C.ink2))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            TextLink(a["terms"] ?: "Terms", { nav.web("/terms") })
            TextLink(a["privacy"] ?: "Privacy policy", { nav.web("/privacy") })
        }
    }
}

/** The joining steps as dots, the one they're on filled. */
@Composable
fun StepDots(step: Int) {
    Row(
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.padding(top = 4.dp).semantics(mergeDescendants = true) { contentDescription = "Step $step of 4" },
    ) {
        (1..4).forEach { n ->
            Box(Modifier.size(if (n == step) 28.dp else 14.dp, 6.dp).background(if (n <= step) C.blue else C.line, RoundedCornerShape(50)))
        }
        Text("Step $step of 4", style = T.small, modifier = Modifier.padding(start = 6.dp))
    }
}

/** A tick box, the website's way: the box, then its words. */
@Composable
fun TickBox(on: Boolean, set: (Boolean) -> Unit, label: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Checkbox) { set(!on) }
            .semantics { toggleableState = ToggleableState(on) },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(24.dp).background(if (on) C.blueFill else C.card, RoundedCornerShape(6.dp))
                .border(1.5.dp, if (on) C.blueFill else C.muted, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) { if (on) Glyph(Ico.Check, size = 14.dp, color = Color.White) }
        Box(Modifier.weight(1f)) { label() }
    }
}

/** Personal or business, as the reference site's Register asks (migration 87): a card for each, the chosen one filled. */
@Composable
fun MembershipChoice(kinds: List<MembershipKind>, business: Boolean, choose: (Boolean) -> Unit) {
    EqualRow(gap = 10.dp) {
        kinds.forEach { k ->
            val on = (k.value == "business") == business
            Filled(
                if (on) C.sun else C.panel,
                Modifier.clip(RoundedCornerShape(18.dp))
                    .border(2.dp, if (on) C.ink else C.line, RoundedCornerShape(18.dp))
                    .selectable(selected = on, role = Role.RadioButton, onClick = { choose(k.value == "business") }),
                round = 18.dp, pad = PaddingValues(14.dp), gap = 4.dp,
            ) {
                Text(k.label, style = T.strong)
                Text(k.line, style = T.small.copy(color = C.ink2))
            }
        }
    }
}

/** A business's name, ABN and GST (migration 87), each field's problem from the API under it. */
@Composable
fun BusinessFields(words: MembershipWords, details: Details, set: (Details) -> Unit, errors: Map<String, String>) {
    Filled(C.panel, Modifier.fillMaxWidth(), round = 20.dp, pad = PaddingValues(16.dp), gap = 12.dp) {
        Text(words.businessTitle, style = T.title)
        Text(words.businessSub, style = T.small)
        Field(words.name, details.company, { set(details.copy(company = it)) }, error = errors["company"])
        Field(words.abn, details.abn, { set(details.copy(abn = it)) }, error = errors["abn"], hint = words.abnHint, kind = FieldKind.Number)
        CheckRow(words.gst, details.gst) { set(details.copy(gst = !details.gst)) }
    }
}

/** The details form's fields: name, mobile, address, and a date of birth when it's asked for ([Birthday]; [profile]: who they are now). Each
 *  field's problem from the API sits under it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DetailsFields(details: Details, set: (Details) -> Unit, errors: Map<String, String>, shared: Shared, profile: Profile?) {
    var choosing by remember { mutableStateOf(false) }
    var statesOpen by remember { mutableStateOf(false) }
    // 18 or over, by today's date
    val latest = LocalDate.now().minusYears(18)
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Beside(gap = 12.dp, align = Alignment.Top) {
            Field("First name", details.firstName, { set(details.copy(firstName = it)) }, Modifier.share(), error = errors["first_name"], kind = FieldKind.GivenName)
            Field("Last name", details.lastName, { set(details.copy(lastName = it)) }, Modifier.share(), error = errors["last_name"], kind = FieldKind.FamilyName)
        }
        if (Birthday.asked(profile, details, refused = errors["dob"] != null)) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val birthday = shared.words.account.birthday
            Text(birthday["label"], style = T.label)
            val chosen = runCatching { LocalDate.parse(details.dob.take(10)) }.getOrNull()
            Box(
                Modifier.fillMaxWidth().heightIn(min = 56.dp).background(C.soft, RoundedCornerShape(Shape.field))
                    .then(if (errors["dob"] != null) Modifier.border(1.5.dp, C.badInk, RoundedCornerShape(Shape.field)) else Modifier)
                    .clickable(role = Role.Button) { choosing = true }
                    .semantics { stateDescription = chosen?.let { dobWords(it) } ?: "Not chosen" }
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(chosen?.let { dobWords(it) } ?: "Choose your date of birth", style = T.body.copy(color = if (chosen == null) C.blue else C.ink))
            }
            errors["dob"]?.let { Text(it, style = T.small.copy(color = C.badInk)) }
            Text(birthday[if (Birthday.renames(profile, details)) "renamed" else "hint"], style = T.small)
            if (choosing) {
                val first = (chosen ?: LocalDate.of(1990, 1, 1)).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
                val last = latest.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
                val state = rememberDatePickerState(
                    initialSelectedDateMillis = first, yearRange = 1900..latest.year,
                    selectableDates = object : SelectableDates {
                        override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= last
                        override fun isSelectableYear(year: Int) = year <= latest.year
                    },
                )
                DatePickerDialog(
                    onDismissRequest = { choosing = false },
                    confirmButton = {
                        TextButton({
                            state.selectedDateMillis?.let { set(details.copy(dob = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString())) }
                            choosing = false
                        }) { Text("Done", style = T.strong.copy(color = C.blue)) }
                    },
                    dismissButton = { TextButton({ choosing = false }) { Text("Cancel", style = T.strong.copy(color = C.muted)) } },
                ) { DatePicker(state) }
            }
        }
        Field("Mobile", details.mobile, { set(details.copy(mobile = it)) }, error = errors["mobile"], kind = FieldKind.Phone, placeholder = "04xx xxx xxx")
        Field("Street address", details.street, { set(details.copy(street = it)) }, error = errors["street"], kind = FieldKind.Street)
        Beside(gap = 12.dp, align = Alignment.Top) {
            Field("Suburb", details.suburb, { set(details.copy(suburb = it)) }, Modifier.share(), error = errors["suburb"], kind = FieldKind.Suburb)
            Column(if (bigWords) Modifier.fillMaxWidth() else Modifier.width(104.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("State", style = T.label)
                Box {
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp).background(C.soft, RoundedCornerShape(Shape.field)).fieldEdge()
                            .clickable(role = Role.DropdownList) { statesOpen = true }
                            .semantics { contentDescription = "State, ${details.state}" }
                            .padding(horizontal = 16.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(details.state, style = T.body, modifier = Modifier.weight(1f))
                            Glyph(Ico.Chevron, size = 14.dp, color = C.muted)
                        }
                    }
                    DropdownMenu(statesOpen, { statesOpen = false }) {
                        shared.words.states.forEach { st ->
                            DropdownMenuItem({ Text(st, style = T.body) }, { set(details.copy(state = st)); statesOpen = false })
                        }
                    }
                }
                errors["state"]?.let { Text(it, style = T.small.copy(color = C.badInk)) }
            }
        }
        Field("Postcode", details.postcode, { set(details.copy(postcode = it)) }, error = errors["postcode"], kind = FieldKind.Postcode)
    }
}

/** "18 December 1990". */
private fun dobWords(d: LocalDate) = "${d.dayOfMonth} ${MemberWords.MONTHS[d.monthValue - 1]} ${d.year}"

/** What authentication unlocks, ticked. */
@Composable
fun Unlocks(shared: Shared) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        shared.words.balance.unlocks.forEach { u ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Glyph(Ico.Check, size = 18.dp, color = C.okInk)
                Text(u, style = T.body)
            }
        }
    }
}

/** A forgotten password: the email, the code we email to it, then a new password. */
@Composable
fun ForgotForm(shared: Shared, email: String, setEmail: (String) -> Unit, go: (Route) -> Unit, done: () -> Unit) {
    val member = LocalMember.current
    val api = member.api
    val w = shared.words
    val scope = rememberCoroutineScope()
    /** 1 the email, 2 the code, 3 the new password (with our own sign-in, a second step can come between: `check`). */
    var stage by rememberSaveable { mutableIntStateOf(1) }
    var check by remember { mutableStateOf<SecondStepCheck?>(null) }
    var code by rememberSaveable { mutableStateOf("") }
    // how many digits the code has: the API says, as it sends one
    var digits by rememberSaveable { mutableIntStateOf(6) }
    var password by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun run(work: suspend () -> Unit) {
        busy = true
        scope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    fun send() {
        val e = email.trim()
        if (!w.isEmail(e)) {
            error = w.auth("badEmail")
            return
        }
        run {
            val sent = api.forgot(e)
            setEmail(e)
            error = null
            digits = sent.digits
            notice = sent.message.ifEmpty { w.auth("resetSent", mapOf("email" to e)) }
            stage = 2
        }
    }

    check?.let { c ->
        FormColumn {
            SideHeading(w.side("forgot"))
            SecondStep(c, shared, done = {
                check = null
                stage = 3
            }, restart = { words ->
                check = null
                stage = 1
                error = words
            })
        }
        return
    }
    FormColumn {
        SideHeading(w.side(if (stage == 3) "reset" else "forgot"))
        when (stage) {
            1 -> {
                Text("Enter your email and we'll send you a code to choose a new password.", style = T.muted)
                Field("Email", email, setEmail, kind = FieldKind.Email)
                error?.let { Notice(it) }
                PillButton(if (busy) "Sending…" else "Send the code", ::send, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
            }
            2 -> {
                notice?.let { Notice(it, ok = true) }
                Field("Code", code, { code = it }, kind = FieldKind.Code, placeholder = "•".repeat(digits))
                error?.let { Notice(it) }
                PillButton(if (busy) "Checking…" else "Continue", {
                    val typed = code.filter(Char::isDigit)
                    if (typed.length != digits) {
                        error = w.auth("allDigits", mapOf("n" to "$digits"))
                    } else {
                        run {
                            val answer = api.forgotCode(email, typed)
                            error = null
                            if (answer.check != null) check = answer.check else stage = 3
                        }
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { TextLink("Send a new code", ::send) }
            }
            else -> {
                Text("Choose a new password: at least ${w.passwordMin} characters.", style = T.muted)
                Field("New password", password, { password = it }, kind = FieldKind.NewPassword)
                error?.let { Notice(it) }
                PillButton(if (busy) "Saving…" else "Save my new password", {
                    if (password.length < w.passwordMin) {
                        error = w.auth("shortPassword")
                    } else {
                        run {
                            api.setPassword(password)
                            member.signedInNow()
                            done()
                        }
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, height = 58.dp)
            }
        }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { TextLink(shared.words.header["backToLogIn"].orEmpty(), { go(Route.SignIn) }, colour = C.muted) }
    }
}
