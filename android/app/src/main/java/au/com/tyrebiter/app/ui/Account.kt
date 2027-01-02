package au.com.tyrebiter.app.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.Birthday
import au.com.tyrebiter.app.data.Details
import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Showroom
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.confirmEmail
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** One of the joining steps on My Tyrebiter: done or not, what it says, and where its button goes. */
private data class StepRow(val n: Int, val label: String, val ok: Boolean, val detail: String, val action: String, val route: Route)

private fun stepRows(shared: Shared, p: Profile, min: Double): List<StepRow> {
    val w = shared.words.account.rows
    fun word(row: String, key: String) = w[row]?.get(key).orEmpty()
    val place = listOfNotNull(p.suburb, p.state, p.postcode).joinToString(" ")
    return listOf(
        StepRow(2, word("details", "label"), p.detailsDone,
            if (p.detailsDone) "${p.fullName} · $place" else word("details", "todo"), if (p.detailsDone) "Update" else "Finish",
            if (p.detailsDone) Route.Details else Route.Join(2)),
        StepRow(3, word("mobile", "label"), p.mobileVerified,
            if (p.mobileVerified) MemberWords.fill(word("mobile", "done"), mapOf("mobile" to MemberWords.maskMobile(p.mobile))) else word("mobile", "todo"),
            if (p.mobileVerified) "Update" else "Finish", Route.Join(if (p.mobileVerified) 2 else 3)),
        StepRow(4, word("authenticated", "label"), p.authenticated,
            if (p.authenticated) word("authenticated", "done") else MemberWords.fill(word("authenticated", "todo"), mapOf("min" to Words.money(min))),
            if (p.authenticated) "Balance" else "Top up", Route.Balance),
    )
}

/**
 * My Tyrebiter, the reference site's way: what's left to do to bid and sell, the joining steps (each a "Finish" back into
 * joining), the balance, buying and selling, alerts, the account's settings, signing out.
 */
@Composable
fun MyTyrebiterScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val (signingOut, signOut) = rememberSignOut(member, nav)
    LaunchedEffect(Unit) { member.load() }
    val me = member.me
    val p = me?.profile
    if (me == null || p == null) {
        Loading()
        return
    }
    Refreshable({ member.load() }) {
        MyTyrebiterContent(me, p, shared, nav, member.unread, member.minTopup, signingOut, signOut)
    }
}

/** Whether they're being signed out, and signing them out (back to Discover once it's done). */
@Composable
private fun rememberSignOut(member: MemberSession, nav: Nav): Pair<Boolean, () -> Unit> {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val signOut = {
        if (!busy) {
            busy = true
            scope.launch {
                member.signOut()
                busy = false
                nav.home(Tab.Discover)
            }
        }
    }
    return busy to signOut
}

/** One of My Tyrebiter's pages in its menu: its name, what's in it (or a count of what's waiting), and where it goes: a
 *  screen here, or a page on the website ([web]). */
private class MenuItem(val title: String, val route: Route?, val icon: Ico, val sub: String? = null, val badge: Int = 0, val web: String? = null) {
    /** [web]: a page of ours by its path, or a partner's whole address. */
    fun open(nav: Nav, context: Context, here: (Route) -> Unit) {
        route?.let(here) ?: web?.let { if (it.startsWith("/")) nav.web(it) else Browser.open(context, it) }
    }
}

