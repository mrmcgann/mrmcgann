package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.time.Instant

/**
 * Ads in the apps (migration 121; register section 69): the website's ad spots where they fit on a phone, as the reference site
 * runs ads in its own apps (a 300x250 in search, listings, the watchlist and the home screen, and its native ads in
 * search results). Each ad carries its options ("About this ad": why it's there, and reporting it), as Apple's App
 * Review Guideline 2.5.18 asks of an app with ads, and Google Play's ads policy expects them to be plainly ads. The words
 * are shared.json's words.ads (src/lib/adOptions.ts and ads.ts); the rules are the website's (adFor(), feedAdSlots(),
 * adWhy(), boxFor(), searchContext(), listingContext(), adSeenBody()), held to its answers by app.json, as the iPhone
 * app's are. A business's Dealer Ads (migration 149) are shown only to its audience: a search near one of its postcodes,
 * or a member whose own audience (GET /api/ads/mine) has it, who are told why it's theirs.
 */
@Serializable
data class AdWords(
    /** The small words above each ad: "Advertisement", or "From Tyrebiter" for ours. */
    val label: Map<String, String> = emptyMap(),
    /** "About this ad": its title, why it's there (`aimed` with its blank, {what}), and reporting it. */
    val options: Map<String, String> = emptyMap(),
    /** What someone reporting an ad can say is wrong with it, in order. */
    val reasons: List<Reason> = emptyList(),
    /** The longest note a report can carry. */
    val noteMax: Int = 500,
    /** Every size, by its name ("300x250"). */
    val sizes: Map<String, Size> = emptyMap(),
    /** Each spot's sizes, each with the narrowest space it's used in (the biggest that fits is shown). */
    val boxes: Map<String, List<Box>> = emptyMap(),
    /** What goes with a spot's picture: a native ad's logo. */
    val also: Map<String, List<String>> = emptyMap(),
    /** A native ad's picture and logo sizes. */
    val native: NativeSizes = NativeSizes(),
    /** The spots' settings when the site's say nothing. */
    val defaults: Defaults = Defaults(),
    /** The categories' and states' names, for "Why you're seeing it". */
    val names: Names = Names(),
    /** The switch on Recently viewed (migration 149, ADS_SWITCH): its title, hint and what it says when it's off. */
    val switch: Map<String, String> = emptyMap(),
) {
    @Serializable
    data class Reason(val key: String = "", val label: String = "")

    @Serializable
    data class Size(val w: Int = 0, val h: Int = 0)

    @Serializable
    data class Box(val size: String = "", val from: Int = 0)

    @Serializable
    data class NativeSizes(val picture: String = "702x367", val logo: String = "200x200")

    @Serializable
    data class Defaults(val spots: Map<String, Boolean> = emptyMap())

    @Serializable
    data class Names(val cats: Map<String, String> = emptyMap(), val states: Map<String, String> = emptyMap())

    /** One of the options' words ("" when there's none). */
    operator fun get(key: String): String = options[key] ?: ""
}

/**
 * What a campaign bought by the thousand views is aimed at: categories, states and a price range (each empty or none for
 * any); and Dealer Ads' audience (migration 149): `who` while it has one, with the postcodes it's for.
 */
