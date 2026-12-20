package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Notice
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.push.AlertStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What a member's tab (or List an item) is for, before they sign in. */
enum class SignedOutKind { Notifications, Watchlists, Account, Selling }

/** A member's tab before they sign in: what it's for, and joining or signing in, in the app. */
@Composable
fun SignedOut(kind: SignedOutKind, shared: Shared, nav: Nav) {
    val (heading, title, sub) = when (kind) {
        SignedOutKind.Notifications -> Triple(
            "Notifications.", "Never miss a moment.",
            "Log in for alerts when you're outbid, when something you're watching is about to close, when a seller answers your question, and when your saved searches find something new.",
        )
        SignedOutKind.Watchlists -> Triple(
            "Watchlists.", "Keep an eye on listings.",
            "Tap the heart on any listing to watch it. We'll remind you before it closes, everything you bid on shows here, and your saved searches live here too. All you need is a free account.",
        )
        SignedOutKind.Account -> Triple(
            "My Tyrebiter.", "Buy and sell anything with tyres.",
            "Sign up free to watch listings, save searches and get alerts. ${shared.words.authFree} To bid, buy, ask sellers questions or list your own, top up once to get authenticated.",
        )
        SignedOutKind.Selling -> Triple("List an item.", shared.words.sell.gate["title"], shared.words.sell.gate["sub"])
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        // a tab's own page has no bar; List an item is opened on top of a tab, so it keeps its way back
        if (kind == SignedOutKind.Selling) TopBar("List an item", nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Text(heading, style = T.d2, modifier = Modifier.semantics { heading() })
            Empty(title, sub) {
                PillButton(shared.words.header["signUp"].orEmpty(), { nav.go(Route.Join(1)) }, Modifier.fillMaxWidth())
                PillButton(shared.words.header["logIn"].orEmpty(), { nav.signIn(null) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
            }
        }
    }
}

/** Everything we've sent the member, newest first; opening it marks them read. */
@Composable
fun NotificationsScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<Notice>?>(null) }
    var failed by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            val l = member.api.notifications()
            list = l
            failed = false
            // seen: the count on the tab goes back to nothing
            if (l.any { it.readAt == null }) runCatching { member.api.markNotificationsRead() }
            member.read()
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (list == null) failed = true
            member.words(x)
        }
    }

    LaunchedEffect(Unit) { load() }
    Refreshable(::load) {
        NotificationsContent(list, failed, shared, nav) { scope.launch { load() } }
    }
}

@Composable
fun NotificationsContent(list: List<Notice>?, failed: Boolean, shared: Shared, nav: Nav, retry: () -> Unit) {
    val now = LocalNow.current
    // "5 min ago" moves on while the screen's open
    var tick by remember { mutableStateOf(now()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000)
            tick = now()
        }
    }
    Column(
        Modifier.fillMaxSize().background(C.bg).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        ScreenHead("Notifications.", shared.words.notifications["line"])
        TextLink("Change what we send ›", { nav.go(Route.Alerts) })
        when {
            list != null -> {
                if (list.isEmpty()) Empty("Nothing yet.", shared.words.notifications["empty"].orEmpty())
                list.forEach { n ->
                    val unread = n.readAt == null
                    Column(
                        Modifier.fillMaxWidth()
                            .background(if (unread) Color.White else C.panel, RoundedCornerShape(Shape.soft))
                            .then(if (unread) Modifier.border(1.dp, C.line, RoundedCornerShape(Shape.soft)) else Modifier)
                            .clickable(enabled = n.link != null, role = Role.Button) { n.link?.let(nav.open) }
                            .semantics(mergeDescendants = true) {}
                            .padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(n.title, style = T.strong, modifier = Modifier.weight(1f))
                            Text(MemberWords.ago(n.createdAt, tick), style = T.small, textAlign = TextAlign.End)
                        }
                        if (!n.body.isNullOrEmpty()) Text(n.body, style = T.muted)
                        if (n.link != null) Text("Open ›", style = T.label.copy(color = C.blue))
                    }
                }
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
    }
}

/**
 * The alerts a member chooses, by kind: push on this phone and email (the marketplace never texts), the reminder a new
 * watch takes, and this phone's own permission for alerts.
 */
