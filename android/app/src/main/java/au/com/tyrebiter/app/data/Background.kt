package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneOffset
import java.time.ZonedDateTime

/*
 * Background checks on vehicle listings, the reference site's way (migration 157; register section 111; src/lib/background.ts):
 * whether it's recorded as stolen, written off, registered, and whether money owing is recorded on it, read from the
 * national records by its number plate or VIN, shown above its details; its seller's side of it on My listings; and its
 * whole VIN on a purchase, before it's paid for. A check says what was recorded on the day it was read, never that a
 * vehicle is fine. The words are shared.json's words.background; the lines are held to the website's by
 * tests/fixtures/words/app.json's background, sellerBackground, recordDay and registrationLine cases.
 */

/** A listing's background check, as buyers see it (lot_background()). */
@Serializable
data class Background(
    /** "none" (the seller hasn't given its number plate or VIN: [need]), "waiting", "done", "failed" (the records couldn't be
     *  read) or "unmatched" (they're for something else, or don't know it). */
    val state: String = "none",
    /** "plate" or "vin". */
    val need: String? = null,
    /** When the vehicle and police records were read, and the PPSR. */
    val at: String? = null,
    @SerialName("owing_at") val owingAt: String? = null,
    /** The end of the VIN the records have, so a buyer can match it to the one on the vehicle. */
    @SerialName("vin_end") val vinEnd: String? = null,
    val stolen: Boolean? = null,
    /** "none", "repairable", "statutory", "inspected" or "other"; where and when. */
    @SerialName("written_off") val writtenOff: String? = null,
    @SerialName("written_state") val writtenState: String? = null,
    @SerialName("written_on") val writtenOn: String? = null,
    /** "registered", "unregistered" or "suspended"; where, and until when. */
    val registered: String? = null,
    @SerialName("rego_state") val regoState: String? = null,
    @SerialName("rego_until") val regoUntil: String? = null,
    /** Null when it hasn't been checked. */
    val owing: Boolean? = null,
    @SerialName("owing_waiting") val owingWaiting: Boolean = false,
) {
    /** Recorded as stolen: nobody can bid on it, buy it or be put in touch with its seller. */
    val isStolen: Boolean get() = state == "done" && stolen == true
    /** It's looked up by its number plate or VIN, so it's checked again first as an offer on it is accepted. */
    val isChecked: Boolean get() = state != "none"
}

/** Reads what buyers see and, from the same object, what's beside it. */
internal abstract class BesideCheck<T> : KSerializer<T> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor
    abstract fun read(check: Background, all: JsonElement, from: JsonDecoder): T
    override fun deserialize(decoder: Decoder): T {
        val from = decoder as JsonDecoder
        val all = from.decodeJsonElement()
        return read(from.json.decodeFromJsonElement(Background.serializer(), all), all, from)
    }
    override fun serialize(encoder: Encoder, value: T) = error("only ever read")
}

/** A listing's background check as its seller sees it (seller_background()): what buyers see ([check]), and besides, what
 *  was looked up, what the records say it is, who's owed, and checking it again ([side]). */
@Serializable(with = SellerBackground.Reader::class)
data class SellerBackground(val check: Background = Background(), val side: Side = Side()) {
    @Serializable
    data class Side(
        /** The number plate or VIN we looked up, as they gave it. */
        val plate: String? = null,
        @SerialName("plate_state") val plateState: String? = null,
        val vin: String? = null,
        /** When it didn't match: what the records have ("a 2015 Mazda CX-5"), or null when they don't know it. */
        @SerialName("is") val found: String? = null,
        /** Who it's recorded as owed to. */
        val holders: List<String> = emptyList(),
        /** Their listing says it's registered (when the records don't). */
        @SerialName("says_registered") val saysRegistered: Boolean = false,
        /** They can still change its details (no bid yet). */
        @SerialName("can_edit") val canEdit: Boolean = true,
        /** What a money owing check costs, when it hasn't got one and it can be added. */
        @SerialName("owing_price") val owingPrice: Double? = null,
        /** It's being checked again now; how many times they can still ask, and from when. */
        val checking: Boolean = false,
        @SerialName("again_left") val againLeft: Int = 0,
        @SerialName("again_at") val againAt: String? = null,
        val open: Boolean = false,
    )

    /** A money owing check can be added to it (a stolen one has more to sort out first). */
    val canAddOwing: Boolean get() = side.open && check.state == "done" && check.owing == null && side.owingPrice != null && check.stolen != true

    internal object Reader : BesideCheck<SellerBackground>() {
        override fun read(check: Background, all: JsonElement, from: JsonDecoder) = SellerBackground(check, from.json.decodeFromJsonElement(Side.serializer(), all))
    }
}

