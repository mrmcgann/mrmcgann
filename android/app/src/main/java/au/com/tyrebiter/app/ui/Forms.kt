package au.com.tyrebiter.app.ui

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.error as wrong
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.hintText
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.Words
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What a text box is for: its keyboard, whether it hides what's typed, and what the phone can fill in. */
enum class FieldKind { Text, Email, Password, NewPassword, Phone, Number, Decimal, Code, Name, GivenName, FamilyName, Street, Suburb, Postcode, Url, Plate }

/** The website's colour names in its words ("var(--mint)", "#FFFFFF"), as the watchlist's states say them. */
object Tone {
    @Composable
    @ReadOnlyComposable
    fun of(css: String): Color = when (css) {
        "var(--mint)" -> C.mint
        "var(--sun)" -> C.sun
        "var(--berry)" -> C.berry
        "var(--lilac)" -> C.lilac
        "var(--sky)" -> C.sky
        "var(--panel2)" -> C.panel2
        "#FFFFFF" -> C.bg
        else -> C.panel
    }

    /** Words on that colour. */
    @Composable
    @ReadOnlyComposable
    fun on(css: String): Color = C.on(of(css))
}

/**
 * A labelled text box with its problem under it, in the website's style (a soft box, a red line when it's wrong).
 * Not [enabled]: what stays as it is (a live listing's state, say), greyed.
 */
@Composable
fun Field(
    label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, error: String? = null, hint: String? = null,
    kind: FieldKind = FieldKind.Text, placeholder: String = "", enabled: Boolean = true,
) {
    val code = kind == FieldKind.Code
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FieldLabel(label)
        TextField(
            value = value, onValueChange = onChange, singleLine = true, enabled = enabled,
            placeholder = if (placeholder.isEmpty()) null else ({ Text(placeholder, style = (if (code) T.h else T.body).copy(color = C.muted)) }),
            textStyle = if (code) T.h.copy(fontSize = 26.sp, letterSpacing = 8.sp) else T.body,
            visualTransformation = if (kind == FieldKind.Password || kind == FieldKind.NewPassword) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(capitalization = capitals(kind), autoCorrectEnabled = kind == FieldKind.Text || kind == FieldKind.Street || kind == FieldKind.Suburb, keyboardType = keyboard(kind)),
            shape = RoundedCornerShape(Shape.field),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = C.soft, unfocusedContainerColor = C.soft, errorContainerColor = C.soft, disabledContainerColor = C.soft,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, errorIndicatorColor = Color.Transparent,
                disabledIndicatorColor = Color.Transparent, cursorColor = C.blue, focusedTextColor = C.ink, unfocusedTextColor = C.ink, disabledTextColor = C.muted,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = if (code) 60.dp else 52.dp).fieldEdge(enabled, error)
                .called(label, error).semantics { fill(kind)?.let { contentType = it } },
        )
        when {
            !error.isNullOrEmpty() -> Text(error, style = T.small.copy(color = C.badInk), modifier = Modifier.spoken(error))
            !hint.isNullOrEmpty() -> Text(hint, style = T.small)
        }
    }
}

/**
 * The edge of something that's typed in or chosen from, so it can be found: blue while it's the one being typed in, red while what's in it is wrong, and hardly
 * there while it can't be changed.
 */
@Composable
fun Modifier.fieldEdge(enabled: Boolean = true, problem: String? = null, shape: RoundedCornerShape = RoundedCornerShape(Shape.field)): Modifier {
    var on by remember { mutableStateOf(false) }
    val wrong = !problem.isNullOrEmpty()
    val colour = when { wrong -> C.badInk; on -> C.blue; enabled -> C.edge; else -> C.line }
    return onFocusChanged { on = it.isFocused }.border(if (on) 2.dp else if (wrong) 1.5.dp else 1.dp, colour, shape)
}

/** The words over a text box, which says them itself ([called]), so TalkBack doesn't say them twice. */
@Composable
fun FieldLabel(label: String) = Text(label, style = T.label, modifier = Modifier.semantics { hideFromAccessibility() })

