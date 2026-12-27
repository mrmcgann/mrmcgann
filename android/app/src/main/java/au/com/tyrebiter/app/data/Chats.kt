package au.com.tyrebiter.app.data

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * Live chat, the reference site's way (migration 137; register section 86): a member on a live listing of a business whose store
 * is on show chats with the people on its team who answer its inbox, the way the reference site's dealers offer live chat on
 * their listings. Nobody's a bot, and each answer says who on the team wrote it. The app has the buyer's side (the team
 * answers from the dealer dashboard on the website). The words are shared.json's words.chat (src/lib/chatWords.ts), and
 * ChatLines is chatClean(), chatProblem(), chatWhen(), chatFrom(), chatEndedLine() and chatLastLine() on the buyer's side,
 * held by app.json's cases. The iPhone app's kit reads them the same way.
 */

/** Live chat on a live listing while the business has it on (lot_seller_card()'s store.chat). */
@Serializable
data class StoreChat(val greeting: String? = null, val online: Boolean = false)

/** One message (chat_message_doc()): the buyer's, the team's (with its writer's first name), or a note of what happened. */
@Serializable
data class ChatMessage(
    val id: Int = 0,
    val from: String = "note",
    val name: String? = null,
    val body: String = "",
    val kind: String = "text",
    val at: String = "",
    val mine: Boolean = false,
) {
    val isNote: Boolean get() = from == "note"
}

/** The business, as a chat names it: whether anyone on its team is answering now, its greeting, and whether it has it on. */
@Serializable
data class ChatStore(
    val name: String = "",
    val slug: String = "",
    @SerialName("logo_url") val logoUrl: String? = null,
    val colour: String? = null,
    val online: Boolean = false,
    val greeting: String? = null,
    val on: Boolean = true,
)

/** A chat as the member's side has it (chat_doc()), with its messages after the last the app had. */
@Serializable
data class ChatDoc(
    val id: Int = 0,
    val status: String = "open",
    @SerialName("closed_by") val closedBy: String? = null,
    val shared: Boolean = false,
    val store: ChatStore = ChatStore(),
    val listing: Listing = Listing(),
    val read: Read = Read(),
    val reported: Boolean = false,
    val messages: List<ChatMessage> = emptyList(),
    /** The newest message's number, so the next question is for what's after it. */
    val last: Int = 0,
) {
    val isOpen: Boolean get() = status == "open"

    @Serializable
    data class Listing(val id: Long? = null, val title: String = "", val status: String? = null, @SerialName("cover_url") val coverUrl: String? = null) {
        val isLive: Boolean get() = id != null && status == "live"
    }

    /** How far each side has read. */
    @Serializable
    data class Read(val buyer: Int = 0, val team: Int = 0)
}

/** A listing's chat for the member (chat_open()): whether they can start one and why not, the business, their open one. */
@Serializable
data class ChatOpen(val can: Boolean = false, val why: String? = null, val store: ChatStore? = null, val chat: ChatDoc? = null)

/** A chat in the member's list (my_chats()). */
@Serializable
data class ChatLine(
    val id: Int = 0,
    val status: String = "open",
    val lot: Long? = null,
    val title: String = "",
    @SerialName("cover_url") val coverUrl: String? = null,
    @SerialName("last_at") val lastAt: String = "",
    val unread: Int = 0,
    val store: ChatStore = ChatStore(),
    val last: Last? = null,
) {
    @Serializable
    data class Last(val from: String = "note", val name: String? = null, val body: String = "", val kind: String = "text")
}

/** The member's chats (GET /api/chats). */
@Serializable
data class MyChats(val unread: Int = 0, val chats: List<ChatLine> = emptyList())