/** What a sale's buyer sees on their purchase (sale_background()): its background check and its whole VIN, so they can
 *  search the PPSR themselves before they pay. */
@Serializable(with = SaleBackground.Reader::class)
data class SaleBackground(val check: Background = Background(), val vin: String? = null) {
    @Serializable
    private data class Side(val vin: String? = null)

    internal object Reader : BesideCheck<SaleBackground>() {
        override fun read(check: Background, all: JsonElement, from: JsonDecoder) = SaleBackground(check, from.json.decodeFromJsonElement(Side.serializer(), all).vin)
    }
}

/** How a line looks: a clear record, one to ask about, one to walk away from, or nothing to go on. */
enum class BackgroundLook { OK, NOTE, BAD, NONE }

/** One line of a check ([key]: "stolen", "written", "registered" or "owing"): "Reported stolen", "Not recorded as stolen",
 *  and what it means for a buyer. */
data class BackgroundRow(val key: String, val label: String, val look: BackgroundLook, val text: String, val help: String? = null)

/** What a seller can do about a line, by its key ("" is the whole check's). */
data class SellerBackgroundLine(val key: String, val text: String)

/** Background checks' words (shared.json's words.background), and the lines put together from them. */
@Serializable(with = BackgroundWords.Reader::class)
data class BackgroundWords(private val words: WordSet = WordSet()) {
    internal object Reader : KSerializer<BackgroundWords> {
        override val descriptor: SerialDescriptor = WordSet.Serializer.descriptor
        override fun deserialize(decoder: Decoder) = BackgroundWords(WordSet.Serializer.deserialize(decoder))
        override fun serialize(encoder: Encoder, value: BackgroundWords) = WordSet.Serializer.serialize(encoder, value.words)
    }

    operator fun get(key: String): String = words[key]
    /** How many times a seller can have it checked again. */
    private val again: Int get() = (words.all["again"] as? JsonPrimitive)?.intOrNull ?: 3

