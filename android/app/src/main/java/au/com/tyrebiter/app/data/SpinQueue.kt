package au.com.tyrebiter.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File
import java.io.IOException
import java.util.UUID

// Spins taken with this device that haven't been sent yet (build 17): kept in the app's own files, so one taken out in a yard
// with no signal isn't lost, and sent one at a time once they can be (spinJobState() in src/lib/spinCapture.ts says what each
// is waiting for). Nothing here is Android's own but its files, so the tests run it as it is.

/** A spin waiting on this device: whose it is, the listing it's of (or the stock number of something not listed yet), its
 *  pictures and what they chose, and where sending it is up to. */
@Serializable
data class WaitingSpin(
    val id: String, val user: String, val lot: Long? = null, val title: String? = null, val stock: String? = null,
    val pictures: Int = 0, val reverse: Boolean = false, val blur: Boolean = false, val takenAt: Long = 0,
    /** The spin's on its listing, and only its background's still to blur. */
    val sent: Boolean = false,
    /** Refused (and the API's words why), until they try again. */
    val stopped: Boolean = false, val why: String? = null,
    /** How many times something went wrong at our end (it's tried again by itself a few times first). */
    val tries: Int = 0,
    /** Sent on whatever connection there is, this once ("Send it now"). */
    val now: Boolean = false,
) {
    val job: SpinJob get() = SpinJob(lot, stock, sent, stopped)
}

/** Where the waiting spins are kept: a folder each, with its pictures in order (00.jpg, 01.jpg…) and what's known of it. */
class SpinStore(private val dir: File) {
    private val json get() = TyrebiterApi.json

    fun all(): List<WaitingSpin> =
        dir.listFiles().orEmpty().mapNotNull { f -> runCatching { json.decodeFromString(WaitingSpin.serializer(), File(f, FACTS).readText()) }.getOrNull()?.takeIf { it.id == f.name } }
            .sortedBy { it.takenAt }

    /** Its pictures, in order round to the right. */
    fun pictures(spin: WaitingSpin): List<File> = List(spin.pictures) { File(File(dir, spin.id), name(it)) }

    /** An empty folder for the pictures of the spin being taken now (whatever was left of the last one goes). */
    fun taking(): File = File(dir, TAKING).apply {
        deleteRecursively()
        mkdirs()
    }

    /** Nothing's being taken any more. */
    fun taken() { File(dir, TAKING).deleteRecursively() }

    /** One that's been taken and looked at, kept: [order] is each of its pictures' files, in order (one may be there twice, in
     *  a gap's place). Says no more than that it couldn't when there's no room for it. */
    @Throws(IOException::class)
    fun keep(spin: WaitingSpin, order: List<File>): WaitingSpin {
        val folder = File(dir, spin.id)
        if (!folder.mkdirs() && !folder.isDirectory) throw IOException("no folder")
        try {
            val used = HashMap<File, File>()
            order.forEachIndexed { i, from ->
                val to = File(folder, name(i))
                val moved = used[from]
                if (moved != null) moved.copyTo(to, overwrite = true)
                else {
                    if (!from.renameTo(to)) from.copyTo(to, overwrite = true)
                    used[from] = to
                }
            }
            return spin.copy(pictures = order.size).also(::save)
        } catch (e: IOException) {
            folder.deleteRecursively()
            throw e
        }
    }

    /** What's known of one, written whole or not at all. */
    @Throws(IOException::class)
    fun save(spin: WaitingSpin) {
        val folder = File(dir, spin.id)
        val fresh = File(folder, "$FACTS.new")
        fresh.writeText(json.encodeToString(WaitingSpin.serializer(), spin))
        if (!fresh.renameTo(File(folder, FACTS))) throw IOException("not kept")
    }

    fun remove(spin: WaitingSpin) { File(dir, spin.id).deleteRecursively() }

