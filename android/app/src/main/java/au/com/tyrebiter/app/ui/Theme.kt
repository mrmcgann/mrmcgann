package au.com.tyrebiter.app.ui

import android.app.UiModeManager
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalRippleConfiguration
import androidx.compose.material3.LocalRippleThemeConfiguration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RippleConfiguration
import androidx.compose.material3.RippleDefaults
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.R

// the two faces come first: the looks' text styles below are made from them as this file's values are set, in order
val Jakarta = FontFamily(
    Font(R.font.jakarta_regular, FontWeight.Normal),
    Font(R.font.jakarta_medium, FontWeight.Medium),
    Font(R.font.jakarta_semibold, FontWeight.SemiBold),
    Font(R.font.jakarta_bold, FontWeight.Bold),
    Font(R.font.jakarta_extrabold, FontWeight.ExtraBold),
)
val Fraunces = FontFamily(Font(R.font.fraunces_semibold_italic, FontWeight.SemiBold, FontStyle.Italic))

/** The look being drawn, with its text styles: the phone's, the light one on a bright box ([OnBright]), or a dialog's at night. */
@Immutable
class Drawn(val look: Look) {
    val type = Type(look)
}

/** The three it can be: by day (and on a bright box at night), by night, and a dialog's at night. */
@Immutable
private class Looks(val light: Drawn, val dark: Drawn, val raised: Drawn)
private val Ordinary = Looks(Drawn(LightLook), Drawn(DarkLook), Drawn(RaisedLook))

/** The same, for somebody who's asked their device for more contrast. */
private val Strong = Looks(Drawn(LightLook.strong()), Drawn(DarkLook.strong()), Drawn(RaisedLook.strong()))
private val LocalLooks = staticCompositionLocalOf { Ordinary }
val LocalDrawn = staticCompositionLocalOf { Ordinary.light }

/** Whether the phone is dark, whatever's being drawn. */
private val LocalNight = staticCompositionLocalOf { false }

/**
 * Tyrebiter's colours, light or dark as the phone is set (Looks.kt has both, and src/lib/appLooks.ts says what each is
 * for), and the "flavours", which are the same in both.
 */
object C {
    val look: Look @Composable @ReadOnlyComposable get() = LocalDrawn.current.look
    val bg: Color @Composable @ReadOnlyComposable get() = look.bg
    val card: Color @Composable @ReadOnlyComposable get() = look.card
    val panel: Color @Composable @ReadOnlyComposable get() = look.panel
    val panel2: Color @Composable @ReadOnlyComposable get() = look.panel2
    val line: Color @Composable @ReadOnlyComposable get() = look.line
    val edge: Color @Composable @ReadOnlyComposable get() = look.edge
    val ink: Color @Composable @ReadOnlyComposable get() = look.ink
    val ink2: Color @Composable @ReadOnlyComposable get() = look.ink2
    val muted: Color @Composable @ReadOnlyComposable get() = look.muted
    val onInk: Color @Composable @ReadOnlyComposable get() = look.onInk
    val night: Color @Composable @ReadOnlyComposable get() = look.night
    val blue: Color @Composable @ReadOnlyComposable get() = look.blue
    val blueFill: Color @Composable @ReadOnlyComposable get() = look.blueFill
    val grapeInk: Color @Composable @ReadOnlyComposable get() = look.grapeInk
    val online: Color @Composable @ReadOnlyComposable get() = look.online
    val urgent: Color @Composable @ReadOnlyComposable get() = look.urgent
    val badBg: Color @Composable @ReadOnlyComposable get() = look.badBg
    val badInk: Color @Composable @ReadOnlyComposable get() = look.badInk
    val badFill: Color @Composable @ReadOnlyComposable get() = look.badFill
    val okBg: Color @Composable @ReadOnlyComposable get() = look.okBg
    val okInk: Color @Composable @ReadOnlyComposable get() = look.okInk
    val sunSoft: Color @Composable @ReadOnlyComposable get() = look.sunSoft
    val sunFaint: Color @Composable @ReadOnlyComposable get() = look.sunFaint
    val skySoft: Color @Composable @ReadOnlyComposable get() = look.skySoft
    val berrySoft: Color @Composable @ReadOnlyComposable get() = look.berrySoft
    val blueSoft: Color @Composable @ReadOnlyComposable get() = look.blueSoft

