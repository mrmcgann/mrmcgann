package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Connection
import au.com.tyrebiter.app.data.SpinJob
import au.com.tyrebiter.app.data.SpinListing
import au.com.tyrebiter.app.data.SpinPost
import au.com.tyrebiter.app.data.SpinSender
import au.com.tyrebiter.app.data.SpinStore
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.WaitingSpin
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Base64

/** Spins taken with this device that haven't been sent (build 17): kept until they are, one at a time, whatever the connection's
 *  doing, and never another member's. The iPhone app's tests are the same. */
class SpinQueueTest {
    @get:Rule val folder = TemporaryFolder()

    /** The API as the queue sees it, saying what it was sent. */
    private class Post(override var user: String? = "sally") : SpinPost {
        var lots = listOf(SpinListing(7, "2021 Toyota HiLux SR5", stockRef = "AB-12"), SpinListing(9, "2018 Ford Ranger"))
        val did = mutableListOf<String>()
        /** What goes wrong, by what's asked for ("send 7"), and how many times. */
        val fails = mutableMapOf<String, MutableList<ApiFailure>>()
        private fun ask(what: String) {
            did += what
            fails[what]?.removeFirstOrNull()?.let { throw it }
        }
        override suspend fun listings(): List<SpinListing> { ask("listings"); return lots }
        override suspend fun send(lot: Long, pictures: List<File>, reverse: Boolean, gone: (Float) -> Unit) {
            gone(0.5f)
            ask("send $lot ${pictures.joinToString("") { it.readText() }}${if (reverse) " reversed" else ""}")
        }
        override suspend fun blur(lot: Long) = ask("blur $lot")
    }

    private var connection = Connection()
    private var wifiOnly = false
    private val post = Post()
    private val store by lazy { SpinStore(folder.root.resolve("spins")) }
    private val sender by lazy { SpinSender(store, post, { connection }) { wifiOnly } }

    private suspend fun taken(id: String, lot: Long?, words: String, stock: String? = null, blur: Boolean = false, reverse: Boolean = false, at: Long = 1) {
        val taking = store.taking()
        val files = words.map { c -> File(taking, "$c.jpg").apply { if (!exists()) writeText("$c") } }
        sender.add(WaitingSpin(id, "sally", lot, stock = stock, blur = blur, reverse = reverse, takenAt = at), files)
    }

    @Test fun eachGoesInTheOrderItWasTakenThenItsBlur() = runBlocking {
        // the second picture twice, in a gap's place
        taken("one", 7, "abbc", blur = true, at = 1)
        taken("two", 9, "xyz", reverse = true, at = 2)
        assertEquals(listOf("one", "two"), sender.waiting.value.map { it.id })
        assertEquals(4, sender.waiting.value[0].pictures)
        assertEquals(SpinSender.End.Done, sender.run())
        assertEquals(listOf("send 7 abbc", "blur 7", "send 9 xyz reversed"), post.did)
        assertTrue(sender.waiting.value.isEmpty() && sender.now.value == null)
        // nothing's left on the device but the folder the camera uses
        assertEquals(emptyList<WaitingSpin>(), store.all())
        assertEquals(9L, sender.sent.value?.lot)
    }

    @Test fun theyWaitForAConnectionAndForWifiIfTheyreToldTo() = runBlocking {
        taken("one", 7, "abc")
        connection = Connection(online = false, wifi = false)
        assertEquals(SpinJob.State.Offline, sender.state(sender.waiting.value[0]).first)
        assertEquals(SpinSender.End.Later, sender.run())
        connection = Connection(online = true, wifi = false)
        wifiOnly = true
        assertEquals(SpinJob.State.Wifi, sender.state(sender.waiting.value[0]).first)
        assertEquals(SpinSender.End.Wifi, sender.run())
        assertTrue(post.did.isEmpty())
        // "Send it now", this once
        sender.again(sender.waiting.value[0])
        assertEquals(SpinSender.End.Done, sender.run())
        assertEquals(listOf("send 7 abc"), post.did)
    }

    @Test fun oneOfSomethingThatIsntListedWaitsForItsStockNumber() = runBlocking {
        taken("one", null, "abc", stock = " new-9 ")
        assertEquals(SpinSender.End.Listing, sender.run())
        assertEquals(listOf("listings"), post.did)
        post.lots += SpinListing(12, "2024 Isuzu D-Max", stockRef = "NEW-9")
        assertEquals(SpinSender.End.Done, sender.run())
        assertEquals(listOf("listings", "listings", "send 12 abc"), post.did)
        assertEquals("2024 Isuzu D-Max", sender.sent.value?.title)
    }