    companion object {
        private const val FACTS = "spin.json"
        private const val TAKING = "taking"
        fun name(i: Int): String = "%02d.jpg".format(java.util.Locale.ROOT, i)
        fun newId(): String = UUID.randomUUID().toString()
    }
}

/** Whether there's a connection, and whether it's one that costs nothing to use (Wi-Fi, but not a phone's hotspot). */
data class Connection(val online: Boolean = true, val wifi: Boolean = true)

/** The API, as the queue needs it (a stand-in in the tests). */
interface SpinPost {
    /** Who's logged in, or null when nobody is. */
    val user: String?
    suspend fun listings(): List<SpinListing>
    suspend fun send(lot: Long, pictures: List<File>, reverse: Boolean, gone: (Float) -> Unit)
    suspend fun blur(lot: Long)
}

/** Sends the waiting spins, one at a time and the first taken first, and says where each is up to. */
class SpinSender(
    private val store: SpinStore, private val post: SpinPost, private val connection: () -> Connection,
    /** Whether spins only go on Wi-Fi (this device's own setting). */
    private val wifiOnly: () -> Boolean,
) {
    /** The one being sent: how much of it has gone, from 0 to 1, or that its background's being blurred. */
    data class Now(val id: String, val gone: Float = 0f, val blurring: Boolean = false)
    /** One that's just gone on its listing: the page says so, and reads its listings again. */
    data class Sent(val lot: Long, val title: String, val at: Long)

    /** How a run ended: nothing's left that can go, it's to be tried again soon, or what's left waits for Wi-Fi or a listing. */
    enum class End { Done, Later, Wifi, Listing }

    private val _waiting = MutableStateFlow<List<WaitingSpin>>(emptyList())
    /** The member's own spins that haven't been sent (another member's on this device are kept, and not shown). */
    val waiting: StateFlow<List<WaitingSpin>> = _waiting.asStateFlow()
    private val _now = MutableStateFlow<Now?>(null)
    val now: StateFlow<Now?> = _now.asStateFlow()
    private val _sent = MutableStateFlow<Sent?>(null)
    val sent: StateFlow<Sent?> = _sent.asStateFlow()
    /** The business's listings as they were last read, for the stock numbers of what's waiting to be listed. */
    @Volatile private var lots: List<SpinListing> = emptyList()
    private val turn = Mutex()

    /** Reads what's kept on the device again (as the app opens, or someone logs in). */
    suspend fun look() = withContext(Dispatchers.IO) { refresh() }

    private fun refresh() {
        val user = post.user
        _waiting.value = if (user == null) emptyList() else store.all().filter { it.user == user }
    }

    /** The page's just read the business's listings. */
    fun know(listings: List<SpinListing>) { lots = listings }

    private fun around(spin: WaitingSpin): SpinJob.Around {
        val c = connection()
        return SpinJob.Around(c.online, c.wifi, wifiOnly() && !spin.now, lots.map { it.id to it.stockRef })
    }

    /** What one's waiting for, and the listing it's for once there is one. */
    fun state(spin: WaitingSpin): Pair<SpinJob.State, Long?> = spin.job.state(around(spin))

    /** One taken and looked at: kept on the device until it's sent. An earlier one of the same thing that hasn't gone yet makes
     *  way for it (one on its way goes first, and this one after it). */
    @Throws(IOException::class)
    suspend fun add(spin: WaitingSpin, order: List<File>) = withContext(Dispatchers.IO) {
        val before = store.all().filter { it.user == spin.user && it.lot == spin.lot && it.stock == spin.stock && it.id != _now.value?.id }
        store.keep(spin, order)
        before.forEach(store::remove)
        refresh()
    }

    private suspend fun change(spin: WaitingSpin) = withContext(Dispatchers.IO) {
        runCatching { store.save(spin) }
        refresh()
    }

    /** Tried again after it was refused, or sent now whatever the connection. */
    suspend fun again(spin: WaitingSpin) = change(spin.copy(stopped = false, why = null, now = true))

    /** Taken off this device: deleted before it's sent, or its spin left with its background as it is. */
    suspend fun remove(spin: WaitingSpin) = withContext(Dispatchers.IO) {
        store.remove(spin)
        refresh()
    }

    /** Sends everything that can go now. Only one run at a time: another waits its turn, and finds what's left. */
    suspend fun run(): End = turn.withLock {
        look()
        // something that wasn't listed when it was taken may be now
        if (_waiting.value.any { it.lot == null } && connection().online) {
            try {
                lots = post.listings()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // whatever can go without them still does
            }
        }
        val failed = HashSet<String>()
        while (true) {
            val (spin, state, lot) = _waiting.value.filter { it.id !in failed }.firstNotNullOfOrNull { s ->
                val (state, lot) = state(s)
                if (lot != null && (state == SpinJob.State.Send || state == SpinJob.State.Blur)) Triple(s, state, lot) else null
            } ?: break
            try {
                if (state == SpinJob.State.Send) send(spin, lot) else blur(spin, lot)
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiFailure) {
                val kept = _waiting.value.firstOrNull { it.id == spin.id } ?: spin
                when {
                    e.offline -> return@withLock End.Later
                    // logged out: it waits for them to log in again
                    e.signedOut -> return@withLock End.Done
                    // our end, and only for now most likely
                    e.status >= 500 && !kept.sent && kept.tries < TRIES -> {
                        change(kept.copy(tries = kept.tries + 1))
                        return@withLock End.Later
                    }
                    // stopped until they try again, with the API's words why
                    else -> {
                        failed += spin.id
                        change(kept.copy(stopped = true, why = e.message, now = false, tries = 0))
                    }
                }
            } finally {
                _now.value = null
            }
        }
        val left = _waiting.value.map { state(it).first }
        when {
            SpinJob.State.Offline in left -> End.Later
            SpinJob.State.Wifi in left -> End.Wifi
            SpinJob.State.Listing in left -> End.Listing
            else -> End.Done
        }
    }

    private suspend fun send(spin: WaitingSpin, lot: Long) {
        val pictures = withContext(Dispatchers.IO) { store.pictures(spin).takeIf { all -> all.isNotEmpty() && all.all { it.isFile } } }
        // its pictures have gone from the device (its storage was cleared part way, say): there's nothing to send
            ?: return remove(spin)
        _now.value = Now(spin.id)
        post.send(lot, pictures, spin.reverse) { gone -> _now.value = Now(spin.id, gone) }
        // it's on its listing: said so here whatever happens next, so it's never sent twice
        val rest = spin.copy(lot = lot, sent = true, stopped = false, why = null)
        withContext(NonCancellable) {
            if (spin.blur) change(rest) else remove(spin)
            done(spin, lot)
        }
        if (spin.blur) blur(rest, lot)
    }

    private suspend fun blur(spin: WaitingSpin, lot: Long) {
        _now.value = Now(spin.id, 1f, blurring = true)
        post.blur(lot)
        withContext(NonCancellable) {
            remove(spin)
            done(spin, lot)
        }
    }

    private fun done(spin: WaitingSpin, lot: Long) {
        val title = spin.title ?: lots.firstOrNull { it.id == lot }?.title ?: spin.stock.orEmpty()
        _sent.value = Sent(lot, title, (_sent.value?.at ?: 0) + 1)
    }

    private companion object { const val TRIES = 4 }
}

/** The queue's calls to the API, as whoever's logged in. */
class ApiSpinPost(private val api: TyrebiterApi) : SpinPost {
    override val user: String? get() = api.auth.tokens?.member
    override suspend fun listings(): List<SpinListing> = api.dealerSpins().listings
    override suspend fun send(lot: Long, pictures: List<File>, reverse: Boolean, gone: (Float) -> Unit) = api.sendSpin(lot, pictures, reverse, gone)
    override suspend fun blur(lot: Long) { api.blurSpin(lot) }
}