    /** A check in a few words ("see", "clear"…), its seller's side, a purchase's, Start a listing's, and an offer's. */
    fun brief(key: String): String = words.map("brief")[key].orEmpty()
    fun seller(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(words.map("seller")[key].orEmpty(), blanks)
    fun sale(key: String): String = words.map("sale")[key].orEmpty()
    fun identity(key: String): String = words.map("identity")[key].orEmpty()
    fun offer(key: String): String = words.map("offer")[key].orEmpty()

    /** Whether a category has background checks: anything with a number plate or a VIN. */
    fun covers(category: String?): Boolean = category != null && category in words.list("categories")

    private fun place(state: String?): String = words.map("places")[state.orEmpty().uppercase()].orEmpty()
    private fun fill(key: String, vararg blanks: Pair<String, String>) = MemberWords.fill(words[key], mapOf(*blanks))

    // ---- what buyers read

    /** The four lines of a finished check, in the reference site's order; none until it's done. Recorded as stolen, it says
     *  one thing to do, not to buy it: what the other lines would mean to its buyer is left off (backgroundRows()). */
    fun rows(b: Background?): List<BackgroundRow> {
        if (b?.state != "done") return emptyList()
        val labels = words.map("rows")
        fun row(key: String, look: BackgroundLook, text: String, help: String? = null) =
            BackgroundRow(key, labels[key].orEmpty(), look, text, help.takeUnless { b.isStolen && key != "stolen" })
        val unknown = words["unknown"]
        val stolen = when (b.stolen) {
            true -> row("stolen", BackgroundLook.BAD, words["stolenYes"], words["stolenHelp"])
            false -> row("stolen", BackgroundLook.OK, words["stolenNo"])
            null -> row("stolen", BackgroundLook.NONE, unknown)
        }
        val written = when (val w = b.writtenOff) {
            null, "" -> row("written", BackgroundLook.NONE, unknown)
            "none" -> row("written", BackgroundLook.OK, words["writtenNo"])
            else -> {
                val what = words.map("written")[w].orEmpty()
                val at = listOf(place(b.writtenState), month(b.writtenOn)).filter { it.isNotEmpty() }.joinToString(", ")
                row("written", if (w == "statutory") BackgroundLook.BAD else BackgroundLook.NOTE, if (at.isEmpty()) what else fill("writtenWhere", "what" to what, "where" to at), words.map("writtenHelp")[w])
            }
        }
        val registered = when (b.registered) {
            "unregistered" -> row("registered", BackgroundLook.NOTE, words["registeredNo"], words["registeredNoHelp"])
            "suspended" -> row("registered", BackgroundLook.NOTE, words["suspended"], words["suspendedHelp"])
            "registered" -> {
                val at = place(b.regoState)
                val until = day(b.regoUntil)
                var text = words["registered"]
                if (at.isNotEmpty()) text = fill("registeredIn", "what" to text, "place" to at)
                if (until.isNotEmpty()) text = fill("registeredUntil", "what" to text, "day" to until)
                row("registered", BackgroundLook.OK, text)
            }
            else -> row("registered", BackgroundLook.NONE, unknown)
        }
        val owing = when {
            b.owing == true -> row("owing", BackgroundLook.NOTE, words["owingYes"], words["owingHelp"])
            b.owing == false -> row("owing", BackgroundLook.OK, words["owingNo"])
            b.owingWaiting -> row("owing", BackgroundLook.NONE, words["owingWaiting"])
            else -> row("owing", BackgroundLook.NONE, words["owingNot"], words["owingNotHelp"])
        }
        return listOf(stolen, written, registered, owing)
    }

    /** Why there are no lines yet, in a sentence; null once it's done (backgroundWhyNot()). */
    fun whyNot(b: Background?): String? = when (b?.state) {
        null, "done" -> null
        "none" -> words.map("none")[if (b.need == "plate") "plate" else "vin"]
        "waiting" -> words["waiting"]
        "failed" -> words["failed"]
        else -> words["unmatched"]
    }

    /** What's said under the lines: when the records were read, which vehicle they're for, and to search the PPSR yourself (a
     *  purchase says that above them: [sale]; one recorded as stolen isn't to be paid for at all) (backgroundFoot()). */
    fun foot(b: Background?, sale: Boolean = false): List<String> {
        if (b == null) return emptyList()
        if (b.state != "done") return if (b.state == "waiting" || sale) emptyList() else listOf(words["ownSearch"])
        val read = day(b.at)
        val owing = if (b.owing == null) "" else day(b.owingAt)
        return buildList {
            if (read.isNotEmpty()) add(if (owing.isEmpty()) fill("read", "day" to read) else if (owing == read) fill("readBoth", "day" to read) else fill("readTwo", "day" to read, "owing" to owing))
            if (!b.vinEnd.isNullOrEmpty()) add(fill("vin", "end" to b.vinEnd))
            add(if (sale || b.isStolen) words["own"] else "${words["own"]} ${words["ownSearch"]}")
        }
    }

    /** What there is to ask about or walk away from. Not being registered isn't something against it (its line says so). */
    private fun against(b: Background) =
        rows(b).filter { (it.look == BackgroundLook.NOTE || it.look == BackgroundLook.BAD) && (it.key != "registered" || b.registered != "unregistered") }

    /** A check in a few words, where a buyer's about to bid or buy (backgroundBrief()). */
    fun briefOf(b: Background?): String {
        if (b == null) return ""
        if (b.state != "done") return brief(b.state)
        val flags = against(b).map { it.text }
        return if (flags.isNotEmpty()) flags.joinToString(" · ") else brief(if (b.owing == null) "owingNot" else "clear")
    }

    /** The mark beside those words: a tick only once all of it's been read and there's nothing against it (backgroundLook()). */
    fun lookOf(b: Background?): BackgroundLook {
        if (b?.state != "done") return BackgroundLook.NONE
        val flags = against(b)
        return when {
            flags.any { it.look == BackgroundLook.BAD } -> BackgroundLook.BAD
            flags.isNotEmpty() -> BackgroundLook.NOTE
            b.owing == false -> BackgroundLook.OK
            else -> BackgroundLook.NONE
        }
    }

    // ---- its seller's side

    /** What the seller can do about each line, by its key; "" is the whole check's (sellerBackgroundLines()). */
    fun lines(s: SellerBackground?): List<SellerBackgroundLine> {
        if (s == null) return emptyList()
        val b = s.check
        val side = s.side
        val fix = seller(if (side.canEdit) "fix" else "fixAsk")
        if (b.state == "none") {
            return listOf(SellerBackgroundLine("", seller(if (side.canEdit) "none" else "noneAsk", mapOf("what" to seller(if (b.need == "plate") "needPlate" else "needVin")))))
        }
        if (b.state == "unmatched") {
            val what = side.plate?.let { seller("plate", mapOf("plate" to it, "state" to side.plateState.orEmpty())) } ?: seller("vin", mapOf("vin" to side.vin.orEmpty()))
            val says = side.found?.let { seller("belongs", mapOf("what" to what, "is" to it)) } ?: seller("notFound", mapOf("what" to what))
            return listOf(SellerBackgroundLine("", "$says $fix"))
        }
        if (b.state != "done") return emptyList()
        return buildList {
            if (b.stolen == true) add(SellerBackgroundLine("stolen", seller("stolen")))
            if (writtenOff(b)) add(SellerBackgroundLine("written", seller("written")))
            if (b.registered == "unregistered" && side.saysRegistered) add(SellerBackgroundLine("registered", "${seller("registered")} $fix"))
            if (b.registered == "suspended") add(SellerBackgroundLine("registered", seller("suspended")))
            val price = side.owingPrice ?: 0.0
            if (b.owing == true) {
                val who = side.holders.filter { it.isNotEmpty() }
                val names = if (who.size > 1) "${who.dropLast(1).joinToString(", ")} and ${who.last()}" else who.firstOrNull()
                add(SellerBackgroundLine("owing", names?.let { seller("owing", mapOf("who" to it)) } ?: seller("owingNoName")))
            } else if (b.owing == null && !b.owingWaiting) {
                // nothing to say when it can't be added: what buyers read there is a buyer's to do
                add(SellerBackgroundLine("owing", if (price > 0 && b.stolen != true) seller("owingAdd", mapOf("price" to MemberWords.moneyAuto(price))) else ""))
            }
        }
    }

    /** Whether they can ask for it again now, or why not yet (sellerAgain()). */
    fun canAsk(s: SellerBackground?, now: Instant = Instant.now()): Pair<Boolean, String?> {
        if (s == null || !s.side.open || s.check.state == "none" || s.check.state == "waiting") return false to null
        if (s.side.checking) return false to seller("checking")
        if (s.side.againLeft <= 0) return false to seller("againNone", mapOf("n" to "$again"))
        val from = Words.instant(s.side.againAt)
        return if (from != null && from.isAfter(now)) false to seller("againFrom", mapOf("when" to moment(from))) else true to null
    }

    companion object {
        private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

        private fun writtenOff(b: Background) = !b.writtenOff.isNullOrEmpty() && b.writtenOff != "none"
        private fun brisbane(at: Instant): ZonedDateTime = at.atZone(ZoneOffset.ofHours(10))

        /** A day as the check says it, "28 December 2026" (recordDay()): a date as it's written, or a moment on Brisbane's day;
         *  fixed names, never the system's. */
        fun day(at: String?): String {
            Regex("""^(\d{4})-(\d{2})-(\d{2})$""").find(at.orEmpty())?.let {
                val (y, m, d) = it.destructured
                return MONTHS.getOrNull(m.toInt() - 1)?.let { name -> "${d.toInt()} $name $y" }.orEmpty()
            }
            return Words.instant(at)?.let(::day).orEmpty()
        }
        private fun day(at: Instant): String = brisbane(at).let { "${it.dayOfMonth} ${MONTHS[it.monthValue - 1]} ${it.year}" }

        /** "3:40pm Brisbane time on 29 December 2026" (recordWhen()). */
        private fun moment(at: Instant): String {
            val t = brisbane(at)
            return "${(t.hour + 11) % 12 + 1}:${t.minute.toString().padStart(2, '0')}${if (t.hour < 12) "am" else "pm"} Brisbane time on ${day(at)}"
        }

        /** When it was written off, to the month: "March 2021". */
        private fun month(on: String?): String = Regex("""^(\d{4})-(\d{2})""").find(on.orEmpty())?.let {
            MONTHS.getOrNull(it.groupValues[2].toInt() - 1)?.let { name -> "$name ${it.groupValues[1]}" }
        }.orEmpty()

        /** Whether there's something for the seller to do, or to know, before a buyer asks: its box opens by itself
         *  (sellerBackgroundAct()). */
        fun needsLook(s: SellerBackground?): Boolean {
            val b = s?.check ?: return false
            if (b.state in listOf("none", "unmatched", "failed")) return true
            return b.state == "done" && (b.stolen == true || b.owing == true || writtenOff(b) || (b.registered == "unregistered" && s.side.saysRegistered) || b.registered == "suspended")
        }

        /** A vehicle's registration as its seller gives it, for its details (registrationLine()): "Registered (QLD), until 14
         *  March 2027", "Unregistered", or null when they didn't say (what the records say is its background check's). */
        fun registrationLine(registration: String?, state: String?, until: String?): String? = when (registration) {
            "unregistered" -> "Unregistered"
            "registered" -> "Registered" + (if (state.isNullOrEmpty()) "" else " ($state)") + day(until).let { if (it.isEmpty()) "" else ", until $it" }
            else -> null
        }
    }
}

/** The seller has one of their listings checked again (background_again(): 3 times, a day apart): its check as it is now. */
suspend fun TyrebiterApi.checkAgain(lotId: Long): SellerBackground? {
    val text = call("POST", "/api/seller/background", buildJsonObject { put("lotId", lotId) })
    return if (text.trim() == "null" || text.isBlank()) null else TyrebiterApi.json.decodeFromString(SellerBackground.serializer(), text)
}
