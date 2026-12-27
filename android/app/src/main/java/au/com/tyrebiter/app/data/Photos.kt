package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlin.math.ceil
import kotlin.math.max

/**
 * Photos at the size they're shown, the way the reference site serves its photos (src/lib/photoSizes.ts; Fastly's Image Optimizer,
 * infra/fastly.tf): a listing photo or a store's picture on our media route is asked for at the width that covers the
 * space it's drawn in, so the phone never downloads the photo as it was uploaded. The widths and which addresses are
 * assets/shared.json's "photos"; held to the website's by app.json's sizedPhoto and photoPixels cases (PhotoSizeTest).
 * The app's image loader asks every picture through [sized] (ui/Photos.kt), so no screen has to.
 */
@Serializable
data class PhotoSizes(
    /** PHOTO_WIDTHS: the widths a photo comes in, smallest first. */
    val widths: List<Int> = emptyList(),
    /** PHOTO_RESIZABLE: which addresses can be asked for a width (case-insensitive). */
    val resizable: String = "",
) {
    private val pattern by lazy { runCatching { Regex(resizable, RegexOption.IGNORE_CASE) }.getOrNull() }

    /** Whether this address can be asked for at a width. */
    fun canResize(url: String): Boolean = resizable.isNotEmpty() && pattern?.containsMatchIn(url) == true

    /** photoWidth(): the smallest width that covers this many pixels, else the largest. */
    fun width(pixels: Double): Int {
        val px = if (pixels.isFinite()) ceil(pixels) else 0.0
        return widths.firstOrNull { it >= px } ?: widths.lastOrNull() ?: 0
    }

    /** sizedPhoto(): the address at the width that covers this many pixels, or as it is when it can't be resized or
     *  there's no space to fill. */
    fun sized(url: String?, pixels: Double): String? {
        if (url.isNullOrEmpty()) return null
        if (!(pixels > 0) || widths.isEmpty() || !canResize(url)) return url
        return "$url?width=${width(pixels)}"
    }

    /** The address for a space this many pixels wide and tall, cropped to fill it ([pixels]). */
    fun sized(url: String?, width: Double, height: Double): String? = sized(url, pixels(width, height).toDouble())

    companion object {
        /** photoPixels(): how wide a photo must be to fill a space this wide and tall, cropped to fill it: listing photos
         *  are mostly 4:3, so a space taller than that needs a wider photo than the space (an unknown side counts as
         *  nothing). */
        fun pixels(width: Double, height: Double): Int {
            val w = if (width.isFinite() && width > 0) width else 0.0
            val h = if (height.isFinite() && height > 0) height else 0.0
            return ceil(max(w, h * 4 / 3)).toInt()
        }
    }
}