    /**
     * Behind a field, a chip or a quiet button: our soft grey on the page, white (a lighter grey at night) on a box with a
     * colour of its own ([Filled] says which), where grey is lost.
     */
    val soft: Color @Composable @ReadOnlyComposable get() = if (LocalOnBox.current) look.card else look.panel

    val tangerine = Flavour.tangerine
    val sun = Flavour.sun
    val lime = Flavour.lime
    val sky = Flavour.sky
    val grape = Flavour.grape
    val berry = Flavour.berry
    val mint = Flavour.mint
    val lilac = Flavour.lilac
    val coral = Flavour.coral
    val blueberry = Flavour.blueberry

    /** A link on one of the bright flavours, in either look. */
    val brightLink = Flavour.link

    /** Words on a [fill]: dark on the bright flavours in either look, white on the deep ones, and the look's own on its greys. */
    @Composable
    @ReadOnlyComposable
    fun on(fill: Color): Color = when (fill) {
        look.bg, look.card, look.panel, look.panel2 -> look.ink
        look.ink -> look.onInk
        look.night, look.blueFill -> Color.White
        else -> if (fill in Flavour.deep) Color.White else LightLook.ink
    }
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

/** White words go on the two deep backdrops; dark ones on the rest, day and night. */
fun onBackdrop(key: String?): Color = if (backdrop(key) in Flavour.deep) Color.White else LightLook.ink

/**
 * What's on one of the bright flavours (a notice, "You pay the seller", a mint "Sold"), drawn as it is by day in both looks:
 * dark words, white boxes. [bright] false, for a box that's bright only sometimes, leaves the look as it is.
 */
@Composable
fun OnBright(bright: Boolean = true, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalDrawn provides (if (bright) LocalLooks.current.light else LocalDrawn.current), content = content)
}

/** Whether what's drawn is on a box with a colour of its own ([Filled]: a grey, a bright flavour, a tint), not the page or a white card. */
val LocalOnBox = compositionLocalOf { false }

/**
 * A dialog: at night its greys are a step lighter than the page it's over, so it stands off it. It starts from the phone's own
 * look and the page, whatever box it was opened from.
 */
@Composable
fun Raised(content: @Composable () -> Unit) {
    CompositionLocalProvider(
        LocalDrawn provides LocalLooks.current.run { if (LocalNight.current) raised else light }, LocalOnBox provides false, LocalGutter provides Layouts.gutter, content = content,
    )
}

/** Corner radii, and the page's margin each side (a phone's 20, more in a wide window: [LocalGutter]). */
object Shape {
    val card = 28.dp
    val soft = 24.dp
    val field = 14.dp
    val gutter: Dp
        @Composable
        @ReadOnlyComposable
        get() = LocalGutter.current
}

/** The text styles (the first app's T variants), in a look's colours. */
@Immutable
class Type(look: Look) {
    val d2 = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 36.sp, lineHeight = 38.sp, letterSpacing = (-1.5).sp, color = look.ink)
    val d3 = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp, lineHeight = 31.sp, letterSpacing = (-1).sp, color = look.ink)
    val h = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 21.sp, lineHeight = 25.sp, letterSpacing = (-0.5).sp, color = look.ink)
    val title = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp, lineHeight = 22.sp, letterSpacing = (-0.3).sp, color = look.ink)
    val body = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 23.sp, color = look.ink)
    val strong = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 22.sp, color = look.ink)
    val muted = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 21.sp, color = look.muted)
    val small = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 18.sp, color = look.muted)
    val label = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp, color = look.ink)
    val eyebrow = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.Bold, fontSize = 13.sp, lineHeight = 17.sp, letterSpacing = 0.4.sp, color = look.muted)
    val serif = TextStyle(fontFamily = Fraunces, fontWeight = FontWeight.SemiBold, fontStyle = FontStyle.Italic, fontSize = 36.sp, lineHeight = 40.sp, color = look.blue)
    val price = TextStyle(fontFamily = Jakarta, fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, lineHeight = 21.sp, letterSpacing = (-0.3).sp, color = look.ink)
}

