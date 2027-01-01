package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CrashBox
import au.com.tyrebiter.app.data.CrashReport
import au.com.tyrebiter.app.data.Crashes
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch

/** What's told of a crash (data/Crash.kt): what went wrong and where, never who or what was on the screen, and it isn't lost when there's no time to say so. */
class CrashTest {
    private fun fields(text: String) = Json.parseToJsonElement(text).jsonObject.mapValues { it.value.jsonPrimitive.content }

    @Test fun aCrashSaysWhatWentWrongAndWhere() {
        val e = IllegalStateException("No listing 12", NullPointerException("price"))
        val f = fields(Crashes.of(e, "/app/lot", "2.0.0").text())
        // (the names the API reads: POST /api/errors)
        assertEquals(setOf("app", "k", "n", "m", "s", "p", "v"), f.keys)
        assertEquals(listOf("android", "crash", "IllegalStateException", "No listing 12", "/app/lot", "2.0.0"), listOf("app", "k", "n", "m", "p", "v").map { f[it] })
        assertTrue(f.getValue("s").contains("at au.com.tyrebiter.app.CrashTest.aCrashSaysWhatWentWrongAndWhere"))
        assertTrue(f.getValue("s").contains("Caused by: java.lang.NullPointerException: price"))
        // one that says nothing still says so, and one with no end to it is cut to what the API takes
        assertEquals("No reason given", fields(Crashes.of(RuntimeException(), "/app", "2.0.0").text())["m"])
        val long = CrashReport("StackOverflowError", "x".repeat(9_000), "\tat a.b.c(\"d\")\n".repeat(4_000), "/app/lot", "2.0.0").text()
        assertTrue(long.length in 4_000..8_000)
        assertEquals(500, fields(long).getValue("m").length)
    }

    @Test fun whatTheyTypedIsNeverPartOfIt() {
        fun of(e: Throwable) = Crashes.of(e, "/app/list", "2.0.0").text()
        val typed = listOf(
            runCatching { "0412 secret".toInt() }, runCatching { java.time.LocalDate.parse("secret") }, runCatching { java.net.URI("secret words") },
            runCatching { Json.decodeFromString<Map<String, Int>>("{\"name\": \"secret\"}") }, runCatching { error("Key \"secret\" was already used.\nsecret") },
        ).map { it.exceptionOrNull()!! }
        // as it is, inside another that passes it on, and with something else to say besides
        for (e in typed) for (x in listOf(e, RuntimeException(e), RuntimeException("Unable to start activity: $e", e), IllegalStateException("No listing", RuntimeException(e)))) assertFalse(x.toString(), of(x).contains("secret"))
        assertEquals(listOf("It couldn't read something", "Key \"…\" was already used."), listOf(typed[0], typed[4]).map { Crashes.said(it) })
        assertEquals("NumberFormatException", fields(of(typed[0]))["n"])
        // and the last thing that led to it is there, however many passed it on
        val f = fields(of((1..5).fold(NullPointerException("price") as Throwable) { e, _ -> RuntimeException(e) }))
        assertEquals("java.lang.RuntimeException: java.lang.RuntimeException", f.getValue("s").lines().first())
        assertTrue(f.getValue("s").contains("Caused by: java.lang.NullPointerException: price\nat ")); assertTrue(f.getValue("s").lines().size in 20..25)
    }

    @Test fun onlyTheScreensNameIsSaid() {
        assertEquals("/app/lot", Crashes.page("Discover 2 lot:12:bid"))
        assertEquals("/app/results", Crashes.page("Discover 1 results:Utes near me\u0000cat=cars&q=secret words"))
        assertEquals("/app/recently-viewed", Crashes.page("Account 2 recently-viewed"))
        assertEquals("/app/watchlists", Crashes.page("Watchlists 1"))
        assertEquals("/app/", Crashes.page(""))
    }

    @Test fun oneThatStoppedAnsweringSaysWhatItWasDoing() {
        val trace = """
            ----- pid 4321 at 2027-01-01 10:00:00 -----
            Cmd line: au.com.tyrebiter.app

            "Signal Catcher" daemon prio=10 tid=6 Runnable
              at nothing.of.interest(Here.java:1)

            "main" prio=5 tid=1 Blocked
              | group="main" sCount=1 ucsCount=0 flags=1 obj=0x72 self=0xb4
              native: #00 pc 0004b  /apex/libc.so (syscall+27)
              at au.com.tyrebiter.app.data.Copies.read(Steady.kt:301)
              - waiting to lock <0x0e> (a java.lang.Object) held by thread 31
              at au.com.tyrebiter.app.ui.AppKt.TyrebiterApp(App.kt:96)

            "OkHttp" prio=5 tid=31 Native
              at somewhere.else(There.java:2)
        """.trimIndent()
        val f = fields(Crashes.frozen(trace, "/app/discover", "2.0.0").text())
        assertEquals(listOf("frozen", "Frozen", "/app/discover"), listOf("k", "n", "p").map { f[it] })
        assertEquals(listOf("native: #00 pc 0004b  /apex/libc.so (syscall+27)", "at au.com.tyrebiter.app.data.Copies.read(Steady.kt:301)", "at au.com.tyrebiter.app.ui.AppKt.TyrebiterApp(App.kt:96)"), f.getValue("s").lines())
        // (Android doesn't always keep one)
        assertEquals("", Crashes.main("")); assertEquals("", fields(Crashes.frozen(null, "/app", "2.0.0").text())["s"])
        assertEquals("No reason given", fields(Crashes.beneath(null, "/app", "2.0.0").text())["m"])
    }

    @Test fun itsKeptUntilItsBeenTold() {
        val file = File.createTempFile("crash", ".json").apply { delete() }
        val report = Crashes.of(IllegalStateException("No listing 12"), "/app/lot", "2.0.0")
        val told = mutableListOf<String>()

        // told there and then, and nothing's left
        CrashBox(file) { told += it; true }.crashed(report)
        assertEquals(listOf(report.text()), told); assertFalse(file.exists())

        // nobody there: it's said the next time the app opens, and only once
        CrashBox(file) { throw IOException("no network") }.crashed(report)
        assertTrue(file.exists())
        CrashBox(file) { false }.left()
        assertTrue(file.exists())
        CrashBox(file) { told += it; true }.apply { left(); left() }
        assertEquals(listOf(report.text(), report.text()), told); assertFalse(file.exists())

        // an answer that never comes doesn't keep the app from closing
        val never = CountDownLatch(1)
        val from = System.nanoTime()
        CrashBox(file) { never.await(); true }.crashed(report, within = 200)
        assertTrue((System.nanoTime() - from) / 1e6 < 2_000); assertTrue(file.exists())
        never.countDown()
        file.delete()
        // and nowhere to keep it isn't a second crash
        CrashBox(File("/nowhere/at/all.json")) { told += it; true }.crashed(report)
        assertEquals(3, told.size)
    }
}