@Composable
fun AlertsScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val alerts = member.alerts
    val scope = rememberCoroutineScope()
    val kinds = shared.words.alerts.kinds
    var on by remember { mutableStateOf<Map<String, Map<String, Boolean>>>(emptyMap()) }
    var remindDefault by remember { mutableStateOf<Int?>(null) }
    var loaded by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var phone by remember { mutableStateOf(alerts.status()) }

    suspend fun load() {
        try {
            val s = member.api.notifySettings()
            on = kinds.associateWith { k ->
                mapOf("push" to MemberWords.alertOn(s.notify, k, "push", true), "email" to MemberWords.alertOn(s.notify, k, "email", true))
            }
            remindDefault = s.remindDefault
            loaded = true
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (!loaded) failed = true
            member.words(x)
        }
    }

    fun save() {
        scope.launch {
            try {
                member.api.saveNotifySettings(on, remindDefault)
                saved = "Saved."
                error = null
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                saved = null
                error = member.words(x)
            }
        }
    }

    LaunchedEffect(Unit) { load() }
    // back from the phone's settings: what they chose there
    LifecycleResumeEffect(Unit) {
        phone = alerts.status()
        onPauseOrDispose {}
    }

    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Alerts", nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            ScreenHead("Alerts.", "Choose what we send, and how.")
            if (alerts.ready) {
                when (phone) {
                    AlertStatus.NotAsked -> Panel(fill = C.sky.copy(alpha = 0.25f)) {
                        Text("Get alerts on this phone", style = T.title)
                        Text("Outbid, closing soon, answers to your questions and new matches for your searches, the moment they happen.", style = T.small.copy(color = C.ink2))
                        PillButton("Turn on notifications", {
                            scope.launch {
                                if (alerts.ask()) member.registerPush()
                                phone = alerts.status()
                            }
                        })
                    }
                    AlertStatus.Off -> Panel(fill = C.panel) {
                        Text("Notifications are off for Tyrebiter", style = T.title)
                        Text("Turn them on in your phone's settings to get push alerts here. Email alerts still come.", style = T.small.copy(color = C.ink2))
                        PillButton("Open settings", { alerts.openSettings() }, kind = ButtonKind.Soft)
                    }
                    AlertStatus.Allowed -> Unit
                }
            }
            when {
                loaded -> {
                    AlertKinds(shared, on) { kind, channel, value ->
                        on = on + (kind to (on[kind].orEmpty() + (channel to value)))
                        save()
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Watchlist reminders", style = T.title)
                        Text(shared.words.remind.hint, style = T.small)
                        ChipRow(shared.words.remind.short.map { (it.hours ?: 0) to it.label }, remindDefault ?: 0) { h ->
                            remindDefault = if (h == 0) null else h
                            save()
                        }
                    }
                    Text(shared.words.alerts.note, style = T.small)
                }
                failed -> CantReach({ scope.launch { load() } })
                else -> Loading()
            }
            error?.let { Notice(it) } ?: saved?.let { Notice(it, ok = true) }
        }
    }
}

/** Each kind of alert with its push and email switches. */
@Composable
fun AlertKinds(shared: Shared, on: Map<String, Map<String, Boolean>>, set: (String, String, Boolean) -> Unit) {
    Column {
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
            Text("", modifier = Modifier.weight(1f))
            Text("Push", style = T.label.copy(color = C.muted), textAlign = TextAlign.Center, modifier = Modifier.width(64.dp))
            Text("Email", style = T.label.copy(color = C.muted), textAlign = TextAlign.Center, modifier = Modifier.width(64.dp))
        }
        shared.words.alerts.rows.forEach { row ->
            val kind = row.id
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(row.label, style = T.body, modifier = Modifier.weight(1f))
                // a business's automatic reply only ever comes by email (migration 79): no push switch for it
                if (kind in shared.words.alerts.emailOnly) Spacer(Modifier.width(64.dp))
                listOf("push", "email").filter { it == "email" || kind !in shared.words.alerts.emailOnly }.forEach { channel ->
                    val value = on[kind]?.get(channel) ?: false
                    Switch(
                        checked = value, onCheckedChange = { set(kind, channel, it) },
                        colors = SwitchDefaults.colors(checkedTrackColor = C.blue, checkedThumbColor = Color.White),
                        modifier = Modifier.width(64.dp).semantics { contentDescription = "${row.label}: $channel" },
                    )
                }
            }
            HorizontalDivider(color = C.line)
        }
    }
}