/** The text styles in the look being drawn. */
object T {
    private val type: Type @Composable @ReadOnlyComposable get() = LocalDrawn.current.type
    val d2: TextStyle @Composable @ReadOnlyComposable get() = type.d2
    val d3: TextStyle @Composable @ReadOnlyComposable get() = type.d3
    val h: TextStyle @Composable @ReadOnlyComposable get() = type.h
    val title: TextStyle @Composable @ReadOnlyComposable get() = type.title
    val body: TextStyle @Composable @ReadOnlyComposable get() = type.body
    val strong: TextStyle @Composable @ReadOnlyComposable get() = type.strong
    val muted: TextStyle @Composable @ReadOnlyComposable get() = type.muted
    val small: TextStyle @Composable @ReadOnlyComposable get() = type.small
    val label: TextStyle @Composable @ReadOnlyComposable get() = type.label
    val eyebrow: TextStyle @Composable @ReadOnlyComposable get() = type.eyebrow
    val serif: TextStyle @Composable @ReadOnlyComposable get() = type.serif
    val price: TextStyle @Composable @ReadOnlyComposable get() = type.price
}

/** Whether they've asked their device for more contrast (Android 14 and later: Settings, Display, Colour contrast), as they change it. */
@Composable
private fun moreContrast(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || LocalInspectionMode.current) return false
    val context = LocalContext.current
    val ui = remember(context) { context.getSystemService(UiModeManager::class.java) }
    var contrast by remember(ui) { mutableFloatStateOf(ui.contrast) }
    DisposableEffect(ui) {
        val changed = UiModeManager.ContrastChangeListener { contrast = it }
        ui.addContrastChangeListener(context.mainExecutor, changed)
        onDispose { ui.removeContrastChangeListener(changed) }
    }
    return contrast >= 0.5f
}

/** The app in the phone's own look: light, or dark while the phone is set to it, changing with it; with more contrast for somebody who's asked for it. */
@Composable
fun TyrebiterTheme(dark: Boolean = isSystemInDarkTheme(), strong: Boolean = moreContrast(), content: @Composable () -> Unit) {
    val looks = if (strong) Strong else Ordinary
    val drawn = if (dark) looks.dark else looks.light
    val l = drawn.look
    val t = drawn.type
    // Material's own parts (menus, dialogs, bars, pickers) in the same greys, never its tinted ones
    val scheme = if (dark) darkColorScheme() else lightColorScheme()
    // where the keyboard is (a Chromebook's, or one that's been paired): two rings, so one of them shows on whatever it's on
    val ring = RippleConfiguration(RippleConfiguration.Focus.InsetRing(outerStrokeColor = l.blue, innerStrokeColor = l.bg))
    CompositionLocalProvider(
        LocalLooks provides looks, LocalDrawn provides drawn, LocalNight provides dark,
        LocalRippleThemeConfiguration provides RippleDefaults.InsetFocusRingThemeConfiguration, LocalRippleConfiguration provides ring,
    ) {
        MaterialTheme(
            colorScheme = scheme.copy(
                primary = l.blue, onPrimary = l.onInk, secondary = l.ink, onSecondary = l.onInk,
                background = l.bg, onBackground = l.ink, surface = l.bg, onSurface = l.ink,
                surfaceVariant = l.panel, onSurfaceVariant = l.ink2, outline = l.edge, outlineVariant = l.line, error = l.badInk, onError = l.onInk,
                surfaceContainerLowest = l.bg, surfaceContainerLow = l.bg, surfaceContainer = if (dark) l.panel else l.bg,
                surfaceContainerHigh = if (dark) l.panel2 else l.bg, surfaceContainerHighest = l.panel2, secondaryContainer = l.panel2, onSecondaryContainer = l.ink,
            ),
            typography = Typography(
                bodyLarge = t.body, bodyMedium = t.muted, bodySmall = t.small,
                titleLarge = t.h, titleMedium = t.title, labelLarge = t.label, labelMedium = t.small.copy(fontWeight = FontWeight.Bold),
            ),
            content = content,
        )
    }
}
