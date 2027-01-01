package au.com.tyrebiter.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import java.security.MessageDigest

/**
 * A small sum for a device we don't know to do before it logs in, joins or asks for a new password, and only while somebody's trying
 * passwords here by the thousand (src/lib/puzzle.ts; held to it by tests/fixtures/words/app.json): find a number so that the SHA-256 of
 * "<id>.<number>" starts with so many zero bits. Nobody's asked to do anything, and no other company's told who they are.
 */
class Puzzle(val id: String, val bits: Int, /** As the API sent it: it goes back with the answer. */ private val asked: JsonObject = JsonObject(emptyMap())) {
    private val sha = MessageDigest.getInstance("SHA-256")

    fun right(n: Long): Boolean {
        val h = sha.digest("$id.$n".toByteArray(Charsets.UTF_8))
        val start = (0..3).fold(0L) { all, i -> (all shl 8) or (h[i].toLong() and 0xFF) }
        return start shr (32 - bits) == 0L
    }

    /** The answer, looked for away from the screen's own thread. */
    suspend fun solved(): JsonObject = withContext(Dispatchers.Default) {
        var n = 0L
        while (!right(n)) {
            n++
            if (n % 20_000 == 0L) ensureActive()
        }
        JsonObject(asked + ("n" to JsonPrimitive(n)))
    }

    companion object {
        /** The API's puzzle ({ id, bits, until, sig }), or null. */
        fun of(json: JsonElement?): Puzzle? {
            val o = json as? JsonObject ?: return null
            val id = (o["id"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.length <= 32 } ?: return null
            val bits = (o["bits"] as? JsonPrimitive)?.intOrNull?.takeIf { it in 1..26 } ?: return null
            return if ((o["sig"] as? JsonPrimitive)?.contentOrNull == null) null else Puzzle(id, bits, o)
        }
    }
}
