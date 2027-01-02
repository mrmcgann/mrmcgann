package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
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
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import au.com.tyrebiter.app.data.ChatDoc
import au.com.tyrebiter.app.data.ChatLine
import au.com.tyrebiter.app.data.ChatLines
import au.com.tyrebiter.app.data.ChatMessage
import au.com.tyrebiter.app.data.ChatOpen
import au.com.tyrebiter.app.data.ChatStore
import au.com.tyrebiter.app.data.ChatWords
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.MyChats
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.chatOpen
import au.com.tyrebiter.app.data.closeChat
import au.com.tyrebiter.app.data.myChats
import au.com.tyrebiter.app.data.readChat
import au.com.tyrebiter.app.data.reportChat
import au.com.tyrebiter.app.data.sendChat
import au.com.tyrebiter.app.data.shareChat
import au.com.tyrebiter.app.data.startChat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch


/** What's asked on the screen first: sharing their details, ending it, or what's wrong. */
enum class ChatAsk { Share, End, Report }

/**
 * "Chat with {store}" on a live listing of a business that has live chat on (migration 137): whether anyone on its team
 * is answering now, and on to the chat (logging in first).
 */
@Composable
fun ChatCard(listing: Listing, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val store = listing.bundle.seller?.store ?: return
    val chat = store.chat ?: return
    val w = shared.words.chat
    val member = LocalMember.current
    val lot = listing.bundle.lot.id
    Filled(C.panel, modifier.fillMaxWidth()) {
        Online(chat.online, w)
        Text(w.word("people", mapOf("store" to store.name)), style = T.small.copy(color = C.muted))
        PillButton(w.word("button", mapOf("store" to store.name)), {
            if (member.signedIn) nav.push(Route.LotChat(lot)) else nav.signIn(Route.LotChat(lot))
        }, kind = ButtonKind.Dark, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun Online(online: Boolean, w: ChatWords) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(9.dp).background(if (online) C.online else C.line, CircleShape))
        Text(w.word(if (online) "online" else "offline"), style = T.label.copy(color = C.ink2))
    }
}

/**
 * A live chat with a business about its listing (migration 137), the way the reference site's dealers offer live chat on
 * their listings: whether anyone on its team is answering now, its greeting, the messages (the team's under the first
 * name of whoever wrote each, never a bot), when each was sent on this phone's clock, "Seen" under their last once the
 * business has read it, and writing in it. They share their mobile and email once, end it, or report it to our team,
 * each asked here first. From the listing (`lot`: their open chat about it, else the first message starts one) or My
 * Tyrebiter's Chats (`chatId`). While it's open it asks what's new every 3 seconds (every 10 once it's quiet), and only
 * while the app's showing.
 */