/** Live chat's words (shared.json's words.chat). */
@Serializable
data class ChatWords(
    val limits: Limits = Limits(),
    /** The buyer's words by key ("button": "Chat with {store}"), their blanks filled by [word]. */
    val words: Map<String, String> = emptyMap(),
    /** Why someone can't start a chat, by chat_why_not()'s reason ("off", "blocked"). */
    val why: Map<String, String> = emptyMap(),
    /** What's wrong, when someone reports a chat, in the order they're offered. */
    val reasons: List<Reason> = emptyList(),
    /** The functions' own sentences, with their blanks ("fromTeam": "{name} at {store}"). */
    val lines: Map<String, String> = emptyMap(),
) {
    /** How often a chat that's open asks what's new, and how long a message or a report's words can be. */
    @Serializable
    data class Limits(val message: Int = 1000, val note: Int = 500, val idleDays: Int = 30, val poll: Int = 3, val pollQuiet: Int = 10, val quietAfter: Int = 120)

    @Serializable
    data class Reason(val key: String = "", val label: String = "")

    /** One of the buyer's words, with its blanks filled ("{store}"). */
    fun word(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(words[key] ?: "", blanks)

    /** Why they can't chat, in words (off when the reason isn't known). */
    fun whyLine(why: String?): String = this.why[why ?: "off"] ?: this.why["off"] ?: ""
}

/** The buyer's side of live chat's sums and sentences, as the website says them. */
object ChatLines {
    /** A message as the database keeps it (chat_clean()). */
    fun clean(s: String): String {
        var t = s.replace("\r\n", "\n").replace("\r", "\n").replace("\t", " ")
        t = buildString {
            t.codePoints().forEach { c -> if (!(c <= 0x08 || c in 0x0B..0x1F || c == 0x7F)) appendCodePoint(c) }
        }
        while (t.contains("\n\n\n")) t = t.replace("\n\n\n", "\n\n")
        return t.trim(' ', '\n')
    }

    /** How long it is as the database counts it: characters (an emoji is one, a flag two). */
    fun length(s: String): Int = s.codePointCount(0, s.length)

    /** What's wrong with a message (chat_body_check()), null when nothing is. */
    fun problem(body: String, words: ChatWords): String? {
        val t = clean(body)
        if (t.isEmpty()) return words.lines["empty"]
        if (length(t) > words.limits.message) return words.lines["tooLong"]
        return null
    }

    /** Who wrote a message, as the buyer reads it: "You", "Sam at Westside Trucks", or the business's name alone. */
    fun from(from: String, name: String?, store: String, words: ChatWords): String = when (from) {
        "team" -> name?.let { MemberWords.fill(words.lines["fromTeam"] ?: "", mapOf("name" to it, "store" to store)) } ?: store
        "buyer" -> words.word("you")
        else -> ""
    }

    /** How a chat ended, as the buyer reads it. */
    fun ended(by: String?, store: String, words: ChatWords): String {
        val key = when (by) {
            "buyer" -> "endedYou"
            "team" -> "endedStore"
            "staff" -> "endedStaff"
            "idle" -> "endedIdle"
            else -> "ended"
        }
        return MemberWords.fill(words.lines[key] ?: "", mapOf("store" to store))
    }

    /** What happened, between the messages: how it ended, or the buyer's details shared (and what they were). */
    fun note(m: ChatMessage, store: String, words: ChatWords): String = when (m.kind) {
        "ended" -> ended(m.body, store, words)
        "shared" -> words.word("shared") + "\n" + m.body
        else -> m.body
    }

    /** The last thing said, in the list: "You: …", "Sam: …", or what happened. */
    fun lastLine(last: ChatLine.Last?, store: String, words: ChatWords): String {
        val m = last ?: return ""
        if (m.kind == "ended") return ended(m.body, store, words)
        if (m.kind == "shared") return words.word("shared")
        val who = if (m.from == "team") m.name ?: store else words.word("you")
        return "$who: ${m.body}"
    }

    private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    /** When a message was sent, on the reader's own clock: "3:04 pm", "Yesterday, 3:04 pm", "22 Dec, 3:04 pm", "22 Dec 2025, 3:04 pm". */
    fun whenLine(iso: String, zone: ZoneId, now: Instant = Instant.now()): String {
        val t = Words.instant(iso) ?: return ""
        val a = t.atZone(zone)
        val n = now.atZone(zone)
        val h = a.hour
        val time = "${if (h % 12 == 0) 12 else h % 12}:${a.minute.toString().padStart(2, '0')} ${if (h < 12) "am" else "pm"}"
        val back = ChronoUnit.DAYS.between(LocalDate.of(a.year, a.monthValue, a.dayOfMonth), LocalDate.of(n.year, n.monthValue, n.dayOfMonth))
        return when {
            back == 0L -> time
            back == 1L -> "Yesterday, $time"
            a.year == n.year -> "${a.dayOfMonth} ${MONTHS[a.monthValue - 1]}, $time"
            else -> "${a.dayOfMonth} ${MONTHS[a.monthValue - 1]} ${a.year}, $time"
        }
    }

    /** Their last message that the business has read, for "Seen" under it. */
    fun seenId(messages: List<ChatMessage>, teamRead: Int): Int? {
        val mine = messages.lastOrNull { it.mine && !it.isNote } ?: return null
        return if (teamRead >= mine.id) mine.id else null
    }

    /** Messages put together: what was there, then what's new (each once, in order). */
    fun merge(had: List<ChatMessage>, new: List<ChatMessage>): List<ChatMessage> {
        val seen = had.map { it.id }.toSet()
        return (had + new.filter { it.id !in seen }).sortedBy { it.id }
    }
}

/** The member's chats, latest first. */
suspend fun TyrebiterApi.myChats(): MyChats = decode(MyChats.serializer(), call("GET", "/api/chats"))

/** A listing's chat for the member: whether they can start one, the business, and their open one. */
suspend fun TyrebiterApi.chatOpen(lot: Long): ChatOpen = decode(ChatOpen.serializer(), call("GET", "/api/chats/lot/$lot"))

/** A chat started with its first message (or the message added to their open one about the listing). */
suspend fun TyrebiterApi.startChat(lot: Long, body: String): ChatDoc =
    decode(ChatDoc.serializer(), call("POST", "/api/chats", buildJsonObject { put("lotId", lot); put("body", body) }))

/** A chat, with only its messages after `after` (all of them without it); what they've seen is marked. */
suspend fun TyrebiterApi.readChat(id: Int, after: Int? = null): ChatDoc =
    decode(ChatDoc.serializer(), call("GET", "/api/chats/$id" + if (after != null && after > 0) "?after=$after" else ""))

/** A message written in it. */
suspend fun TyrebiterApi.sendChat(id: Int, body: String, after: Int): ChatDoc =
    chatOp(id, buildJsonObject { put("op", "send"); put("body", body); put("after", after) })

/** Ended: nothing more can be written in it. */
suspend fun TyrebiterApi.closeChat(id: Int, after: Int): ChatDoc = chatOp(id, buildJsonObject { put("op", "close"); put("after", after) })

/** Their mobile and email shared with the business, once. */
suspend fun TyrebiterApi.shareChat(id: Int, after: Int): ChatDoc = chatOp(id, buildJsonObject { put("op", "share"); put("after", after) })

/** Reported to our team: what's wrong, and in their words. */
suspend fun TyrebiterApi.reportChat(id: Int, reason: String, note: String, after: Int): ChatDoc =
    chatOp(id, buildJsonObject { put("op", "report"); put("reason", reason); put("note", note); put("after", after) })

private suspend fun TyrebiterApi.chatOp(id: Int, body: JsonObject): ChatDoc = decode(ChatDoc.serializer(), call("POST", "/api/chats/$id", body))