/** Every page My Tyrebiter's menu leads to, in order. */
private fun menuItems(me: Me, p: Profile, shared: Shared, unread: Int, config: AppConfig?, spins: Int): List<MenuItem> {
    val vehicle = config?.vehicle
    val before = shared.words.beforeYouBuy
    val cards = shared.words.cards
    val chat = shared.words.chat
    val courier = shared.words.courier.page
    val recent = shared.words.recent
    val invoicing = shared.words.invoicing
    return listOfNotNull(
        MenuItem("Balance", Route.Balance, Ico.Wallet, MemberWords.moneyAuto(p.balance)),
        MenuItem(cards.word("menu"), Route.SavedCards, Ico.Card, cards.word("menuSub")),
        // a business's monthly invoicing (migration 82) is run on the website
        MenuItem(invoicing.title, null, Ico.Doc, invoicing.menu[if (p.invoicing?.hold != null) "hold" else "sub"], web = "/account/invoicing").takeIf { p.canInvoice },
        MenuItem("Notifications", Route.Notifications, Ico.Bell, badge = unread),
        MenuItem("Watchlists", Route.Watchlists, Ico.Heart, "${Words.count(p.watchCount)} watched"),
        MenuItem("Purchases", Route.Purchases, Ico.Tag, shared.words.account.purchasesTitle),
        // a business's 360° spins (build 17), for its owner and whoever's on its team, with how many haven't been sent yet
        MenuItem(shared.words.spinMake.page["title"], Route.DealerSpins, Ico.Camera, p.dealer?.store, badge = spins).takeIf { p.dealer != null },
        MenuItem(chat.word("chats"), Route.Chats, Ico.Chat, chat.word("menuSub")),
        MenuItem(recent.word("title"), Route.RecentlyViewed, Ico.Clock, recent.keepLine(recent.limits.max, recent.limits.days)),
        // the history reports they've bought (migration 160): while they're sold, and for anyone who has one
        MenuItem(before.reports["mine"], Route.Reports(), Ico.Doc).takeIf { p.reports || vehicle?.report != null },
        MenuItem(before.mechanics["title"], Route.Mechanics(), Ico.Pin).takeIf { vehicle?.mechanics == true },
        // the couriers they've booked (migration 162): while they can be, and for anyone who has
        MenuItem(courier["menu"], Route.Couriers(), Ico.Box, courier["lede"]).takeIf { p.couriers || config?.couriers == true },
        // Value my car (migration 161), once it can price enough to be any use
        MenuItem(shared.words.value.page["name"], Route.Value(), Ico.Truck).takeIf { config?.value?.shown == true },
        // the New Car Showroom (migration 168): ours, or a partner's own website
        config?.showroom?.let { s ->
            val name = shared.words.showroom["title"]
            when (s) {
                Showroom.Ours -> MenuItem(name, Route.Showroom, Ico.Truck)
                is Showroom.Partner -> MenuItem(name, null, Ico.Truck, shared.words.showroom.fill("partner", "name" to s.name), web = s.url)
            }
        },
        // and Reviews & advice, while there's something to read
        MenuItem(shared.words.reading.page["title"], Route.Reading, Ico.Doc, shared.words.reading.page["lede"]).takeIf { config?.reading == true },
        MenuItem("Alerts", Route.Alerts, Ico.Chat, "Choose what we send, and how"),
        MenuItem("Your details", Route.Details, Ico.User, "Name, address, member name, password"),
        MenuItem(shared.words.security("title"), Route.Security, Ico.Check, shared.words.security("stepsHeading")).takeIf { me.config?.ownSignIn == true },
    )
}

/**
 * My Tyrebiter's menu down the side of its pages, in a wide window ([Front]): the overview, the member's listings, then every
 * page, the one that's open ([at]) marked. The tabs' own two (Notifications, Watchlists) are beside it already.
 */
@Composable
fun AccountMenu(at: Route, shared: Shared, nav: Nav) {
    val context = LocalContext.current
    val member = LocalMember.current
    val me = member.me ?: return
    val p = me.profile ?: return
    val (signingOut, signOut) = rememberSignOut(member, nav)
    /** Opens one in place of the page beside the menu, never on top of it. */
    val open = { route: Route ->
        nav.home(Tab.Account)
        if (route != Route.Account) nav.push(route)
    }
    Row(Modifier.fillMaxHeight()) {
        Column(
            Modifier.width(Layouts.account).fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(Tab.Account.title, style = T.h, modifier = Modifier.padding(start = 12.dp, top = 4.dp, bottom = 10.dp).semantics { heading() })
            SideItem("Overview", Ico.Home, at == Route.Account) { open(Route.Account) }
            SideItem("My listings", Ico.Truck, at.menu == Route.MyListings()) { open(Route.MyListings()) }
            menuItems(me, p, shared, member.unread, LocalAppConfig.current, spinsWaiting()).filter { it.route == null || it.route.beside }.forEach { m ->
                SideItem(m.title, m.icon, m.route != null && at.menu == m.route, value = m.sub.takeIf { m.route == Route.Balance }) { m.open(nav, context, open) }
            }
            HorizontalDivider(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), color = C.line)
            SideItem("Help", Ico.Doc, at.menu == Route.Help()) { open(Route.Help()) }
            SideItem(shared.words.header[if (signingOut) "loggingOut" else "logOut"].orEmpty(), Ico.Back, false, pick = signOut)
            SideItem("Delete my account", Ico.Close, at == Route.DeleteAccount, tint = C.badInk) { open(Route.DeleteAccount) }
        }
        VerticalDivider(color = C.line)
    }
}