@Composable
fun ChatScreen(chatId: Int?, lot: Long?, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val w = shared.words.chat
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var doc by remember { mutableStateOf<ChatDoc?>(null) }
    var messages by remember { mutableStateOf<List<ChatMessage>>(emptyList()) }
    var opened by remember { mutableStateOf<ChatOpen?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var said by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf("") }
    var asking by remember { mutableStateOf<ChatAsk?>(null) }
    var quietSince by remember { mutableStateOf(System.currentTimeMillis()) }
    val last = { maxOf(doc?.last ?: 0, messages.lastOrNull()?.id ?: 0) }

    fun take(d: ChatDoc, whole: Boolean = false) {
        val had = if (whole) emptyList() else messages
        val merged = ChatLines.merge(had, d.messages)
        if (merged.size != had.size && !whole) quietSince = System.currentTimeMillis()
        messages = merged
        doc = d
    }

    suspend fun start() {
        failed = null
        try {
            if (chatId != null) take(member.api.readChat(chatId), whole = true)
            else if (lot != null) {
                val o = member.api.chatOpen(lot)
                opened = o
                o.chat?.let { take(it, whole = true) }
            }
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            failed = member.words(x)
        }
    }

    fun act(saidAfter: String? = null, call: suspend (Int, Int) -> ChatDoc) {
        val id = doc?.id ?: return
        if (busy) return
        scope.launch {
            busy = true
            error = null
            try {
                take(call(id, last()))
                asking = null
                said = saidAfter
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
        if (busy) return
        ChatLines.problem(draft, w)?.let { error = it; return }
        scope.launch {
            busy = true
            error = null
            try {
                val id = doc?.id
                if (id != null) take(member.api.sendChat(id, draft, last()))
                else if (lot != null) take(member.api.startChat(lot, draft), whole = true)
                draft = ""
                quietSince = System.currentTimeMillis()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(Unit) { start() }
    // what's new, while it's open and the app's showing
    LaunchedEffect(doc?.id) {
        while (doc?.isOpen == true) {
            val quiet = System.currentTimeMillis() - quietSince > w.limits.quietAfter * 1000L
            delay((if (quiet) w.limits.pollQuiet else w.limits.poll) * 1000L)
            val id = doc?.id ?: break
            if (doc?.isOpen != true) break
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                runCatching { member.api.readChat(id, last()) }.getOrNull()?.let { take(it) }
            }
        }
    }

    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.word("chats"), nav)
        ChatContent(
            doc, messages, opened, failed, busy, error, said, draft, asking, w, nav,
            retry = { scope.launch { start() } },
            setDraft = { draft = it },
            send = ::send,
            ask = { asking = it },
            share = { act { id, after -> member.api.shareChat(id, after) } },
            end = { act { id, after -> member.api.closeChat(id, after) } },
            report = { reason, note -> act(w.word("reported")) { id, after -> member.api.reportChat(id, reason, note, after) } },
            again = if (lot != null && opened?.can == true) ({
                doc = null
                messages = emptyList()
                draft = ""
                asking = null
                said = null
                opened = opened?.copy(chat = null)
            }) else null,
        )
    }
}

/** A chat as it's drawn (the screenshots draw it from the API's saved answer). */
@Composable
fun ChatContent(
    doc: ChatDoc?, messages: List<ChatMessage>, opened: ChatOpen?, failed: String?, busy: Boolean, error: String?, said: String?, draft: String,
    asking: ChatAsk?, w: ChatWords, nav: Nav,
    retry: () -> Unit = {}, setDraft: (String) -> Unit = {}, send: () -> Unit = {}, ask: (ChatAsk?) -> Unit = {}, share: () -> Unit = {},
    end: () -> Unit = {}, report: (String, String) -> Unit = { _, _ -> }, again: (() -> Unit)? = null,
) {
    val zone = LocalZone.current
    val now = LocalNow.current()
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        when {
            failed != null -> Empty(w.word("failed"), failed) { PillButton(w.word("again"), retry) }
            opened != null && doc == null && !opened.can -> {
                Head(opened.store ?: ChatStore(), doc, w, nav)
                Notice(w.whyLine(opened.why))
            }
            doc != null || opened != null -> {
                val store = doc?.store ?: opened?.store ?: ChatStore()
                Head(store, doc, w, nav)
                Messages(store, messages, doc?.read?.team ?: 0, w, zone, now)
                val open = doc?.isOpen ?: true
                if (open) {
                    if (!store.online) Text(w.word("away"), style = T.small.copy(color = C.muted))
                    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val ready = !busy && draft.isNotBlank()
                        WriteBox(draft, setDraft, w.word("placeholder"), Modifier.weight(1f).enterSends { if (ready) send() }, placeholder = w.word("placeholder"), minLines = 1)
                        PillButton(w.word(if (busy) "sending" else "send"), send, kind = ButtonKind.Dark, enabled = ready, height = 48.dp)
                    }
                }
                if (error != null) Notice(error)
                if (said != null) Notice(said, ok = true)
                if (asking != null) Ask(asking, store, busy, w, ask, share, end, report) else Actions(doc, again, w, ask)
                Text(w.word("safe"), style = T.small.copy(color = C.muted))
            }
            else -> Loading()
        }
    }
}

