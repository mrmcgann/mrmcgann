package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/**
 * A legal document as the API serves it (GET /api/legal/{doc}): its version and its sections, the copy filled with the
 * live fees and the business's details. The apps never hold legal wording: this is it.
 */
data class LegalDoc(val doc: String, val version: String?, val html: Boolean, val sections: List<Section>) {
    /** A section: its anchor, its heading and its paragraphs (the privacy policy's are a heading and one paragraph each). */
    data class Section(val id: String, val title: String, val paras: List<String>)

    companion object {
        fun parse(o: JsonObject): LegalDoc {
            val sections = (o["sections"] as? JsonArray).orEmpty().mapNotNull { s ->
                val r = s as? JsonArray ?: return@mapNotNull null
                if (r.size < 2) return@mapNotNull null
                val paras = r.getOrNull(2) as? JsonArray
                // [id, title, [paragraphs]], or (the privacy policy) [title, text]
                if (paras != null) Section(text(r[0]), text(r[1]), paras.map(::text)) else Section(text(r[0]), text(r[0]), listOf(text(r[1])))
            }
            val version = (o["version"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull?.takeIf { it.isNotEmpty() }
            return LegalDoc(text(o["doc"]), version, (o["html"] as? JsonPrimitive)?.content == "true", sections)
        }

        private fun text(v: kotlinx.serialization.json.JsonElement?): String = (v as? JsonPrimitive)?.contentOrNull ?: ""
    }
}

/** Help (GET /api/legal/help): its sections, each with its questions and answers, filled with the live fees. */
data class HelpDoc(val sections: List<Section>) {
    data class Item(val q: String, val a: String)
    data class Section(val id: String, val title: String, val items: List<Item>)

    /** Every answer, in order. */
    val items: List<Item> get() = sections.flatMap { it.items }

    companion object {
        fun parse(o: JsonObject): HelpDoc = HelpDoc((o["sections"] as? JsonArray).orEmpty().mapNotNull { s ->
            val r = s as? JsonArray ?: return@mapNotNull null
            val qs = r.getOrNull(2) as? JsonArray ?: return@mapNotNull null
            val items = qs.mapNotNull { x ->
                val pair = x as? JsonArray ?: return@mapNotNull null
                if (pair.size < 2) null else Item((pair[0] as? JsonPrimitive)?.contentOrNull ?: "", (pair[1] as? JsonPrimitive)?.contentOrNull ?: "")
            }
            Section((r[0] as? JsonPrimitive)?.contentOrNull ?: "", (r.getOrNull(1) as? JsonPrimitive)?.contentOrNull ?: "", items)
        })
    }
}

/**
 * A legal document's page (assets/shared.json "words.legal.pages", from src/lib/pageWords.ts' LEGAL_PAGES): its heading and
 * the lines around the document, and where it sends people next.
 */
@Serializable
data class LegalPageWords(
    val path: String = "",
    val title: String = "",
    val eyebrow: String? = null,
    val heading: String = "",
    val lede: Line = Line(),
    val notice: Line? = null,
    /** [label, link]: where to go next. */
    val links: List<List<String>> = emptyList(),
) {
    /** A line with the document's version in it: as it reads without one, and with one (its `{version}`). */
    @Serializable
    data class Line(val plain: String = "", val version: String = "") {
        /** The line for the document's version (none, or empty: as it reads without one). */
        operator fun invoke(v: String?): String = if (v.isNullOrEmpty()) plain else version.replace("{version}", v)
    }
}

/** Help's words (assets/shared.json "words.legal.help", from HELP_PAGE and HELP_TILES), with its sentences written here (held by app.json). */
@Serializable
data class HelpWords(
    val title: String = "",
    val eyebrow: String = "",
    val heading: String = "",
    val lede: String = "",
    val search: String = "",
    val searchLabel: String = "",
    val none: String = "",
    val stillTitle: String = "",
    val terms: String = "",
    /** The tiles' colours, in turn. */
    val tiles: List<String> = emptyList(),
) {
    /** "12 answers ›", "1 answer ›". */
    fun answers(n: Int) = "$n ${if (n == 1) "answer" else "answers"} ›"

    /** How to reach us: by phone in business hours when we have a number, else by email. */
    fun still(phone: String?, email: String) =
        if (!phone.isNullOrEmpty()) "Call $phone, Monday to Friday, 8:30 am to 5 pm AEST, or email $email." else "Email $email, and we’ll get back to you within a business day."
}

/** The legal pages' and Help's words (assets/shared.json "words.legal"). */
@Serializable
data class LegalWords(val pages: Map<String, LegalPageWords> = emptyMap(), val help: HelpWords = HelpWords())

/** A run of the legal copy: its text, bold or not, and where it links to. */
data class LegalRun(val text: String, val bold: Boolean = false, val href: String? = null)

/** The legal copy and Help, read the website's way (src/lib/pageWords.ts), held by app.json. The iPhone app's are the same. */
object LegalText {
    /** JavaScript's \s. */
    fun space(c: Char): Boolean = when (c.code) {
        0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF -> true
        in 0x2000..0x200A -> true
        else -> false
    }

    private fun letter(c: Char) = c in 'A'..'Z' || c in 'a'..'z'
    private fun wordChar(c: Char) = letter(c) || c in '0'..'9' || c == '_'
    private fun hexDigit(c: Char) = c in '0'..'9' || c in 'a'..'f' || c in 'A'..'F'

    /** The entities the copy's filled values are escaped with, read back (unescapeHtml()): &amp; &lt; &gt; &quot; &apos; &nbsp; and numbers; anything else stays as it is. */
    fun unescape(s: String): String {
        val out = StringBuilder()
        var i = 0
        while (i < s.length) {
            if (s[i] == '&') {
                val semi = s.indexOf(';', i + 1)
                if (semi > i) {
                    val value = entity(s.substring(i + 1, semi))
                    if (value != null) {
                        out.append(value)
                        i = semi + 1
                        continue
                    }
                }
            }
            out.append(s[i])
            i++
        }
        return out.toString()
    }

    private fun entity(name: String): String? {
        if (name.isEmpty()) return null
        if (name[0] == '#') {
            // #digits, or #x then hex digits (the x either case)
            val hex = name.length > 1 && (name[1] == 'x' || name[1] == 'X')
            val digits = name.drop(if (hex) 2 else 1)
            if (digits.isEmpty() || !digits.all { if (hex) hexDigit(it) else it in '0'..'9' }) return null
            // leading zeros say nothing; a number longer than 8 digits is past every character anyway
            val significant = digits.trimStart('0')
            if (significant.length > 8) return null
            val n = if (significant.isEmpty()) 0 else significant.toInt(if (hex) 16 else 10)
            if (n <= 0 || n > 0x10FFFF || n in 0xD800..0xDFFF) return null
            return String(Character.toChars(n))
        }
        return when (name.lowercase()) {
            "amp" -> "&"
            "lt" -> "<"
            "gt" -> ">"
            "quot" -> "\""
            "apos" -> "'"
            "nbsp" -> "\u00A0"
            else -> null
        }
    }

    private data class Tag(val close: Boolean, val name: String, val attrs: String, val end: Int)

    /** A tag at [i] (/<(\/?)([a-z]+)\b([^>]*)>/i): whether it closes, its name in lower case, its attributes, and where it ends. */
    private fun tag(s: String, i: Int): Tag? {
        if (s[i] != '<') return null
        var j = i + 1
        val close = j < s.length && s[j] == '/'
        if (close) j++
        val start = j
        while (j < s.length && letter(s[j])) j++
        if (j == start) return null
        // \b: the name ends where a word character doesn't follow
        if (j < s.length && wordChar(s[j])) return null
        val gt = s.indexOf('>', j)
        if (gt < 0) return null
        return Tag(close, s.substring(start, j).lowercase(), s.substring(j, gt), gt + 1)
    }

    /** An `<a>`'s link: href="…", else href='…' (each the first one, \bhref\s*=\s*…). */
    private fun href(attrs: String): String? {
        for (quote in listOf('"', '\'')) {
            var i = 0
            while (i + 4 <= attrs.length) {
                val at = i
                i++
                if (!attrs.regionMatches(at, "href", 0, 4, ignoreCase = true) || (at > 0 && wordChar(attrs[at - 1]))) continue
                var j = at + 4
                while (j < attrs.length && space(attrs[j])) j++
                if (j >= attrs.length || attrs[j] != '=') continue
                j++
                while (j < attrs.length && space(attrs[j])) j++
                if (j >= attrs.length || attrs[j] != quote) continue
                val end = attrs.indexOf(quote, j + 1)
                if (end < 0) continue
                return attrs.substring(j + 1, end)
            }
        }
        return null
    }

    /** A paragraph of the legal copy as runs (legalRuns()): bold (<b>, <strong>) and links (<a href>), any other tag dropped and its text kept, runs that look the same joined. */
    fun runs(html: String): List<LegalRun> {
        val out = mutableListOf<LegalRun>()
        var bold = 0
        var link: String? = null
        fun push(raw: String) {
            val text = unescape(raw)
            if (text.isEmpty()) return
            val last = out.lastOrNull()
            if (last != null && last.bold == (bold > 0) && last.href == link) {
                out[out.lastIndex] = last.copy(text = last.text + text)
                return
            }
            out.add(LegalRun(text, bold > 0, link))
        }
        var at = 0
        var i = 0
        while (i < html.length) {
            val t = tag(html, i)
            if (t == null) {
                i++
                continue
            }
            push(html.substring(at, i))
            if (t.name == "b" || t.name == "strong") {
                bold = if (t.close) maxOf(0, bold - 1) else bold + 1
            } else if (t.name == "a") {
                link = if (t.close) null else href(t.attrs)?.takeIf { it.isNotEmpty() }?.let(::unescape)
            }
            i = t.end
            at = i
        }
        push(html.substring(at))
        return out
    }

    /** Help's search as you type (helpSearch()): every word (two characters or more) in the question or its answer, the 12 best in order. */
    fun <T> search(items: List<T>, query: String, text: (T) -> Pair<String, String>): Pair<List<String>, List<T>> {
        val words = mutableListOf<String>()
        val word = StringBuilder()
        for (c in query.lowercase()) {
            if (space(c)) {
                if (word.isNotEmpty()) { words.add(word.toString()); word.clear() }
            } else {
                word.append(c)
            }
        }
        if (word.isNotEmpty()) words.add(word.toString())
        val kept = words.filter { it.length > 1 }
        if (kept.isEmpty()) return emptyList<String>() to emptyList()
        val hits = mutableListOf<T>()
        for (it in items) {
            val (q, a) = text(it)
            val hay = "$q $a".lowercase()
            if (kept.all { w -> hay.contains(w) }) hits.add(it)
            if (hits.size == 12) break
        }
        return kept to hits
    }
}

/** A legal document, filled with the live fees and the business's details: terms, seller-terms, website-terms or privacy. */
suspend fun TyrebiterApi.legal(doc: String): LegalDoc = LegalDoc.parse(TyrebiterApi.json.parseToJsonElement(publicGet("/api/legal/${TyrebiterApi.enc(doc)}")).jsonObject)

/** Help: every question and answer, by section. */
suspend fun TyrebiterApi.help(): HelpDoc = HelpDoc.parse(TyrebiterApi.json.parseToJsonElement(publicGet("/api/legal/help")).jsonObject)