data class AdAim(
    val cats: List<String> = emptyList(),
    val states: List<String> = emptyList(),
    val min: Double? = null,
    val max: Double? = null,
    val who: Boolean = false,
    val pcs: List<String> = emptyList(),
) {
    companion object {
        /** As the website's aimedAt() reads it: only the strings in a list, and a number only when it's one. */
        fun from(e: JsonElement?): AdAim? {
            val o = e as? JsonObject ?: return null
            fun strings(k: String) = (o[k] as? JsonArray)?.mapNotNull { AdsJson.string(it) } ?: emptyList()
            val who = (o["who"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: false
            return AdAim(strings("cats"), strings("states"), AdsJson.number(o["min"]), AdsJson.number(o["max"]), who, strings("pcs"))
        }
    }
}

/** A native ad's own words: the reference site's headline, line, button and the advertiser's name. */
data class NativeCopy(val headline: String, val body: String, val cta: String, val name: String)

/** A banner as /api/ads gives it: never its link, its advertiser or its price. */
data class AdBanner(
    val id: Long,
    /** "paid" or "ours". */
    val kind: String = "ours",
    /** What it says, for people who use screen readers. */
    val alt: String = "",
    val spots: List<String> = emptyList(),
    /** Its pictures by size, as paths. */
    val images: Map<String, String> = emptyMap(),
    /** Its pictures by size, as addresses (the API's). */
    val urls: Map<String, String> = emptyMap(),
    /** Whether a tap leaves Tyrebiter (the advertiser's own page). */
    val external: Boolean = false,
    val startsAt: String = "",
    val endsAt: String? = null,
    /** How its campaign was bought: "day", "week" or "views" (none for ours, or a banner from before campaigns). */
    val buy: String? = null,
    /** Bought by the thousand views: how far behind it is today (picked by it), and what it's aimed at. */
    val weight: Double? = null,
    val aim: AdAim? = null,
    /** A native ad's words. */
    val native: NativeCopy? = null,
    /** A campaign banner's campaign (migration 149): how a member's own audience names it. */
    val campaign: Long? = null,
) {
    companion object {
        /** One banner, or none when it can't be read (a banner the app can't read is left out, never the whole list). */
        fun from(e: JsonElement?): AdBanner? {
            val o = e as? JsonObject ?: return null
            val id = (o["id"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull ?: return null
            fun strings(k: String) = (o[k] as? JsonArray)?.mapNotNull { AdsJson.string(it) } ?: emptyList()
            fun map(k: String) = (o[k] as? JsonObject)?.mapNotNull { (key, v) -> AdsJson.string(v)?.let { key to it } }?.toMap() ?: emptyMap()
            val n = o["native"] as? JsonObject
            val native = n?.let {
                val h = AdsJson.string(it["headline"]); val b = AdsJson.string(it["body"]); val c = AdsJson.string(it["cta"]); val name = AdsJson.string(it["name"])
                if (h != null && b != null && c != null && name != null) NativeCopy(h, b, c, name) else null
            }
            return AdBanner(
                id = id, kind = AdsJson.string(o["kind"]) ?: "ours", alt = AdsJson.string(o["alt"]) ?: "", spots = strings("spots"), images = map("images"), urls = map("urls"),
                external = (o["external"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: false, startsAt = AdsJson.string(o["starts_at"]) ?: "",
                endsAt = AdsJson.string(o["ends_at"]), buy = AdsJson.string(o["buy"]), weight = AdsJson.number(o["weight"]), aim = AdAim.from(o["aim"]), native = native,
                campaign = (o["campaign"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull,
            )
        }
    }
}

/** GET /api/ads: the spots' settings as the site stores them, and the banners running now. */
data class AdsData(
    /** Which spots are on, as stored (the defaults fill any gap: `on(spot, words)`). */
    val spots: Map<String, JsonElement> = emptyMap(),
    val banners: List<AdBanner> = emptyList(),
) {
    /** Whether a spot is on: its setting when it's a yes or no, else the default (adSettings()). */
    fun on(spot: String, words: AdWords): Boolean =
        (spots[spot] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: words.defaults.spots[spot] ?: false

    companion object {
        fun parse(text: String): AdsData = from(runCatching { TyrebiterApi.json.parseToJsonElement(text) }.getOrNull())

        fun from(e: JsonElement?): AdsData {
            val o = e as? JsonObject ?: return AdsData()
            val spots = ((o["settings"] as? JsonObject)?.get("spots") as? JsonObject) ?: JsonObject(emptyMap())
            return AdsData(spots, (o["banners"] as? JsonArray)?.mapNotNull { AdBanner.from(it) } ?: emptyList())
        }
    }
}

/**
 * A member's own audience (GET /api/ads/mine = ad_audience_mine(), migration 149): the Dealer Ads they're in the audience of, by why
 * (where they live, or what they looked at). Asked for only while they're logged in, kept only in memory, and empty while
 * "Show me ads based on what I look at" is off.
 */
data class AdAudience(val on: Boolean = false, val place: List<Long> = emptyList(), val looked: List<Long> = emptyList()) {
    companion object {
        /** audienceOf(): only whole, positive numbers; anything else is nobody's. */
        fun from(e: JsonElement?): AdAudience {
            val o = e as? JsonObject ?: return AdAudience()
            fun ids(k: String) = (o[k] as? JsonArray)?.mapNotNull { j ->
                AdsJson.number(j)?.takeIf { it > 0 && it == Math.floor(it) && it <= 9_007_199_254_740_991.0 }?.toLong()
            } ?: emptyList()
            val on = (o["on"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
            return AdAudience(on, ids("place"), ids("looked"))
        }

        fun parse(text: String): AdAudience = from(runCatching { TyrebiterApi.json.parseToJsonElement(text) }.getOrNull())
    }
}

/**
 * What a page is about, as an ad can be aimed at it (the website's AdContext), with the postcode a search is near (for
 * Dealer Ads): never anything about the person (that's their own AdAudience).
 */
data class AdContext(val cat: String? = null, val state: String? = null, val min: Double? = null, val max: Double? = null, val pc: String? = null) {
    companion object {
        /** A page about nothing in particular (the home screen, the watchlist). */
        val NONE = AdContext()
    }
}

/** An ad among a list of results: after how many listings, which spot, and which of its banners (n). */
data class FeedAdSlot(val after: Int, val spot: String, val n: Int)

/** Reading the API's JSON the way the website's JavaScript does: a string only when it's one, a number only when it's one. */
internal object AdsJson {
    fun string(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.content
    fun number(e: JsonElement?): Double? = (e as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it.isFinite() }
}

/** The website's rules for its ad spots (src/lib/ads.ts, adOptions.ts), as the apps use them. */
object AdLines {
    /** running(): on its dates at this moment. */
    fun running(b: AdBanner, now: Instant): Boolean {
        val start = Words.instant(b.startsAt) ?: return false
        if (start.isAfter(now)) return false
        val end = b.endsAt ?: return true
        return Words.instant(end)?.isAfter(now) ?: false
    }

    /** aimedAt(): every part it's aimed by is on the page (a page with no category never shows one aimed at categories), and a price range overlaps the page's. */
    fun aimedAt(aim: AdAim?, ctx: AdContext): Boolean {
        if (aim == null) return true
        val lo = ctx.min?.takeIf { it.isFinite() }
        val hi = ctx.max?.takeIf { it.isFinite() }
        if (aim.cats.isNotEmpty() && !(ctx.cat?.let { it.isNotEmpty() && aim.cats.contains(it) } ?: false)) return false
        if (aim.states.isNotEmpty() && !(ctx.state?.let { it.isNotEmpty() && aim.states.contains(it.uppercase()) } ?: false)) return false
        if (aim.min != null || aim.max != null) {
            if (lo == null && hi == null) return false
            if (aim.max != null && lo != null && lo > aim.max) return false
            if (aim.min != null && hi != null && hi < aim.min) return false
        }
        return true
    }

    /** The sizes a banner needs for a spot: each box's, and what goes with them (a native ad's logo). */
    fun sizes(spot: String, words: AdWords): List<String> = (words.boxes[spot] ?: emptyList()).map { it.size } + (words.also[spot] ?: emptyList())

    /**
     * adChosen(): why Dealer Ads with an audience are this person's: "near" (the page searches near one of its postcodes),
     * "place" (they live in one) or "looked" (they looked at its business's listings or ones like them); none when it isn't
     * theirs to see, or it has no audience.
     */
    fun chosen(b: AdBanner, ctx: AdContext, mine: AdAudience?): String? {
        val aim = b.aim ?: return null
        val campaign = b.campaign ?: return null
        if (!aim.who) return null
        val pc = ctx.pc
        if (!pc.isNullOrEmpty() && aim.pcs.contains(pc)) return "near"
        if (mine?.place?.contains(campaign) == true) return "place"
        if (mine?.looked?.contains(campaign) == true) return "looked"
        return null
    }

    /** inAudience(): every ad is for this person but Dealer Ads with an audience, which is only for its own. */
    fun inAudience(b: AdBanner, ctx: AdContext, mine: AdAudience?): Boolean = b.aim?.who != true || chosen(b, ctx, mine) != null

    /** candidates(): those bought by the day or week (the spot is theirs alone), else those bought by the thousand views aimed at this page (and, Dealer Ads with an audience, at this person) with views to show, else ours. */
    fun candidates(spot: String, data: AdsData, words: AdWords, now: Instant?, ctx: AdContext, mine: AdAudience? = null): List<AdBanner> {
        if (!data.on(spot, words)) return emptyList()
        val need = sizes(spot, words)
        val here = data.banners.filter { b ->
            b.spots.contains(spot) && need.all { !b.images[it].isNullOrEmpty() } && (spot != "native" || b.native != null) && (now == null || running(b, now))
        }
        val owned = here.filter { it.kind == "paid" && it.buy != "views" }
        if (owned.isNotEmpty()) return owned
        val shared = here.filter { it.kind == "paid" && it.buy == "views" && (it.weight ?: 0.0) > 0 && aimedAt(it.aim, ctx) && inAudience(it, ctx, mine) }
        return shared.ifEmpty { here.filter { it.kind == "ours" } }
    }

    /** weighted(): one of those shared by views, by weight: n chooses where along the weights it falls. */
    fun weighted(c: List<AdBanner>, n: Int): AdBanner {
        val total = c.sumOf { it.weight ?: 0.0 }
        var at = (((n * 0.6180339887498949) % 1 + 1) % 1) * total
        for (b in c) {
            at -= b.weight ?: 0.0
            if (at < 0) return b
        }
        return c.last()
    }

    /** adFor(): the banner a spot shows (the n-th of those it can show; by weight when they're shared by views), or none: the apps never show the "Ad space" card. */
    fun pick(spot: String, data: AdsData, words: AdWords, now: Instant?, n: Int, ctx: AdContext, mine: AdAudience? = null): AdBanner? {
        val c = candidates(spot, data, words, now, ctx, mine)
        val first = c.firstOrNull() ?: return null
        if (first.buy == "views") return weighted(c, n)
        return c[((n % c.size) + c.size) % c.size]
    }

    /** boxFor(): the size a spot shows in a space this wide: the biggest that fits. */
    fun box(spot: String, width: Double, words: AdWords): String {
        val boxes = words.boxes[spot] ?: emptyList()
        var pick = boxes.firstOrNull()?.size ?: "300x250"
        for (b in boxes) if (width >= b.from) pick = b.size
        return pick
    }

    /** feedAdSlots(): where the ads go among a list of results: one column gets the search spot after the 4th and the 10th listing and a native ad after the 7th; a grid keeps them to whole rows (the 6th, 12th and 18th, rounded up to a full row). Only between listings, never after the last. */
    fun feedSlots(count: Int, cols: Int): List<FeedAdSlot> {
        val c = maxOf(1, cols)
        val want = if (c == 1) listOf(FeedAdSlot(4, "search", 0), FeedAdSlot(7, "native", 0), FeedAdSlot(10, "search", 1))
        else listOf(FeedAdSlot(6, "search", 0), FeedAdSlot(12, "native", 0), FeedAdSlot(18, "search", 1)).map { it.copy(after = (it.after + c - 1) / c * c) }
        val out = mutableListOf<FeedAdSlot>()
        for (s in want) {
            var after = s.after
            while (out.any { it.after == after }) after += c
            if (count > after) out.add(s.copy(after = after))
        }
        return out
    }

    /** adAimWhat(): what a campaign is aimed at, as "Why you're seeing it" says it ("Boats & marine in Queensland, priced $20,000 to $50,000"); none when it isn't aimed at all. */
    fun aimWhat(aim: AdAim?, words: AdWords): String? {
        if (aim == null) return null
        val cats = aim.cats.map { words.names.cats[it] ?: it }
        val states = aim.states.map { words.names.states[it.uppercase()] ?: it }
        if (cats.isEmpty() && states.isEmpty() && aim.min == null && aim.max == null) return null
        fun list(xs: List<String>, last: String) = if (xs.size <= 1) xs.joinToString("") else xs.dropLast(1).joinToString(", ") + " $last " + xs.last()
        var what = if (cats.isEmpty()) "anything" else list(cats, "and")
        if (states.isNotEmpty()) what += " in ${list(states, "or")}"
        what += when {
            aim.min != null && aim.max != null -> ", priced ${Words.money(aim.min)} to ${Words.money(aim.max)}"
            aim.min != null -> ", priced from ${Words.money(aim.min)}"
            aim.max != null -> ", priced up to ${Words.money(aim.max)}"
            else -> ""
        }
        return what
    }

    /**
     * adWhy(): why an ad is there: one of ours; a spot a business booked by the day or the week (or before campaigns); views
     * shared with other ads, or what its campaign was aimed at; and for Dealer Ads, why it's this person's (`chosen`:
     * "near", "place" or "looked").
     */
    fun why(kind: String, buy: String?, aim: AdAim?, words: AdWords, chosen: String? = null): String {
        if (kind == "ours") return words["ours"]
        if (buy == "views") {
            val base = aimWhat(aim, words)?.let { words["aimed"].replace("{what}", it) } ?: words["shared"]
            return if (chosen in listOf("near", "place", "looked")) "$base ${words[chosen!!]}" else base
        }
        return words["owned"]
    }

    fun why(b: AdBanner, words: AdWords, chosen: String? = null): String = why(b.kind, b.buy, b.aim, words, chosen)

    /** nearPostcode(): the postcode a search near a place is near ("Toowoomba, QLD 4350" or "4350" is 4350). */
    fun nearPostcode(near: String?): String? {
        val t = near?.trim() ?: return null
        if (t.length < 4) return null
        val digits = t.takeLast(4)
        if (!digits.all { it in '0'..'9' }) return null
        if (t.length > 4 && t[t.length - 5] in '0'..'9') return null
        return digits
    }

    /** searchContext(): a search's page, by its filters: the category, the state, the price range searched and the postcode it's near. */
    fun searchContext(f: Map<String, String>): AdContext {
        fun n(v: String?): Double? = v?.takeIf { it.isNotEmpty() }?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0 }
        return AdContext(f["cat"]?.ifEmpty { null }, f["state"]?.ifEmpty { null }, n(f["min"]), n(f["max"]), nearPostcode(f["near"]))
    }

    /** listingContext(): a listing's page: its category and state, and its price now (the bid, else the price it starts at) as both ends of the range. */
    fun listingContext(category: String?, state: String?, currentBid: Double?, startPrice: Double?): AdContext {
        val bid = currentBid ?: 0.0
        val start = startPrice ?: 0.0
        val price = if (bid > 0) bid else if (start > 0) start else null
        return AdContext(category?.ifEmpty { null }, state?.ifEmpty { null }, price, price)
    }

    /** adSeenBody(): a view (or a tap) to count: the banner and its spot, the size it was shown at and what the page is about; with the app it came from ("android"), so the API knows it's the app. */
    fun seenBody(id: Long, spot: String, size: String?, ctx: AdContext?, app: String? = null): JsonObject = buildJsonObject {
        put("id", id)
        put("s", spot)
        if (size != null) put("z", size)
        ctx?.cat?.takeIf { it.isNotEmpty() }?.let { put("c", it) }
        ctx?.state?.takeIf { it.isNotEmpty() }?.let { put("st", it.uppercase()) }
        if (app != null) put("app", app)
    }
}

/** GET /api/ads: the spots' settings and the banners running now (the same for everyone, a minute at the edge). */
suspend fun TyrebiterApi.ads(): AdsData = AdsData.parse(publicGet("/api/ads", beside = true))

/** GET /api/ads/mine (migration 149): the Dealer Ads this member's in the audience of, by why; only while they're logged in. */
suspend fun TyrebiterApi.adsMine(): AdAudience = AdAudience.parse(call("GET", "/api/ads/mine"))

/** POST /api/ads/seen: a view counted, saying it's the app; nothing comes back, and a failure is let go. */
suspend fun TyrebiterApi.adSeen(body: JsonObject) {
    runCatching { publicPost("/api/ads/seen", body) }
}

/** POST /api/ads/click: a tap counted, and where it goes (our page on the site's address, or the advertiser's); none for an ad that isn't running any more, or when Tyrebiter can't be reached. */
suspend fun TyrebiterApi.adClick(body: JsonObject): String? = runCatching {
    val (text, status) = publicPost("/api/ads/click", body)
    if (status !in 200..299) null else AdsJson.string(TyrebiterApi.json.parseToJsonElement(text).jsonObject["go"])
}.getOrNull()

/** POST /api/ads/report: someone reporting an ad (as the member when they're logged in); the API's refusal in its words. */
suspend fun TyrebiterApi.reportAd(id: Long, spot: String, reason: String, note: String?) {
    call("POST", "/api/ads/report", buildJsonObject {
        put("id", id)
        put("s", spot)
        put("reason", reason)
        if (!note.isNullOrBlank()) put("note", note)
        put("app", "android")
    })
}