    @Test fun whatsRefusedStopsWithTheApisWordsAndTheRestStillGo() = runBlocking {
        taken("one", 7, "abc", at = 1)
        taken("two", 9, "xyz", at = 2)
        post.fails["send 7 abc"] = mutableListOf(ApiFailure(403, "360° spins come with a dealer package."))
        assertEquals(SpinSender.End.Done, sender.run())
        assertEquals(listOf("send 7 abc", "send 9 xyz"), post.did)
        val left = sender.waiting.value.single()
        assertTrue(left.stopped && left.why == "360° spins come with a dealer package.")
        assertEquals(SpinJob.State.Stopped, sender.state(left).first)
        // not tried again by itself
        sender.run()
        assertEquals(2, post.did.size)
        sender.again(left)
        assertEquals(SpinSender.End.Done, sender.run())
        assertEquals("send 7 abc", post.did.last())
        assertTrue(sender.waiting.value.isEmpty())
    }

    @Test fun ourOwnFaultsAreTriedAgainAFewTimesFirst() = runBlocking {
        taken("one", 7, "abc")
        post.fails["send 7 abc"] = MutableList(5) { ApiFailure(500, "Something went wrong.") }
        repeat(4) { assertEquals(SpinSender.End.Later, sender.run()) }
        assertTrue(!sender.waiting.value.single().stopped)
        assertEquals(SpinSender.End.Done, sender.run())
        assertTrue(sender.waiting.value.single().stopped)
        // offline part way through isn't a try
        sender.again(sender.waiting.value.single())
        post.fails["send 7 abc"] = mutableListOf(ApiFailure.offline())
        assertEquals(SpinSender.End.Later, sender.run())
        assertEquals(0, sender.waiting.value.single().tries)
        assertEquals(SpinSender.End.Done, sender.run())
    }

    @Test fun aBlurThatDoesntComeOutLeavesTheSpinOnItsListing() = runBlocking {
        taken("one", 7, "abc", blur = true)
        post.fails["blur 7"] = mutableListOf(ApiFailure(422, "We couldn't find what you're selling in enough of the pictures."))
        assertEquals(SpinSender.End.Done, sender.run())
        val left = sender.waiting.value.single()
        assertTrue(left.sent && left.stopped)
        // tried again, only the blur is
        sender.again(left)
        sender.run()
        assertEquals(listOf("send 7 abc", "blur 7", "blur 7"), post.did)
        assertTrue(sender.waiting.value.isEmpty())
        // or left as it is
        taken("two", 9, "xyz", blur = true)
        post.fails["blur 9"] = mutableListOf(ApiFailure(503, "Not now."))
        sender.run()
        sender.remove(sender.waiting.value.single())
        assertTrue(sender.waiting.value.isEmpty())
    }

    @Test fun takenAgainBeforeItsSentOnlyTheNewOneGoes() = runBlocking {
        taken("one", 7, "abc", at = 1)
        taken("other", 9, "xyz", at = 2)
        taken("again", 7, "def", at = 3)
        assertEquals(listOf("other", "again"), sender.waiting.value.map { it.id })
        sender.run()
        assertEquals(listOf("send 9 xyz", "send 7 def"), post.did)
    }

    @Test fun oneMembersSpinsAreNeverAnothers() = runBlocking {
        taken("one", 7, "abc")
        post.user = "ron"
        sender.look()
        assertTrue(sender.waiting.value.isEmpty())
        assertEquals(SpinSender.End.Done, sender.run())
        post.user = null
        assertEquals(SpinSender.End.Done, sender.run())
        assertTrue(post.did.isEmpty())
        post.user = "sally"
        sender.look()
        assertEquals("one", sender.waiting.value.single().id)
        // logged out part way through: it waits for them
        post.fails["send 7 abc"] = mutableListOf(ApiFailure(401, "Log in first."))
        assertEquals(SpinSender.End.Done, sender.run())
        assertTrue(!sender.waiting.value.single().stopped)
    }

    @Test fun whoTheTokensAreFor() {
        val claims = Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"508dd23c","role":"authenticated"}""".toByteArray())
        assertEquals("508dd23c", Tokens("head.$claims.sign", "r").member)
        assertNull(Tokens("not a token", "r").member)
    }
}
