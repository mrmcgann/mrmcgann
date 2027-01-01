package au.com.tyrebiter.app.data

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.Base64

/**
 * A member's session, as the API gives an app (the website's are cookies the page never sees): the short-lived access
 * token sent with each call, and the refresh token that gets a new one.
 */
@Serializable
data class Tokens(
    @SerialName("access_token") val access: String,
    @SerialName("refresh_token") val refresh: String,
    @SerialName("expires_at") val expiresAt: Long? = null,
    /** It's tied to this device's own key (DeviceSigner): the API ends it if it's ever carried on without that key's proof. */
    val tied: Boolean = false,
) {
    /** The member it's for (the token's own "sub"), only to keep what one member has on this device apart from another's: the
     *  API checks the token, never the app. */
    val member: String?
        get() = runCatching {
            val claims = String(Base64.getUrlDecoder().decode(access.split('.')[1]), Charsets.UTF_8)
            TyrebiterApi.json.parseToJsonElement(claims).jsonObject["sub"]?.jsonPrimitive?.contentOrNull
        }.getOrNull()
}

/** Where the session is kept between launches: the Android Keystore on a phone, memory in the tests. */
interface TokenStore {
    fun load(): Tokens?
    fun save(tokens: Tokens?)
}

/** Kept in memory only (the tests, and the screenshots). */
class MemoryTokenStore(@Volatile private var tokens: Tokens? = null) : TokenStore {
    override fun load(): Tokens? = tokens
    override fun save(tokens: Tokens?) { this.tokens = tokens }
}

/** What asking for a new access token came to. */
sealed interface RefreshAnswer {
    data class Fresh(val tokens: Tokens) : RefreshAnswer
    /** The refresh token's no good any more (signed out elsewhere, or too long ago): signed out here too. */
    data object SignedOut : RefreshAnswer
    /** The API couldn't be reached, or was too busy: still signed in, try again later. */
    data object Offline : RefreshAnswer
}

/**
 * The member's session in the app: kept in the store, sent with each member's call, and refreshed once when the API
 * says the access token has run out, however many calls found that out at the same moment.
 */
class Auth(private val store: TokenStore) {
    private val mutex = Mutex()

    @Volatile var tokens: Tokens? = store.load()
        private set

    val signedIn: Boolean get() = tokens != null

    fun set(tokens: Tokens?) {
        this.tokens = tokens
        store.save(tokens)
    }

    /**
     * A new access token after `failed` was refused. If another call has already got one, that's it; otherwise one
     * call fetches it while the rest wait. Signed out when the API says the refresh token's no good.
     */
    suspend fun refresh(failed: String?, fetch: suspend (String) -> RefreshAnswer): RefreshAnswer = mutex.withLock {
        val t = tokens
        if (t != null && t.access != failed) return@withLock RefreshAnswer.Fresh(t)
        val refresh = t?.refresh ?: return@withLock RefreshAnswer.SignedOut
        val answer = fetch(refresh)
        when (answer) {
            is RefreshAnswer.Fresh -> set(answer.tokens)
            RefreshAnswer.SignedOut -> set(null)
            RefreshAnswer.Offline -> Unit
        }
        answer
    }
}
