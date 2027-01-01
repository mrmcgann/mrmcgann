package au.com.tyrebiter.app.data

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.net.MalformedURLException
import java.net.URISyntaxException
import java.text.ParseException
import java.time.DateTimeException
import kotlin.concurrent.thread

// What stopped the app, told to our own API (POST /api/errors), so that we know it keeps crashing before anybody has to write in (CLAUDE.md,
// "Early warning"): what went wrong, where in the code, which of the app's screens it was on, and which version it was. Never who, nor what
// was on the screen; and the API takes out anything that looks personal before it keeps any of it. Nothing here is Android's own but a
// file, so the tests run it as it is: CrashWatch.kt is what notices.

/** One of them. [page] is the screen by its name alone ("/app/lot"); [kind] is "crash", or "frozen" when it stopped answering and was closed. */
data class CrashReport(val name: String, val message: String, val stack: String, val page: String, val version: String, val kind: String = "crash") {
    /** As the API reads it: never more than it takes (8,000 characters, and a stack is the only long part). */
    fun text(): String {
        var most = 5_000
        while (true) {
            val text = buildJsonObject {
                put("app", "android")
                put("k", kind)
                put("n", name.take(120))
                put("m", message.take(500).ifBlank { "No reason given" })
                put("s", stack.take(most))
                put("p", page)
                put("v", version)
            }.toString()
            if (text.length <= 7_500 || most < 500) return text
            most -= 500
        }
    }
}

object Crashes {
    /** What the code threw, and everything that led to it. */
    fun of(e: Throwable, page: String, version: String) =
        CrashReport(e.javaClass.name.substringAfterLast('.').ifEmpty { "Crash" }, said(e), steps(e), page, version)

    private val quoted = Regex("\"[^\"]*\"")

    /**
     * What it says went wrong. One that couldn't read something says what it was, which can be what somebody typed, or an answer of ours with
     * their name in it: that's left out, and so is anything else it quotes.
     */
    fun said(e: Throwable): String = when (e) {
        is SerializationException, is NumberFormatException, is DateTimeException, is ParseException, is URISyntaxException, is MalformedURLException -> "It couldn't read something"
        else -> {
            // (one that only passes another on says what that one said)
            val own = e.cause?.let { e.message.orEmpty().replace(it.toString(), it.javaClass.name) } ?: e.message.orEmpty()
            own.lineSequence().first().replace(quoted, "\"…\"").trim()
        }
    }

    /** Where it was: each that led to it with its last few steps (the API keeps the first 25 lines). */
    private fun steps(e: Throwable): String {
        val all = generateSequence(e) { it.cause }.take(8).toList()
        return (if (all.size > 1) listOf(all.first(), all.last()) else all).joinToString("\n") { x ->
            val first = if (x === e) "" else "Caused by: "
            (listOf("$first${x.javaClass.name}: ${said(x)}") + x.stackTrace.take(if (all.size > 1) 11 else 24).map { "at $it" }).joinToString("\n")
        }
    }

    /** It stopped answering, and Android (or whoever had it) closed it: [trace] is what each part of it was doing. */
    fun frozen(trace: String?, page: String, version: String) =
        CrashReport("Frozen", "It stopped answering, and was closed", main(trace.orEmpty()), page, version, "frozen")

    /** Something underneath our own code fell over, and [said] is all Android knows. */
    fun beneath(said: String?, page: String, version: String) = CrashReport("Native crash", said.orEmpty(), "", page, version)

    /** What the part that draws was doing, from a trace of all of them: its own lines, the first 25. */
    fun main(trace: String): String = trace.lineSequence().dropWhile { !it.startsWith("\"main\"") }.drop(1).takeWhile { it.isNotBlank() }
        .map { it.trim() }.filter { it.startsWith("at ") || it.startsWith("native: ") }.take(25).joinToString("\n")

    /** The screen that's showing by its name alone, from what Steady's told ("Discover 2 lot:12": its tab, how deep, which): never which listing, or what they searched for. */
    fun page(showing: String): String {
        val parts = showing.split(' ', limit = 3)
        return "/app/" + parts.getOrElse(2) { "" }.takeWhile { it.isLetterOrDigit() || it == '-' }.ifEmpty { parts[0].lowercase() }
    }
}

/**
 * Keeps one until it's been told: in a file first, in case there's no time for more, then [send] straight away, since an app that crashes as
 * it opens never gets another chance. Whatever's left is sent the next time it opens.
 */
class CrashBox(private val file: File, private val send: (String) -> Boolean) {
    /** It's crashed, and there's no more than [within] milliseconds to say so. */
    fun crashed(report: CrashReport, within: Long = 2_500) {
        val text = report.text()
        runCatching { file.writeText(text) }
        runCatching { thread(isDaemon = true) { tell(text) }.join(within) }
    }

    /** What's left from last time, if there is any. */
    fun left() {
        runCatching { if (file.exists()) tell(file.readText()) }
    }

    /** One that's only heard of now (Android's own record of it). */
    fun heard(report: CrashReport): Boolean = runCatching { send(report.text()) }.getOrDefault(false)

    private fun tell(text: String) {
        if (runCatching { send(text) }.getOrDefault(false)) file.delete()
    }
}