@Composable
private fun SideItem(title: String, icon: Ico, on: Boolean, value: String? = null, tint: Color = C.ink, pick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(16.dp)).background(if (on) C.panel else Color.Transparent)
            .selectable(on, role = Role.Button, onClick = pick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Glyph(icon, size = 20.dp, color = tint)
        Text(title, style = T.strong.copy(color = tint), modifier = Modifier.weight(1f))
        value?.let { Text(it, style = T.label.copy(color = C.muted)) }
    }
}

@Composable
fun MyTyrebiterContent(me: Me, p: Profile, shared: Shared, nav: Nav, unread: Int, min: Double, signingOut: Boolean, signOut: () -> Unit) {
    val context = LocalContext.current
    Column(
        Modifier.fillMaxSize().background(C.bg).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Hi${p.firstName?.let { ", $it" } ?: ""}.", style = T.d2, modifier = Modifier.semantics { heading() })
            me.memberName?.let { Text("Member name: $it", style = T.muted) }
        }
        val (title, body) = MemberWords.accountStatus(p.detailsDone, p.mobileVerified, p.balance, me.missing.size, min)
        Filled(if (me.missing.isEmpty()) C.mint else C.sun, Modifier.fillMaxWidth(), round = Shape.card, pad = PaddingValues(24.dp), gap = 8.dp) {
            Text(title, style = T.h)
            Text(body, style = T.body)
            if (p.suspended) Notice(MemberWords.suspendedLine(p.suspendedReason))
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Your account.", style = T.d3, modifier = Modifier.semantics { heading() })
            stepRows(shared, p, min).forEach { r ->
                Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(30.dp).background(if (r.ok) C.mint else C.panel2, CircleShape), contentAlignment = Alignment.Center) {
                        if (r.ok) Glyph(Ico.Check, size = 16.dp, color = C.on(C.mint)) else Text("${r.n}", style = T.label)
                    }
                    Beside(Modifier.weight(1f), gap = 12.dp, under = 8.dp) {
                        Column(Modifier.share(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(r.label, style = T.strong)
                            Text(r.detail, style = T.small)
                        }
                        PillButton(r.action, { nav.go(r.route) }, kind = if (r.ok) ButtonKind.Soft else ButtonKind.Blue, height = 40.dp)
                    }
                }
            }
        }
        // the menu, unless it's beside the page already (a wide window)
        val beside = LocalMenuBeside.current
        if (!beside) Column {
            menuItems(me, p, shared, unread, LocalAppConfig.current, spinsWaiting()).forEach { m -> MenuRow(m.title, { m.open(nav, context, nav.go) }, sub = m.sub, icon = m.icon, badge = m.badge) }
        }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Selling.", style = T.d3, modifier = Modifier.semantics { heading() })
            Text(shared.words.account.sellingLine, style = T.muted)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(shared.words.header["list"].orEmpty(), { nav.push(Route.ListItem()) }, icon = Ico.Plus, height = 46.dp)
                PillButton("My listings", { nav.go(Route.MyListings()) }, kind = ButtonKind.Soft, height = 46.dp)
            }
        }
        if (!beside) Column {
            MenuRow("Help", { nav.go(Route.Help()) }, icon = Ico.Doc)
            MenuRow(shared.words.header[if (signingOut) "loggingOut" else "logOut"].orEmpty(), { if (!signingOut) signOut() }, icon = Ico.Back)
            MenuRow("Delete my account", { nav.go(Route.DeleteAccount) }, icon = Ico.Close, tint = C.badInk)
        }
    }
}

/**
 * The member's details and the account's settings: name and address, their member name, their membership (a business's
 * name, ABN and GST, or switching to one for good: migration 87), a new password and a new email. [fresh]: it asks for them
 * again as it opens (the screenshots draw what's there).
 */
