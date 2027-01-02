package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ChatDoc
import au.com.tyrebiter.app.data.DisputeMessage
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.MessageWarning
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.SellerQuestion
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.answerWarning
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * A message that reads like a known scam (migration 186): what the API sends with it, what's said about it (the website's own lines, in its order:
 * tests/fixtures/words/app.json's scamLines cases), and the two answers. The iPhone kit's ScamTests read the same.
 */
class ScamTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject.getValue("scamLines").jsonArray.map { it.jsonObject }
    private val words = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words.scam

    @Test fun whatItReadsLike() {
        assertTrue(cases.size >= 4)
        for (c in cases) {
            fun list(k: String) = c.getValue(k).jsonArray.map { it.jsonPrimitive.content }
            assertEquals("$c", list("out"), words.lines(list("signs")))
        }
        assertTrue(words.lines(listOf("weather")).isEmpty() && words.lines(emptyList()).isEmpty())
        for (w in listOf(words.head, words.report, words.fine, words.reported, words.saidFine, words.why, words.advice)) assertTrue(w.isNotEmpty())
    }

    @Test fun itComesWithTheMessageItIsAbout() {
        val chat = json.decodeFromString(
            ChatDoc.serializer(),
            """{"id":9,"role":"buyer","status":"open","store":{"name":"Westside Trucks"},"listing":{"title":"Ute"},"last":2,"messages":[
            {"id":1,"from":"buyer","body":"Is it still for sale?","mine":true,"warning":null},
            {"id":2,"from":"team","body":"Yes. Upgrade your PayID first.","mine":false,"warning":{"id":41,"signs":["payid"],"reported":false}}]}""",
        )
        assertNull(chat.messages[0].warning)
        assertEquals(MessageWarning(41, listOf("payid")), chat.messages[1].warning)
        val asked = json.decodeFromString(SellerQuestion.serializer(), """{"id":"q1","lot_id":7,"title":"Ute","question":"Text me","status":"open","warning":{"id":5,"signs":["elsewhere"],"reported":true}}""")
        assertEquals(MessageWarning(5, listOf("elsewhere"), reported = true), asked.warning)
        val said = json.decodeFromString(DisputeMessage.serializer(), """{"id":3,"role":"seller","body":"Pay the courier first","mine":false,"warning":{"id":6,"signs":["courier"]}}""")
        assertEquals(listOf("courier"), said.warning?.signs)
        assertEquals(8L, json.decodeFromString(PurchaseDetail.serializer(), """{"note_warning":{"id":8,"signs":["payid"]}}""").noteWarning?.id)
        // an API from before it says nothing of it
        assertTrue(json.decodeFromString(ChatDoc.serializer(), File("../../tests/fixtures/api/chat.json").readText()).messages.all { it.warning == null })
    }

    @Test fun theTwoAnswers() = runBlocking {
        val fake = FakeApi { r -> 200 to if ("fine" in r.body.orEmpty()) """{"id":41,"state":"fine"}""" else """{"id":41,"state":"reported"}""" }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        assertEquals("fine", api.answerWarning(41, report = false))
        assertEquals("reported", api.answerWarning(41, report = true))
        assertEquals(listOf("POST /api/messages/warnings/41", "POST /api/messages/warnings/41"), fake.requests.map { "${it.method} ${it.path}" })
    }
}