@Composable
private fun Head(store: ChatStore, doc: ChatDoc?, w: ChatWords, nav: Nav) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(44.dp).background(C.night, RoundedCornerShape(12.dp)).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
                Text(store.name.take(1).uppercase(), style = T.title.copy(color = Color.White))
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(w.word("title", mapOf("store" to store.name)), style = T.title, modifier = Modifier.semantics { heading() })
                Online(store.online, w)
            }
        }
        Text(w.word("people", mapOf("store" to store.name)), style = T.small.copy(color = C.muted))
        val g = doc?.listing
        if (g?.id != null) {
            val about = w.word("about", mapOf("title" to g.title))
            if (g.isLive) TextLink(about, { nav.push(Route.Listing(g.id)) }) else Text(about, style = T.label.copy(color = C.muted))
        }
    }
}

@Composable
private fun Messages(store: ChatStore, messages: List<ChatMessage>, teamRead: Int, w: ChatWords, zone: java.time.ZoneId, now: java.time.Instant) {
    val seen = ChatLines.seenId(messages, teamRead)
    // each answer's read out as it comes
    val answer = messages.lastOrNull { !it.mine && !it.isNote }?.let { "${ChatLines.from(it.from, it.name, store.name, w)}: ${it.body}" } ?: ""
    Box { Filled(
        C.bg, Modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(18.dp)),
        round = 18.dp, pad = PaddingValues(12.dp), gap = 12.dp,
    ) {
        val hi = store.greeting
        if (!hi.isNullOrBlank()) Bubble(store.name, null, hi, mine = false)
        messages.forEach { m ->
            if (m.isNote) {
                Text(ChatLines.note(m, store.name, w), style = T.small.copy(color = C.muted), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
            } else {
                Bubble(ChatLines.from(m.from, m.name, store.name, w), ChatLines.whenLine(m.at, zone, now), m.body, m.mine)
                m.warning?.let { ScamWarning(it) }
                if (m.id == seen) Text(w.word("seen"), style = T.small.copy(color = C.muted), textAlign = TextAlign.End, modifier = Modifier.fillMaxWidth())
            }
        }
    }
        Aloud(answer, Modifier.align(Alignment.BottomStart), atFirst = false)
    }
}

@Composable
private fun Bubble(who: String, at: String?, body: String, mine: Boolean) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(listOfNotNull(who.ifEmpty { null }, at?.ifEmpty { null }).joinToString(" · "), style = T.small.copy(color = C.muted))
        SelectionContainer {
            Text(
                body, style = T.body.copy(color = if (mine) Color.White else C.ink),
                modifier = Modifier.widthIn(max = if (LocalAppWindow.current.side) 460.dp else 300.dp).background(if (mine) C.night else C.panel, RoundedCornerShape(18.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
            )
        }
    }
}

@Composable
private fun Actions(doc: ChatDoc?, again: (() -> Unit)?, w: ChatWords, ask: (ChatAsk?) -> Unit) {
    val d = doc ?: return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (d.isOpen && !d.shared) TextLink(w.word("share"), { ask(ChatAsk.Share) })
        if (d.shared) Text(w.word("shared"), style = T.small.copy(color = C.muted))
        if (d.isOpen) TextLink(w.word("end"), { ask(ChatAsk.End) })
        else if (again != null && d.listing.isLive) PillButton(w.word("newChat"), again, kind = ButtonKind.Dark, height = 44.dp)
        if (d.reported) Text(w.word("reported"), style = T.small.copy(color = C.muted))
        else TextLink(w.word("report"), { ask(ChatAsk.Report) }, colour = C.muted)
    }
}