@Composable
fun DetailsScreen(shared: Shared, nav: Nav, fresh: Boolean = true) {
    val member = LocalMember.current
    val api = member.api
    val w = shared.words
    val scope = rememberCoroutineScope()
    var details by remember { mutableStateOf(Details.of(member.profile)) }
    var errors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var memberName by rememberSaveable { mutableStateOf(member.me?.memberName.orEmpty()) }
    var company by rememberSaveable { mutableStateOf(member.profile?.companyName.orEmpty()) }
    var abn by rememberSaveable { mutableStateOf(member.profile?.abn.orEmpty()) }
    var gst by rememberSaveable { mutableStateOf(member.profile?.gstRegistered == true) }
    /** A personal member filling in their business to switch, and their word that it's for good. */
    var switching by rememberSaveable { mutableStateOf(false) }
    var agree by rememberSaveable { mutableStateOf(false) }
    var password by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    /** A code went to the new email (our own sign-in): it's entered here. */
    var emailCodeSent by rememberSaveable { mutableStateOf(false) }
    var emailCode by rememberSaveable { mutableStateOf("") }
    var message by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        if (!fresh) return@LaunchedEffect
        val me = member.load()
        details = Details.of(me?.profile)
        memberName = me?.memberName.orEmpty()
        company = me?.profile?.companyName.orEmpty()
        abn = me?.profile?.abn.orEmpty()
        gst = me?.profile?.gstRegistered == true
    }

    /** A setting saved: the API's words (or ours) in the notice at the top. */
    fun act(work: suspend () -> String) {
        busy = true
        scope.launch {
            try {
                message = work() to true
                member.load()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                message = member.words(x) to false
            } finally {
                busy = false
            }
        }
    }

    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Your details", nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            ScreenHead("Your details.", w.join.detailsSub)
            message?.let { (text, ok) -> Notice(text, ok = ok) }
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                DetailsFields(details, { details = it }, errors, shared, member.profile)
                PillButton(if (busy) "Saving…" else "Save my details", {
                    busy = true
                    scope.launch {
                        try {
                            // the business's details are the Membership panel's (saved on their own)
                            api.saveDetails(details.copy(business = false, dob = details.dob.takeIf { Birthday.asked(member.profile, details, refused = errors["dob"] != null) }.orEmpty()))
                            details = details.copy(dob = "")
                            errors = emptyMap()
                            message = "Your details are saved." to true
                            member.load()
                        } catch (c: CancellationException) {
                            throw c
                        } catch (f: ApiFailure) {
                            if (f.fields.isNotEmpty()) {
                                errors = f.fields
                                message = null
                            } else {
                                message = member.words(f) to false
                            }
                        } catch (x: Exception) {
                            message = member.words(x) to false
                        } finally {
                            busy = false
                        }
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy)
                Text("A new mobile number needs its code again before you can bid.", style = T.small)
            }
            Panel(fill = C.panel) {
                Text("Member name.", style = T.title)
                Text("Shown on your listings, your profile and your feedback. You can change it once every 30 days.", style = T.small)
                Field("Member name", memberName, { memberName = it }, kind = FieldKind.Email)
                PillButton("Save member name", { act { api.setMemberName(memberName.trim()); "Member name saved." } }, kind = ButtonKind.Soft, enabled = !busy)
            }
            // personal or business (migration 87): a business keeps its details up to date; a personal member switches, for good
            val ms = w.account.membership
            val business = member.profile?.isBusiness == true
            Panel(fill = C.panel) {
                Text(ms.title, style = T.title)
                Text(if (business) ms.business else ms.personal, style = T.strong)
                Text(MemberWords.membershipLine(member.profile?.membership, member.profile?.businessSince, ms), style = T.small)
                if (business || switching) {
                    if (!business) Text("${ms.switchTitle} ${ms.switchLine}", style = T.small)
                    Field(ms.name, company, { company = it })
                    Field(ms.abn, abn, { abn = it }, hint = ms.abnHint, kind = FieldKind.Number)
                    CheckRow(ms.gst, gst) { gst = !gst }
                    if (!business) CheckRow(ms.switchAgree, agree) { agree = !agree }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        PillButton(if (business) ms.save else ms.switchGo, {
                            if (!business && !agree) {
                                message = ms.agreeError to false
                            } else {
                                act {
                                    api.saveBusiness(company, abn, gst, switching = !business)
                                    switching = false
                                    if (business) ms.saved else ms.switched
                                }
                            }
                        }, kind = ButtonKind.Soft, enabled = !busy)
                        if (!business) PillButton(ms.notNow, { switching = false }, kind = ButtonKind.White)
                    }
                } else {
                    Text("${ms.switchTitle} ${ms.switchLine}", style = T.small)
                    PillButton(ms.switchGo, { switching = true }, kind = ButtonKind.Soft)
                }
            }
            Panel(fill = C.panel) {
                Text("Change password", style = T.title)
                Field("New password (${w.passwordMin}+ characters)", password, { password = it }, kind = FieldKind.NewPassword)
                PillButton("Change password", {
                    if (password.length < w.passwordMin) {
                        message = w.auth("shortPassword") to false
                    } else {
                        act {
                            val said = api.setPassword(password)
                            password = ""
                            said.ifEmpty { w.auth("passwordChanged") }
                        }
                    }
                }, kind = ButtonKind.Soft, enabled = !busy)
            }
            Panel(fill = C.panel) {
                Text("Change email", style = T.title)
                if (emailCodeSent) {
                    Field(w.label("code"), emailCode, { emailCode = it }, kind = FieldKind.Code, placeholder = "••••••")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        PillButton(w.label("continue"), {
                            val digits = emailCode.filter(Char::isDigit)
                            if (digits.length != 6) {
                                message = w.auth("sixDigits") to false
                            } else {
                                act {
                                    val said = api.confirmEmail(digits)
                                    emailCodeSent = false
                                    emailCode = ""
                                    email = ""
                                    said.ifEmpty { w.auth("emailChanged") }
                                }
                            }
                        }, kind = ButtonKind.Soft, enabled = !busy)
                        PillButton(w.label("back"), { emailCodeSent = false }, kind = ButtonKind.White)
                    }
                } else {
                    Field("New email", email, { email = it }, kind = FieldKind.Email)
                    PillButton("Change email", {
                        val e = email.trim()
                        if (!w.isEmail(e)) {
                            message = w.auth("badEmail") to false
                        } else {
                            act {
                                val change = api.changeEmail(e)
                                // our own sign-in emails a code to the new address, entered here; Supabase's emails links
                                if (change.code) emailCodeSent = true
                                change.message.orEmpty().ifEmpty { w.auth("emailCheck", mapOf("email" to e, "old" to member.me?.user?.email.orEmpty())) }
                            }
                        }
                    }, kind = ButtonKind.Soft, enabled = !busy)
                }
            }
        }
    }
}

