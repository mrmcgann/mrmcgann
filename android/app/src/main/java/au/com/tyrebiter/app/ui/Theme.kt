package au.com.tyrebiter.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.R

/** Tyrebiter's colours: bright white with "flavour" colour backdrops (the website's globals.css, the first app's theme). */
object C {
    val bg = Color(0xFFFFFFFF)
    val panel = Color(0xFFF5F5F7)
    val panel2 = Color(0xFFEDEDF0)
    val line = Color(0xFFE3E3E8)
    val ink = Color(0xFF1D1D1F)
    val ink2 = Color(0xFF424245)
    val muted = Color(0xFF6E6E73)
    val blue = Color(0xFF2F5BFF)
    val blueInk = Color(0xFF1D3FCC)
    val urgent = Color(0xFFC2410C)
    val tangerine = Color(0xFFFF7A2F)
    val sun = Color(0xFFFFC93C)
    val lime = Color(0xFFB8E62E)
    val sky = Color(0xFF33C4F2)
    val grape = Color(0xFF7A42E0)
    val berry = Color(0xFFFF4F79)
    val mint = Color(0xFF3DDC97)
    val lilac = Color(0xFFA98BF5)
    val coral = Color(0xFFFF9E80)
    val blueberry = Color(0xFF3558F0)
    val badBg = Color(0xFFFFE3EA)
    val badInk = Color(0xFFB4123E)
}

/** A listing's or category's backdrop colour by its key (sun when unknown). */
fun backdrop(key: String?): Color = when (key) {
    "tangerine" -> C.tangerine
    "lime" -> C.lime
    "sky" -> C.sky
    "grape" -> C.grape
    "berry" -> C.berry
    "mint" -> C.mint
    "lilac" -> C.lilac
    "coral" -> C.coral
    "blueberry" -> C.blueberry
    else -> C.sun
}

/** White words go on the two dark backdrops; ink on the rest. */
fun onBackdrop(key: String?): Color = if (key == "grape" || key == "blueberry") Color.White else C.ink

val Jakarta = FontFamily(
    Font(R.font.jakarta_regular, FontWeight.Normal),
    Font(R.font.jakarta_medium, FontWeight.Medium),
    Font(R.font.jakarta_semibold, FontWeight.SemiBold),
    Font(R.font.jakarta_bold, FontWeight.Bold),
    Font(R.font.jakarta_extrabold, FontWeight.ExtraBold),
)
val Fraunces = FontFamily(Font(R.font.fraunces_semibold_italic, FontWeight.SemiBold, FontStyle.Italic))

/** Corner radii and the page gutter, as in the first app. */
object Shape {
    val card = 28.dp
    val soft = 24.dp
    val field = 14.dp
    val gutter = 20.dp
}

/** The text styles (the first app's T variants). */
object T {
    val d2 = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 36.sp, lineHeight = 38.sp, letterSpacing = (-1.5).sp, color = C.ink)
    val d3 = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp, lineHeight = 31.sp, letterSpacing = (-1).sp, color = C.ink)
    val h = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 21.sp, lineHeight = 25.sp, letterSpacing = (-0.5).sp, color = C.ink)
    val title = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp, lineHeight = 22.sp, letterSpacing = (-0.3).sp, color = C.ink)
    val body = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 23.sp, color = C.ink)
    val strong = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 22.sp, color = C.ink)
    val muted = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 21.sp, color = C.muted)
    val small = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 18.sp, color = C.muted)
    val label = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp, color = C.ink)
    val eyebrow = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Bold, fontSize = 13.sp, lineHeight = 17.sp, letterSpacing = 0.4.sp, color = C.muted)
    val serif = TextStyle(fontFamily = Fraunces, fontWeight = FontWeight.SemiBold, fontStyle = FontStyle.Italic, fontSize = 36.sp, lineHeight = 40.sp, color = C.blue)
    val price = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, lineHeight = 21.sp, letterSpacing = (-0.3).sp, color = C.ink)
}

@Composable
fun TyrebiterTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = C.blue, onPrimary = Color.White, secondary = C.ink, onSecondary = Color.White,
            background = C.bg, onBackground = C.ink, surface = C.bg, onSurface = C.ink,
            surfaceVariant = C.panel, onSurfaceVariant = C.ink2, outline = C.line, error = C.badInk,
            surfaceContainer = C.bg, secondaryContainer = C.panel2,
        ),
        typography = Typography(
            bodyLarge = T.body, bodyMedium = T.muted, bodySmall = T.small,
            titleLarge = T.h, titleMedium = T.title, labelLarge = T.label, labelMedium = T.small.copy(fontWeight = FontWeight.Bold),
        ),
        content = content,
    )
}
