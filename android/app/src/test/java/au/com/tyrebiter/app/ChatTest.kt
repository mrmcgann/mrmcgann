package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ChatDoc
import au.com.tyrebiter.app.data.ChatLine
import au.com.tyrebiter.app.data.ChatLines
import au.com.tyrebiter.app.data.ChatMessage
import au.com.tyrebiter.app.data.ChatOpen
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.MyChats
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StoreChat
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.chatOpen
import au.com.tyrebiter.app.data.closeChat
import au.com.tyrebiter.app.data.myChats
import au.com.tyrebiter.app.data.readChat
import au.com.tyrebiter.app.data.reportChat
import au.com.tyrebiter.app.data.sendChat
import au.com.tyrebiter.app.data.shareChat
import au.com.tyrebiter.app.data.startChat
import au.com.tyrebiter.app.ui.Route
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.ZoneId

/**
 * Live chat (migration 137): the API's answers as they're saved, the buyer's side of the website's sums and sentences
 * (tests/fixtures/words/app.json's chat cases), the routes the website's links and alerts open, and the calls. The iPhone
 * kit's ChatTests read the same.
 */
class ChatTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words = shared.words.chat
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun theAnswersRead() {
        val chat = json.decodeFromString(ChatDoc.serializer(), fixture("chat.json"))
        assertTrue(chat.isOpen && chat.shared && chat.last == 34 && chat.read.team == 34)
        assertEquals("Westside Trucks", chat.store.name)
        assertTrue(chat.store.online)
        assertEquals("Hi! Ask us anything about our cars.", chat.store.greeting)
        assertTrue(chat.listing.isLive)
        assertEquals(listOf("buyer", "buyer", "team", "note"), chat.messages.map { it.from })
        assertEquals("Sam", chat.messages[2].name)
        val opened = json.decodeFromString(ChatOpen.serializer(), fixture("chat-open.json"))
        assertTrue(opened.can && opened.chat?.id == 9)
        val mine = json.decodeFromString(MyChats.serializer(), fixture("chats.json"))
        assertEquals("shared", mine.chats.first().last?.kind)
        // the listing says the business has it on, and its greeting
        assertEquals(StoreChat("Hi! Ask us anything about our cars.", true), TyrebiterApi.parseListing(fixture("lot-chat.json")).bundle.seller?.store?.chat)
        assertNull(TyrebiterApi.parseListing(fixture("lot-branded.json")).bundle.seller?.store?.chat)
        val none = json.decodeFromString(ChatOpen.serializer(), """{"can":false,"why":"blocked","store":null,"chat":null}""")
        assertFalse(none.can)
        assertTrue(words.whyLine(none.why).contains("still email them"))
    }

    @Test fun theSumsAndSentencesAreTheWebsites() {
        assertEquals(listOf(1000, 3, 10, 120), listOf(words.limits.message, words.limits.poll, words.limits.pollQuiet, words.limits.quietAfter))
        assertEquals("Chat with Westside Trucks", words.word("button", mapOf("store" to "Westside Trucks")))
        assertEquals(listOf("scam", "abuse", "spam", "other"), words.reasons.map { it.key })
        assertTrue(list("chatClean").size >= 9)
        for (c in list("chatClean")) assertEquals("$c", c.str("out"), ChatLines.clean(c.str("text").orEmpty()))
        for (c in list("chatProblem")) assertEquals("$c", c.str("out"), ChatLines.problem(c.str("text").orEmpty(), words))
        for (c in list("chatWhen")) {
            assertEquals("$c", c.str("out"), ChatLines.whenLine(c.str("iso").orEmpty(), ZoneId.of(c.str("zone")), Words.instant(c.str("now"))!!))
        }
        val from = list("chatFrom").filter { it.str("side") == "buyer" }
        assertTrue(from.size >= 3)
        for (c in from) {
            val m = c.getValue("m").jsonObject
            assertEquals("$c", c.str("out"), ChatLines.from(m.str("from").orEmpty(), m.str("name"), c.str("store").orEmpty(), words))
        }
        val ended = list("chatEndedLine").filter { it.str("side") == "buyer" }
        assertTrue(ended.size >= 4)
        for (c in ended) assertEquals("$c", c.str("out"), ChatLines.ended(c.str("by"), c.str("store").orEmpty(), words))
        val lines = list("chatLastLine").filter { it.str("side") == "buyer" }
        assertTrue(lines.size >= 3)
        for (c in lines) {
            val l = c["last"]?.takeUnless { it is JsonNull }?.jsonObject
            val last = l?.let { ChatLine.Last(it.str("from").orEmpty(), it.str("name"), it.str("body").orEmpty(), it.str("kind") ?: "text") }
            assertEquals("$c", c.str("out"), ChatLines.lastLine(last, c.str("store").orEmpty(), words))
        }
        // "Seen" under their last one once the business has read that far, and what's new added once each
        val chat = json.decodeFromString(ChatDoc.serializer(), fixture("chat.json"))
        assertEquals(32, ChatLines.seenId(chat.messages, chat.read.team))
        assertNull(ChatLines.seenId(chat.messages, 31))
        val more = ChatLines.merge(chat.messages, listOf(chat.messages[3], ChatMessage(35, "team", "Sam", "See you then.")))
        assertEquals(listOf(31, 32, 33, 34, 35), more.map { it.id })
        assertEquals(listOf(4, 2), listOf(ChatLines.length("😀 ok"), ChatLines.length("🇦🇺")))
    }

    @Test fun theRoutes() {
        assertEquals(Route.Chats, Route.fromLink("/account/chats"))
        assertEquals(Route.Chat(9), Route.fromLink("/account/chats/9"))
        assertEquals(Route.Chat(12), Route.fromLink("https://tyrebiter.com.au/account/chats/12"))
        assertNull(Route.fromLink("/account/chats/x"))
        assertNull(Route.fromLink("/dealer/chat?c=9"))
        for (r in listOf(Route.Chats, Route.Chat(9), Route.LotChat(10716))) assertEquals(r, Route.from(r.key))
        assertEquals(au.com.tyrebiter.app.ui.Tab.Account, Route.Chat(9).home)
        assertNull(Route.LotChat(10716).home)
    }

    @Test fun theCalls() = runBlocking {
        val doc = fixture("chat.json")
        val fake = FakeApi { r ->
            when {
                r.token != "a1" -> 401 to """{"error":"Log in to chat."}"""
                r.path == "/api/chats" && r.method == "GET" -> 200 to """{"unread":0,"chats":[]}"""
                r.path.startsWith("/api/chats/lot/") -> 200 to """{"can":true,"why":null,"store":null,"chat":null}"""
                else -> 200 to doc
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        assertTrue(api.myChats().chats.isEmpty())
        assertTrue(api.chatOpen(10716).can)
        api.startChat(10716, "Is it still available?")
        api.readChat(9)
        api.readChat(9, 34)
        api.sendChat(9, "Saturday works", 34)
        api.shareChat(9, 34)
        api.closeChat(9, 34)
        api.reportChat(9, "scam", "A gift card deposit.", 34)
        val sent = fake.requests
        assertEquals(listOf("/api/chats", "/api/chats/lot/10716", "/api/chats", "/api/chats/9", "/api/chats/9?after=34", "/api/chats/9", "/api/chats/9", "/api/chats/9", "/api/chats/9"), sent.map { it.path })
        assertEquals(Triple("POST", "10716", "Is it still available?"), Triple(sent[2].method, sent[2].str("lotId"), sent[2].str("body")))
        assertEquals(listOf("send", "34"), listOf(sent[5].str("op"), sent[5].str("after")))
        assertEquals(listOf("share", "close", "report"), listOf(sent[6].str("op"), sent[7].str("op"), sent[8].str("op")))
        assertEquals(listOf("scam", "A gift card deposit."), listOf(sent[8].str("reason"), sent[8].str("note")))
    }
}