/**
 * Deleting the account (Google Play requires it in the app): what has to finish first, what we delete and keep, then
 * DELETE typed to confirm.
 */
@Composable
fun DeleteAccountScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.deleteAccount
    val settings = shared.words.account.settings
    var blockers by remember { mutableStateOf<List<String>?>(null) }
    var typed by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        blockers = try {
            member.api.deletionBlockers()
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            error = member.words(x)
            emptyList()
        }
    }

    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Delete account", nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
        ) {
            ScreenHead("Delete your account.")
            val b = blockers
            when {
                b == null -> Loading()
                b.isEmpty() -> {
                    Text(settings["deleteConfirm"].orEmpty(), style = T.body)
                    Field(settings["deleteType"] ?: "Type DELETE to confirm.", typed, { typed = it }, kind = FieldKind.Email)
                    Text(w["confirm"].orEmpty(), style = T.small)
                    error?.let { Notice(it) }
                    PillButton(if (busy) "Deleting…" else "Delete my account", {
                        if (typed.trim() != "DELETE") {
                            error = settings["deleteType"] ?: "Type DELETE to confirm."
                            return@PillButton
                        }
                        busy = true
                        scope.launch {
                            try {
                                member.api.deleteAccount()
                                member.forget()
                                nav.home(Tab.Discover)
                            } catch (c: CancellationException) {
                                throw c
                            } catch (f: ApiFailure) {
                                if (f.blockers.isNotEmpty()) blockers = f.blockers else error = member.words(f)
                            } catch (x: Exception) {
                                error = member.words(x)
                            } finally {
                                busy = false
                            }
                        }
                    }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, enabled = !busy)
                }
                else -> Notice(MemberWords.fill(settings["deleteBlocked"].orEmpty(), mapOf("blockers" to b.joinToString(" "))))
            }
            Panel(fill = C.panel) {
                Text(w["waitTitle"].orEmpty(), style = T.title)
                Text(w["wait"].orEmpty(), style = T.small.copy(color = C.ink2))
            }
            Panel(fill = C.panel) {
                Text(w["keepTitle"].orEmpty(), style = T.title)
                Text(w["keep"].orEmpty(), style = T.small.copy(color = C.ink2))
            }
        }
    }
}
