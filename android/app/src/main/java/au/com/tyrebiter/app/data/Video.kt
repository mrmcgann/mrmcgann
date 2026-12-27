package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.URI
import java.net.URLDecoder

/**
 * A listing's YouTube video (migration 124; register section 72), the reference site's way: a link to a video on YouTube, never an
 * upload. The words, the patterns and YouTube's hosts are assets/shared.json's words.video (src/lib/listingVideo.ts); a
 * link is read here as the website reads it (id() = youtubeId(), held by app.json's youtubeId cases), and the API reads it
 * again and asks YouTube before the database keeps its id. The iPhone app's are the same.
 */
@Serializable
data class VideoWords(
    val words: Map<String, String> = emptyMap(),
    val rx: Map<String, String> = emptyMap(),
    val hosts: List<String> = emptyList(),
    val shortHosts: List<String> = emptyList(),
) {
    /** One of its words ("add" -> "Add video"). */
    operator fun get(key: String): String = words[key] ?: ""

    /** "A listing can have 10 photos and videos in all: remove a photo to add a video." */
    fun noRoom(max: Int): String = MemberWords.fill(this["noRoom"], mapOf("max" to max.toString()))

    /** "Play the video of the 2019 Toyota HiLux SR5", what a screen reader says of the video. */
    fun playLabel(title: String): String = MemberWords.fill(this["playLabel"], mapOf("title" to title))

    private fun pattern(key: String): Regex? = rx[key]?.let { Regex(it) }

    private fun group(key: String, text: String): String? = pattern(key)?.matchEntire(text)?.groupValues?.getOrNull(1)

    private fun whole(key: String, text: String): Boolean = pattern(key)?.matches(text) == true

    /**
     * youtubeId(): the video a seller pasted, from YouTube's Share link (youtu.be/…), the page's own address
     * (youtube.com/watch?v=…, with or without https:// and www.), a Short, a live stream or the player's address, or the id
     * itself (the reference site's key code, with or without "v="). Null for anything else.
     */
    fun id(text: String?): String? {
        val t = (text ?: "").trim()
        if (t.isEmpty() || t.length > 300) return null
        if (whole("id", t)) return t
        group("key", t)?.let { return it }
        val lower = t.lowercase()
        val u = runCatching { URI(if (lower.startsWith("https://") || lower.startsWith("http://")) t else "https://$t") }.getOrNull() ?: return null
        val scheme = u.scheme?.lowercase()
        if (scheme != "https" && scheme != "http") return null
        val host = u.host?.lowercase() ?: return null
        val path = u.rawPath ?: ""
        if (host in shortHosts) return group("short", path)
        if (host !in hosts) return null
        if (path == "/watch") {
            // URLSearchParams.get("v"): the first one
            val v = (u.rawQuery ?: "").split('&').firstOrNull { it == "v" || it.startsWith("v=") }
                ?.substringAfter('=', "")?.let { runCatching { URLDecoder.decode(it, "UTF-8") }.getOrNull() } ?: return null
            return if (whole("id", v)) v else null
        }
        return group("path", path)
    }

    companion object {
        /** videoOpen(): a video can go on anything but a car part or car stereo, and on those from a business with a store. */
        fun open(parts: Boolean, store: Boolean): Boolean = !parts || store

        /** youtubeWatch(): its page on YouTube, where the apps open it. */
        fun watch(id: String): String = "https://www.youtube.com/watch?v=$id"

        private val ID = Regex("^[A-Za-z0-9_-]{11}$")

        /** Only as YouTube's ids are written (the database keeps nothing else). */
        fun checked(id: String?): String? = id?.takeIf { ID.matches(it) }
    }
}

/** What the API said once a listing's video was saved or taken off (POST /api/listings/video). */
@Serializable
data class VideoSaved(val video: String? = null, val said: String = "")

/** A listing's video saved (the link as it was pasted: the API reads it and asks YouTube), or taken off (""). */
suspend fun TyrebiterApi.setVideo(lotId: Long, video: String): VideoSaved =
    decode(VideoSaved.serializer(), call("POST", "/api/listings/video", buildJsonObject { put("lotId", lotId); put("video", video) }))
