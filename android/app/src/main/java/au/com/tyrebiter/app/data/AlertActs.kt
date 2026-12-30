package au.com.tyrebiter.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// What a member can do from an alert itself (migration 174; docs/legal-basis.md section 128): bid again, answer a question,
// reply in a chat, answer an offer. The API works out which as it queues the alert, and sends it with it. A button that would
// bid, buy or answer an offer only opens that step on a screen, where it's asked first; a question and a chat's message are
// answered in the alert, typed or said. The buttons and their words are shared.json's ("acts"; src/lib/alertActs.ts). The
// iPhone app's kit does the same (AlertActs.swift).

/** What pressing a button on an alert does. */
@Serializable
enum class AlertPress {
    @SerialName("bid") Bid, @SerialName("accept") Accept, @SerialName("decline") Decline, @SerialName("counter") Counter, @SerialName("write") Write
}

/** What an alert's about, for its buttons ("act" in its push): which kind, and which listing, question, chat or offer. */
@Serializable
data class AlertAct(
    @SerialName("do") val does: Kind,
    val lot: Long? = null,
    val question: String? = null,
    val chat: Long? = null,
    val offer: Long? = null,
) {
    @Serializable
    enum class Kind {
        /** They've been outbid; a listing they're watching closes soon. */
        @SerialName("again") Again, @SerialName("bid") Bid,
        /** A buyer's question on their listing; a message in a live chat. */
        @SerialName("answer") Answer, @SerialName("reply") Reply,
        /** A Fixed Price Offer, or a counter-offer, to them; a buyer's offer on their listing. */
        @SerialName("offer") Offer, @SerialName("counter") Counter, @SerialName("offers") Offers
    }

    /** As a push carries it, and as it's handed on inside the app. */
    val text: String get() = TyrebiterApi.json.encodeToString(serializer(), this)

    companion object {
        /** Null when there's none, or it's one this app doesn't know (a newer one's). */
        fun from(text: String?): AlertAct? = text?.takeIf { it.isNotEmpty() }?.let { runCatching { TyrebiterApi.json.decodeFromString(serializer(), it) }.getOrNull() }
    }
}

/**
 * The step of a listing's page a button opens it at: the next bid ready to check, or an offer's answer asked. Only ever the
 * question: nothing's bid, bought or answered until it's confirmed there.
 */
data class AlertStep(
    val press: AlertPress,
    /** Which offer, on the seller's own listing. */
    val offer: Long? = null,
    /** Which press of a button it was: outbid twice, "Bid again" asks twice, though it's the same step of the same listing. */
    val time: Int = 0,
)

/** One of an alert's buttons, and for one that's typed in, its own button and what the box says while it's empty. */
@Serializable
data class AlertButton(val press: AlertPress, val label: String, val send: String? = null, val hint: String? = null)

/** An alert's buttons by what it's about, and what's said once an answer typed in one has gone, or hasn't. */
@Serializable
data class AlertActWords(val buttons: Map<AlertAct.Kind, List<AlertButton>> = emptyMap(), val said: WordSet = WordSet()) {
    fun of(kind: AlertAct.Kind): List<AlertButton> = buttons[kind].orEmpty()

    /** What an alert says when what was typed in it didn't go (alertFailed()): why, in the API's words, and what they wrote (if
     *  they wrote anything), so it isn't lost. */
    fun failed(kind: AlertAct.Kind, why: String, text: String): AlertSaid {
        val wrote = text.trim()
        return AlertSaid(
            false, said[if (kind == AlertAct.Kind.Answer) "answerFailed" else "replyFailed"],
            if (wrote.isEmpty()) why else MemberWords.fill(said["failedLine"], mapOf("why" to why, "text" to wrote)),
        )
    }
}

/** What an alert says once it's been answered: that it's gone, or a title of its own, and why it hasn't. */
data class AlertSaid(val ok: Boolean, val title: String?, val body: String)

/**
 * Sends what was typed (or said to a watch) in an alert, as the member: an answer to a question on their listing, or a message
 * in a chat, a buyer's or for a business's team. What the alert says then.
 */
suspend fun TyrebiterApi.answerAlert(act: AlertAct, typed: String, words: AlertActWords, within: Double? = null): AlertSaid {
    val text = typed.trim()
    return try {
        if (text.isEmpty()) throw ApiFailure(400, words.said["empty"])
        val question = act.question
        val chat = act.chat
        when {
            act.does == AlertAct.Kind.Answer && question != null -> answerQuestion(question, text, within)
            act.does == AlertAct.Kind.Reply && chat != null -> call("POST", "/api/chats/$chat", buildJsonObject { put("op", "send"); put("body", text) }, within = within)
            else -> throw ApiFailure(400, ApiFailure.FALLBACK)
        }
        AlertSaid(true, null, words.said[if (act.does == AlertAct.Kind.Answer) "answered" else "replied"])
    } catch (c: CancellationException) {
        throw c
    } catch (x: Exception) {
        val why = x as? ApiFailure ?: ApiFailure.offline()
        words.failed(act.does, if (why.signedOut) words.said["logIn"] else why.message, text)
    }
}

/** One of the shortcuts under the app's icon: its name, and what it says where there's room (APP_SHORTCUTS). */
@Serializable
data class ShortcutWords(val short: String = "", val long: String = "")
