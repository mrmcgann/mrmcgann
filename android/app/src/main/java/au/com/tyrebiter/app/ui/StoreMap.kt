package au.com.tyrebiter.app.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import au.com.tyrebiter.app.data.MapWords
import au.com.tyrebiter.app.data.StoreMap
import coil3.compose.AsyncImage

/**
 * Where a business is (migration 166), on its store's page and each of its listings: our own picture of the map with its
 * pin in the middle, closer or further out, its address, and directions. The pictures come from our own API in the look the
 * phone's in, so nobody's told who's looking. While there's no map to draw from, the address and directions still show.
 * [elsewhere] is what a listing says when it's kept somewhere else.
 */
@Composable
fun StoreMapBox(map: StoreMap, name: String, address: String, words: MapWords, modifier: Modifier = Modifier, elsewhere: String = "") {
    val context = LocalContext.current
    val shape = RoundedCornerShape(22.dp)
    Column(modifier.fillMaxWidth().clip(shape).border(1.dp, C.line, shape).background(C.bg)) {
        if (map.steps.isNotEmpty()) MapPicture(map, listOf(words.alt(name), address).filter { it.isNotEmpty() }.joinToString(", "), words)
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(name, style = T.strong)
                if (address.isNotEmpty()) SelectionContainer { Text(address, style = T.body) }
            }
            PillButton(words["directions"], { openDirections(context, map) }, kind = ButtonKind.Dark)
            if (elsewhere.isNotEmpty()) Text(elsewhere, style = T.muted.copy(color = C.ink2))
        }
    }
}

@Composable
private fun MapPicture(map: StoreMap, says: String, words: MapWords) {
    val context = LocalContext.current
    val api = LocalMember.current.api
    var chosen by rememberSaveable { mutableIntStateOf(words.start) }
    val step = chosen.coerceIn(0, map.steps.lastIndex)
    val url = api.address(map.steps[step].picture(C.look.dark))
    // the last picture that came, under the next one until it's here, so the map never blinks; one that can't be fetched
    // never has the step before in its place
    var before by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    BoxWithConstraints(
        Modifier.fillMaxWidth().height(if (LocalAppWindow.current.two) 340.dp else 260.dp).clipToBounds().background(C.panel).semantics {
            contentDescription = says
            stateDescription = words.steps.getOrElse(step) { "" }
            role = Role.Image
            liveRegion = LiveRegionMode.Polite
        },
    ) {
        // the size it was drawn at, its pin in the middle, cut to the space there is; bigger only where the space is wider
        val scale = maxOf(1f, maxWidth.value / words.width, maxHeight.value / words.height)
        val drawn = Modifier.align(Alignment.Center).requiredSize((words.width * scale).dp, (words.height * scale).dp)
        before?.takeIf { it != url && failed != url }?.let { AsyncImage(it, null, drawn, contentScale = ContentScale.FillBounds) }
        AsyncImage(
            url, null, drawn, contentScale = ContentScale.FillBounds,
            onSuccess = { before = url; failed = null }, onError = { failed = url },
        )
        val box = RoundedCornerShape(14.dp)
        Column(Modifier.align(Alignment.TopEnd).padding(12.dp).clip(box).background(C.card).border(1.dp, C.line, box)) {
            MapStep("+", words["closer"], step > 0) { chosen = step - 1 }
            Box(Modifier.width(44.dp).height(1.dp).background(C.line))
            MapStep("−", words["further"], step < map.steps.lastIndex) { chosen = step + 1 }
        }
        MapCredit(words["credit"]) { Browser.open(context, words["creditHref"]) }
    }
}

@Composable
private fun MapStep(glyph: String, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).clickable(enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Text(glyph, style = T.h.copy(fontSize = 22.sp, color = if (enabled) C.ink else C.muted.copy(alpha = 0.5f))) }
}

/** OpenStreetMap's credit, beside every map made from it. */
@Composable
private fun BoxScope.MapCredit(credit: String, onClick: () -> Unit) {
    Text(
        credit, style = T.small.copy(color = C.ink, textDecoration = TextDecoration.Underline),
        modifier = Modifier.align(Alignment.BottomEnd).background(C.bg.copy(alpha = 0.86f)).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 8.dp, vertical = 4.dp),
    )
}

/** Directions to a business's pin: the phone's maps app when it opens Google Maps' links, else the browser. */
private fun openDirections(context: Context, map: StoreMap) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, map.directions.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
        Browser.open(context, map.directions)
    }
}
