package au.com.tyrebiter.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.push.AlertStatus
import au.com.tyrebiter.app.push.PhoneAlerts
import kotlinx.coroutines.CancellationException

/** What stands between a member and bidding, buying or making an offer: logging in, a suspended account, what's left of
 *  joining, or the current Terms to accept. */
enum class BuyStop { SignIn, Suspended, Setup, Terms }

/**
 * Who's signed in on this phone (the website's Session): their /api/me, what they watch, how many notifications they
 * haven't seen, and this phone's alerts. The session itself is sealed in the Android Keystore by the API's Auth.
 */
class MemberSession(val api: TyrebiterApi, val alerts: PhoneAlerts = PhoneAlerts.None, private val version: String = "2.0.0") {
    enum class State { Unknown, SignedOut, SignedIn }

    var state by mutableStateOf(State.Unknown)
        private set
    var me by mutableStateOf<Me?>(null)
        private set
    var watched by mutableStateOf<Set<Long>>(emptySet())
        private set
    var unread by mutableIntStateOf(0)
        private set
    /** The least top-up that authenticates them (from the balance's rules; the website's default until they're read). */
    var minTopup by mutableDoubleStateOf(10.0)
    /** This phone's token for Google's push service, once it has one. */
    private var pushToken: String? = null

    val profile: Profile? get() = me?.profile
    val signedIn: Boolean get() = state == State.SignedIn
    /** What's left of joining before they can bid, buy or make an offer: their details, their mobile, a top-up. */
    val leftToJoin: List<Int> get() = (me?.missing ?: emptyList()).filter { it in 2..4 }
    /** What's stopping them, the first of it (null: they can). */
    val buyStop: BuyStop? get() {
        val m = me
        return when {
            !signedIn || m == null -> BuyStop.SignIn
            m.profile?.suspended == true -> BuyStop.Suspended
            leftToJoin.isNotEmpty() -> BuyStop.Setup
            m.profile?.termsCurrent == false -> BuyStop.Terms
            else -> null
        }
    }

    /** A session as the screenshots draw it: signed in as `me`, or signed out. */
    fun show(me: Me?) {
        this.me = me
        watched = me?.watched?.toSet() ?: emptySet()
        unread = me?.profile?.unread ?: 0
        state = if (me == null) State.SignedOut else State.SignedIn
    }

    /** On launch: signed in when there's a session the API still takes. */
    suspend fun start() {
        if (!api.auth.signedIn) {
            state = State.SignedOut
            return
        }
        load()
        registerPush()
    }

    /** /api/me again: after a change, and when the app comes back to the front. */
    suspend fun load(): Me? {
        if (!api.auth.signedIn) {
            if (state != State.SignedOut) forget()
            return null
        }
        try {
            val m = api.me()
            if (m.user == null) {
                forget()
                return null
            }
            me = m
            watched = m.watched.toSet()
            unread = m.profile?.unread ?: 0
            state = State.SignedIn
            return m
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiFailure) {
            if (e.signedOut) forget() else if (state == State.Unknown) state = State.SignedIn
        } catch (e: Exception) {
            // offline: what's on screen stays, and so does the session
            if (state == State.Unknown) state = State.SignedIn
        }
        return me
    }

    /** Signed in just now (a sign-in, a join code, a reset code): who they are, and this phone's alerts. */
    suspend fun signedInNow() {
        load()
        registerPush()
    }

    suspend fun signOut() {
        pushToken?.let { api.removePush(it) }
        api.signOut()
        forget()
    }

    /** Signed out here: the API says the session's over, or they signed out. */
    fun forget() {
        me = null
        watched = emptySet()
        unread = 0
        state = State.SignedOut
    }

    /** What to say when a call didn't work: the API's own words (and signed out when the session's over). */
    fun words(e: Throwable): String {
        if (e is ApiFailure) {
            if (e.signedOut) forget()
            return e.message
        }
        return ApiFailure.OFFLINE
    }

    /** Watching or not, on screen straight away and put back if the API says no. The first watch asks for alerts. */
    suspend fun toggleWatch(id: Long): String? {
        val on = id !in watched
        watched = if (on) watched + id else watched - id
        return try {
            api.watch(id, on)
            if (on && alerts.ready && alerts.status() == AlertStatus.NotAsked && alerts.ask()) registerPush()
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            watched = if (on) watched - id else watched + id
            words(e)
        }
    }

    /** Forgets a listing on the watchlist screen (it's gone from the screen already). */
    fun unwatched(id: Long) { watched = watched - id }

    fun read() { unread = 0 }

    /** A new token from Google's push service: sent to the API once someone's signed in. */
    suspend fun gotPushToken(token: String) {
        pushToken = token
        registerPush()
    }

    /**
     * This phone gets the member's alerts, once they're allowed: its token, sent again on each launch (Google can
     * change it).
     */
    suspend fun registerPush() {
        if (!signedIn || !alerts.ready || alerts.status() != AlertStatus.Allowed) return
        val token = pushToken ?: alerts.token()?.also { pushToken = it } ?: return
        try {
            api.registerPush(token, version)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // next launch, then
        }
    }
}

/** The member's session, for every screen. */
val LocalMember = staticCompositionLocalOf<MemberSession> { error("no member session") }