/**
 * What a text box is for, which TalkBack says with what's been typed in it, and what's wrong with that. Never its contentDescription: that's read in place of
 * what's in it, so nobody could hear what they'd typed.
 */
fun Modifier.called(label: String, problem: String? = null): Modifier = semantics {
    hintText = label
    if (!problem.isNullOrEmpty()) wrong(problem)
}

/**
 * Words that have just appeared (what's wrong, how it went), read out as they do. TalkBack reads out what changes in something that was there before, never
 * something that arrives with its words already in it, so it's given them a moment after they're drawn.
 */
@Composable
fun Modifier.spoken(words: String, title: Boolean = false): Modifier {
    var said by remember { mutableStateOf("") }
    LaunchedEffect(words) { delay(100); said = words }
    return clearAndSetSemantics {
        liveRegion = LiveRegionMode.Polite
        contentDescription = said
        if (title) heading()
    }
}

/**
 * Says [words] once to whoever's listening, with nothing drawn and nothing left behind to swipe past: what's come or changed on a screen that was there already (a
 * message, somebody's bid, an answer further down). [atFirst] false: only what comes after the first.
 */
@Composable
fun Aloud(words: String, modifier: Modifier = Modifier, atFirst: Boolean = true) {
    val first = remember { words }
    var said by remember { mutableStateOf("") }
    LaunchedEffect(words) {
        if (words.isEmpty() || (!atFirst && words == first)) return@LaunchedEffect
        delay(100)
        said = words
        delay(5_000)
        said = ""
    }
    Box(modifier.size(1.dp).semantics { liveRegion = LiveRegionMode.Polite; if (said.isNotEmpty()) contentDescription = said })
}

/** Words that have just appeared, read out as they do ([spoken]): what it's doing, how it went. */
@Composable
fun Said(text: String, style: TextStyle, modifier: Modifier = Modifier) = Text(text, style = style, modifier = modifier.spoken(text))

/**
 * The question before something that can't be undone, asked on the page where the button for it was. What they pressed has gone, so this is where TalkBack and a
 * keyboard go on from: it's read out as it appears, and the answers come next.
 */
@Composable
fun Asked(question: String, modifier: Modifier = Modifier, style: TextStyle = T.strong) {
    val here = remember { FocusRequester() }
    val touches = remember { MutableInteractionSource() }
    val on by touches.collectIsFocusedAsState()
    val keys = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    val drawn = LocalInspectionMode.current
    LaunchedEffect(question) { if (!drawn) here.requestFocus() }
    Text(
        question, style = style,
        modifier = modifier.focusRequester(here).focusable(interactionSource = touches)
            .then(if (on && keys) Modifier.border(2.dp, C.blue, RoundedCornerShape(6.dp)) else Modifier),
    )
}

private fun keyboard(kind: FieldKind): KeyboardType = when (kind) {
    FieldKind.Email -> KeyboardType.Email
    FieldKind.Password, FieldKind.NewPassword -> KeyboardType.Password
    FieldKind.Phone -> KeyboardType.Phone
    FieldKind.Number, FieldKind.Code, FieldKind.Postcode -> KeyboardType.Number
    FieldKind.Decimal -> KeyboardType.Decimal
    FieldKind.Url -> KeyboardType.Uri
    else -> KeyboardType.Text
}

private fun capitals(kind: FieldKind): KeyboardCapitalization = when (kind) {
    FieldKind.Name, FieldKind.GivenName, FieldKind.FamilyName, FieldKind.Street, FieldKind.Suburb -> KeyboardCapitalization.Words
    FieldKind.Text -> KeyboardCapitalization.Sentences
    FieldKind.Plate -> KeyboardCapitalization.Characters
    else -> KeyboardCapitalization.None
}

