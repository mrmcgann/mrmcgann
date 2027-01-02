package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// A message that reads like a known scam (migration 186; register section 135): said under it to whoever it was written to, and to nobody else. Whoever
// wrote it never hears of it, nothing's blocked, and it can be wrong, so there's "It's fine" beside "Report it". The words are shared.json's words.scam
// (src/lib/scamWords.ts), and `lines` is scamLines(), held by app.json's cases.

/** A message's warning, as it comes with the message: what it reads like, and whether they've reported it. */
@Serializable
data class MessageWarning(val id: Long = 0, val signs: List<String> = emptyList(), val reported: Boolean = false)

@Serializable
data class ScamWords(
    val head: String = "", val report: String = "", val fine: String = "", val reported: String = "", val saidFine: String = "",
    val why: String = "", val advice: String = "", val signs: List<ScamSign> = emptyList(),
) {
    /** What to say of these: the ones that matter most first, two at the most, and nothing for one this app hasn't heard of. */
    fun lines(found: List<String>): List<String> = signs.filter { it.key in found }.take(2).map { it.line }
}

/** One thing a message can read like, and what to do about it. */
@Serializable
data class ScamSign(val key: String = "", val line: String = "")

@Serializable
private data class WarningSaid(val state: String? = null)

/** "Report it" (our team looks at whoever wrote it) or "It's fine" (it isn't said of that person again), and what's been said of it now. */
suspend fun TyrebiterApi.answerWarning(id: Long, report: Boolean): String =
    decode(WarningSaid.serializer(), call("POST", "/api/messages/warnings/$id", buildJsonObject { put("op", if (report) "report" else "fine") })).state
        ?: if (report) "reported" else "fine"