/** Asked on the screen, never in a pop-up. */
@Composable
private fun Ask(
    a: ChatAsk, store: ChatStore, busy: Boolean, w: ChatWords, ask: (ChatAsk?) -> Unit, share: () -> Unit, end: () -> Unit, report: (String, String) -> Unit,
) {
    var reason by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    Filled(C.panel, Modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(16.dp)) {
        when (a) {
            ChatAsk.Share -> {
                Asked(w.word("shareAsk", mapOf("store" to store.name)), style = T.body)
                PillButton(w.word("shareYes"), share, kind = ButtonKind.Dark, enabled = !busy, modifier = Modifier.fillMaxWidth())
                PillButton(w.word("notNow"), { ask(null) }, kind = ButtonKind.White, modifier = Modifier.fillMaxWidth())
            }
            ChatAsk.End -> {
                Asked(w.word("endAsk"), style = T.body)
                PillButton(w.word("endYes"), end, kind = ButtonKind.Dark, enabled = !busy, modifier = Modifier.fillMaxWidth())
                PillButton(w.word("keep"), { ask(null) }, kind = ButtonKind.White, modifier = Modifier.fillMaxWidth())
            }
            ChatAsk.Report -> {
                Asked(w.word("reportLede"), style = T.body)
                w.reasons.forEach { r ->
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 44.dp).selectable(selected = reason == r.key, role = Role.RadioButton) { reason = r.key },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = reason == r.key, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = C.blue))
                        Text(r.label, style = T.body, modifier = Modifier.padding(start = 8.dp))
                    }
                }
                WriteBox(note, { note = it.take(w.limits.note) }, w.word("reportNote"), placeholder = w.word("reportNote"), minLines = 2)
                PillButton(w.word("reportSend"), { report(reason, note) }, kind = ButtonKind.Dark, enabled = !busy && reason.isNotEmpty(), modifier = Modifier.fillMaxWidth())
                PillButton(w.word("notNow"), { ask(null) }, kind = ButtonKind.White, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

/**
 * My Tyrebiter's Chats (migration 137): the member's chats with businesses, latest first, each with its business, its
 * listing, the last thing said and how many answers they haven't read. Kept 12 months after the last message.
 */
@Composable
fun ChatsScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var mine by remember { mutableStateOf<MyChats?>(null) }
    var failed by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            mine = member.api.myChats()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (mine == null) failed = true
            member.words(x)
        }
    }

    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.chat.word("chats"), nav)
        Refreshable(::load) { ChatsContent(mine, failed, shared, nav) { scope.launch { load() } } }
    }
}

/** The member's chats as they're drawn. */
@Composable
fun ChatsContent(mine: MyChats?, failed: Boolean, shared: Shared, nav: Nav, retry: () -> Unit = {}) {
    val w = shared.words.chat
    val zone = LocalZone.current
    val now = LocalNow.current()
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        ScreenHead(w.word("chats") + ".", w.word("chatsLede"))
        when {
            mine != null && mine.chats.isEmpty() -> Empty(w.word("none"), "")
            mine != null -> Column {
                mine.chats.forEach { c -> ChatRow(c, w, zone, now) { nav.push(Route.Chat(c.id)) } }
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
    }
}

@Composable
private fun ChatRow(c: ChatLine, w: ChatWords, zone: java.time.ZoneId, now: java.time.Instant, open: () -> Unit) {
    Column {
        Row(
            Modifier.fillMaxWidth().selectable(selected = false, role = Role.Button, onClick = open).padding(vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.size(44.dp).background(C.night, RoundedCornerShape(12.dp)).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
                Text(c.store.name.take(1).uppercase(), style = T.title.copy(color = Color.White))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(c.store.name, style = T.strong, maxLines = lines(1), overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Text(ChatLines.whenLine(c.lastAt, zone, now), style = T.small.copy(color = C.muted))
                }
                Text(c.title, style = T.label.copy(color = C.ink2), maxLines = lines(1), overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        ChatLines.lastLine(c.last, c.store.name, w), style = if (c.unread > 0) T.strong else T.small.copy(color = C.muted),
                        maxLines = lines(1), overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                    )
                    if (c.unread > 0) {
                        Box(
                            Modifier.padding(start = 8.dp).background(C.blueFill, RoundedCornerShape(50)).padding(horizontal = 7.dp, vertical = 2.dp)
                                .semantics { contentDescription = w.word("unread", mapOf("n" to "${c.unread}")) },
                        ) { Text("${c.unread}", style = T.label.copy(color = Color.White)) }
                    } else if (c.status == "closed") {
                        Tag(w.word("ended"), C.panel2, Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
        HorizontalDivider(color = C.line)
    }
}
