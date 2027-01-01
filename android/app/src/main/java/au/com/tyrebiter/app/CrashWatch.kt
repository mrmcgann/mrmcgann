package au.com.tyrebiter.app

import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.content.edit
import au.com.tyrebiter.app.data.CrashBox
import au.com.tyrebiter.app.data.CrashReport
import au.com.tyrebiter.app.data.Crashes
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Notices when the app crashes, tells us (data/Crash.kt), then lets Android do what it would have: closing it, and its own record in the Play
 * Console. From Android 11 it also asks Android, as the app opens, whether it was closed for having stopped answering, or fell over somewhere
 * underneath our own code: neither leaves it a moment to say so itself.
 */
class CrashWatch(private val app: Application, private val site: String, private val version: String) : Thread.UncaughtExceptionHandler {
    private val before = Thread.getDefaultUncaughtExceptionHandler()
    // (Android never backs this folder up, so one's never told from another device)
    private val box = CrashBox(File(app.noBackupFilesDir, "crash.json"), ::send)

    @Volatile private var page = "/app/opening"

    fun start() {
        Thread.setDefaultUncaughtExceptionHandler(this)
        thread(name = "crashes", isDaemon = true) {
            box.left()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) runCatching { closed().forEach(box::heard) }
        }
    }

    /** Another screen's showing: Android keeps its name with its own record, for if the app's closed on it. */
    fun on(showing: String) {
        val now = Crashes.page(showing)
        if (now == page) return
        page = now
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) runCatching { manager.setProcessStateSummary(now.take(100).toByteArray()) }
    }

    override fun uncaughtException(t: Thread, e: Throwable) {
        runCatching { box.crashed(Crashes.of(e, page, version)) }
        before?.uncaughtException(t, e)
    }

    private val manager get() = app.getSystemService(ActivityManager::class.java)

    @RequiresApi(Build.VERSION_CODES.R)
    private fun closed(): List<CrashReport> {
        val prefs = app.getSharedPreferences("crashes", Context.MODE_PRIVATE)
        val seen = prefs.getLong("seen", 0)
        prefs.edit { putLong("seen", System.currentTimeMillis()) }
        // (the first time it's asked, whatever's there is from before we were asking)
        if (seen == 0L) return emptyList()
        return manager.getHistoricalProcessExitReasons(app.packageName, 0, 8).filter { it.timestamp > seen }.mapNotNull {
            val on = it.processStateSummary?.let(::String) ?: "/app"
            when (it.reason) {
                ApplicationExitInfo.REASON_ANR -> Crashes.frozen(runCatching { it.traceInputStream?.bufferedReader()?.use { r -> r.readText() } }.getOrNull(), on, version)
                ApplicationExitInfo.REASON_CRASH_NATIVE -> Crashes.beneath(it.description, on, version)
                // (one of our own code's has been told already)
                else -> null
            }
        }
    }

    /** Whether the API has it (or won't ever take it: there's no sense in asking again). A client of its own: nothing the app's own calls go through, which may be what fell over. */
    private fun send(text: String): Boolean {
        val http = OkHttpClient.Builder().callTimeout(6, TimeUnit.SECONDS).build()
        val ask = Request.Builder().url("${site.trimEnd('/')}/api/errors").post(text.toRequestBody("application/json".toMediaType())).build()
        return http.newCall(ask).execute().use { it.code < 500 && it.code != 429 }
    }
}