/** What the phone's autofill can put in the box. */
private fun fill(kind: FieldKind): ContentType? = when (kind) {
    FieldKind.Email -> ContentType.EmailAddress + ContentType.Username
    FieldKind.Password -> ContentType.Password
    FieldKind.NewPassword -> ContentType.NewPassword
    FieldKind.Phone -> ContentType.PhoneNumber
    FieldKind.Code -> ContentType.SmsOtpCode
    FieldKind.Name -> ContentType.PersonFullName
    FieldKind.GivenName -> ContentType.PersonFirstName
    FieldKind.FamilyName -> ContentType.PersonLastName
    FieldKind.Street -> ContentType.AddressStreet
    FieldKind.Suburb -> ContentType.AddressLocality
    FieldKind.Postcode -> ContentType.PostalCode
    else -> null
}

/** A message under a form: done (green) or a problem (red), read out as it appears. */
@Composable
fun Notice(text: String, modifier: Modifier = Modifier, ok: Boolean = false) {
    Text(
        text, style = T.muted.copy(color = if (ok) C.okInk else C.badInk),
        modifier = modifier.spoken(text).fillMaxWidth().background(if (ok) C.okBg else C.badBg, RoundedCornerShape(Shape.field)).padding(14.dp),
    )
}

/**
 * A row of choices, one picked (chips, as the website's): an amount, a reminder, why someone's here. Not [enabled]: what
 * stays as it is (a live listing's state, say), greyed. With [edges] (straight on the page, not in a box), what doesn't fit
 * goes on to the edge of the screen, past the page's margin. In a wide window they go on as many lines as they need instead,
 * because a mouse can't swipe a row along, and so they do for somebody whose words are big, where hardly any would be in sight.
 */
@Composable
fun <V> ChipRow(
    choices: List<Pair<V, String>>, selected: V, modifier: Modifier = Modifier, colour: Color = C.ink, onColour: Color = C.on(colour), enabled: Boolean = true,
    edges: Boolean = false, pick: (V) -> Unit,
) {
    if (LocalAppWindow.current.side || (bigWords && choices.size <= 12)) {
        ChipWrap(choices, selected, modifier.alpha(if (enabled) 1f else 0.6f), colour, onColour, enabled, pick)
        return
    }
    val margin = if (edges) Shape.gutter else 0.dp
    Row(
        modifier.past(margin).horizontalScroll(rememberScrollState()).padding(horizontal = margin).alpha(if (enabled) 1f else 0.6f),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        choices.forEach { (value, label) -> ChoiceChip(label, value == selected, colour, onColour, enabled) { pick(value) } }
    }
}

/** As wide as it can be with [margin] more each side, over the margin it sits in: a row that goes on to the screen's edge. */
fun Modifier.past(margin: Dp): Modifier = if (margin == 0.dp) this else layout { row, room ->
    val more = margin.roundToPx()
    val placed = row.measure(room.copy(minWidth = 0, maxWidth = if (room.hasBoundedWidth) room.maxWidth + 2 * more else room.maxWidth))
    layout((placed.width - 2 * more).coerceAtLeast(room.minWidth), placed.height) { placed.placeRelative(-more, 0) }
}

/** The same choices on as many lines as they need, so every one is in sight (what kind of car it is). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun <V> ChipWrap(
    choices: List<Pair<V, String>>, selected: V, modifier: Modifier = Modifier, colour: Color = C.ink, onColour: Color = C.on(colour), enabled: Boolean = true,
    pick: (V) -> Unit,
) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        choices.forEach { (value, label) -> ChoiceChip(label, value == selected, colour, onColour, enabled) { pick(value) } }
    }
}

@Composable
private fun ChoiceChip(label: String, on: Boolean, colour: Color, onColour: Color, enabled: Boolean, pick: () -> Unit) {
    Box(
        Modifier.heightIn(min = 40.dp).background(if (on) colour else C.soft, RoundedCornerShape(50))
            .clickable(enabled = enabled, role = Role.Button, onClick = pick)
            .semantics { this.selected = on }
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = T.label.copy(color = if (on) onColour else C.ink))
    }
}

/** A big heading, then its line, as each member's screen starts. */
@Composable
fun ScreenHead(title: String, sub: String? = null) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = T.d2, modifier = Modifier.semantics { heading() })
        if (!sub.isNullOrEmpty()) Text(sub, style = T.muted)
    }
}

