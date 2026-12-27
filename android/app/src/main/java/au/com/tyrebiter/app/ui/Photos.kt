package au.com.tyrebiter.app.ui

import au.com.tyrebiter.app.data.PhotoSizes
import coil3.map.Mapper
import coil3.request.Options
import coil3.size.Size
import coil3.size.pxOrElse

/**
 * Every picture the app loads, asked for at the size Coil measured for it (data/Photos.kt; src/lib/photoSizes.ts): a
 * listing photo or a store's picture on our media route comes at the width that covers its space (cropped to fill it, so a
 * space taller than a 4:3 photo asks for a wider one), the way the reference site serves its photos; anything else (a 360° spin's
 * pictures, the inside, an advert, a photo in development) as it is. Registered once, in the app's image loader
 * (TyrebiterApplication), so no screen has to.
 */
class SizedPhotoMapper(private val photos: PhotoSizes) : Mapper<String, String> {
    override fun map(data: String, options: Options): String? = address(data, options.size).takeIf { it != data }

    /** The address for a picture drawn this size (in pixels), or as it is when nothing was measured or it can't be resized. */
    fun address(url: String, size: Size): String {
        val w = size.width.pxOrElse { 0 }.toDouble()
        val h = size.height.pxOrElse { 0 }.toDouble()
        if (w <= 0 && h <= 0) return url
        return photos.sized(url, w, h) ?: url
    }
}