/** A box around a part of a screen: the page's own colour with a soft grey edge, or a colour of its own. */
@Composable
fun Panel(modifier: Modifier = Modifier, fill: Color = C.bg, content: @Composable ColumnScope.() -> Unit) {
    Filled(
        fill, modifier.fillMaxWidth().then(if (fill == C.bg) Modifier.border(1.dp, C.line, RoundedCornerShape(Shape.soft)) else Modifier),
        pad = PaddingValues(20.dp), gap = 12.dp, content = content,
    )
}

/**
 * A column on a [fill] of its own: on one of the bright flavours (a notice on sun, a mint "Sold") everything in it is drawn
 * as it is by day ([OnBright]); on a grey, in the phone's look. Its fields, chips and quiet buttons are white ([C.soft]).
 */
@Composable
fun Filled(
    fill: Color, modifier: Modifier = Modifier, round: Dp = Shape.soft, pad: PaddingValues = PaddingValues(18.dp), gap: Dp = 10.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val coloured = fill != C.bg && fill != C.card
    OnBright(fill in Flavour.all) {
        CompositionLocalProvider(LocalOnBox provides coloured) {
            Column(modifier.background(fill, RoundedCornerShape(round)).padding(pad), verticalArrangement = Arrangement.spacedBy(gap), content = content)
        }
    }
}

/** A row in a menu: its words, maybe a line under them and a count, and a chevron. */
@Composable
fun MenuRow(title: String, onClick: () -> Unit, sub: String? = null, icon: Ico? = null, badge: Int? = null, tint: Color = C.ink) {
    Column {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (icon != null) Glyph(icon, size = 22.dp, color = tint)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = T.strong.copy(color = tint))
                if (!sub.isNullOrEmpty()) Text(sub, style = T.small)
            }
            if (badge != null && badge > 0) {
                Text(
                    Words.count(badge), style = T.label.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = C.on(C.berry)),
                    modifier = Modifier.background(C.berry, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            Glyph(Ico.Chevron, size = 16.dp, color = C.muted)
        }
        HorizontalDivider(color = C.line)
    }
}

/** Copies a value (an amount, a reference, our BSB) and says so for a moment. */
@Composable
fun CopyButton(value: String, label: String) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    Box(
        Modifier.defaultMinSize(minHeight = 34.dp).background(if (copied) C.okBg else C.soft, RoundedCornerShape(50))
            .clickable(role = Role.Button) {
                scope.launch {
                    clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(label, value)))
                    copied = true
                    delay(1_800)
                    copied = false
                }
            }
            .semantics { contentDescription = if (copied) "Copied" else "Copy ${label.lowercase()}" }
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (copied) "Copied" else "Copy", style = T.label.copy(color = if (copied) C.okInk else C.blue))
    }
}

/** A link in words ("Forgot your password?"), the website's blue. */
@Composable
fun TextLink(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, colour: Color = C.blue) {
    Text(
        text, style = T.strong.copy(color = colour),
        modifier = modifier.clickable(role = Role.Button, onClick = onClick).padding(vertical = 6.dp),
    )
}

/** Pull down to load it again (a member's screens: their balance, their alerts, their watchlist). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Refreshable(load: suspend () -> Unit, content: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    val refresh: () -> Unit = {
        scope.launch {
            refreshing = true
            try {
                load()
            } finally {
                refreshing = false
            }
        }
    }
    OnRefresh(refresh)
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = refresh, modifier = Modifier.fillMaxSize()) { content() }
}

/** Ctrl+R on a keyboard, for a screen that's pulled down to load it again. */
@Composable
fun OnRefresh(refresh: () -> Unit) {
    val now by rememberUpdatedState(refresh)
    LaunchedEffect(Unit) { Shortcut.pressed.collect { if (it == Shortcut.Refresh) now() } }
}
