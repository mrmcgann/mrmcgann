package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.NearWords
import au.com.tyrebiter.app.data.Place
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Near a suburb or postcode, in the filter sheet's Location (migration 123): the website's box. The suburbs and postcodes
 * to pick come from GET /api/places as someone types (`places`; a postcode typed in full first, as itself); a place is
 * picked from the list. Picking one clears the state (the sheet's Location is one or the other); the distance is 50 km
 * until another is chosen. Without `places` (the screenshots) nothing is looked up.
 *
 * Above it, Pick-up near me (migration 125: the reference site's, in its apps): where the phone is, roughly and just once
 * ([NearMe]), to the nearest suburb, searched near with only what can be picked up. Without `nearMe` (the screenshots)
 * the button does nothing.
 */
@Composable
fun NearField(
    words: NearWords, near: String?, within: String?, places: (suspend (String) -> List<Place>)?, nearMe: NearMe? = null,
    /** It narrows a search, so there's Pick-up near me, and the place can be taken off; not where a place is what's asked
     *  for (Find a mechanic). */
    search: Boolean = true,
    change: (Map<String, String>) -> Unit,
) {
    var text by remember(near) { mutableStateOf(near ?: "") }
    // only what's typed here is looked up (never the place the search is already near)
    var typed by remember(near) { mutableStateOf(false) }
    var found by remember(near) { mutableStateOf(emptyList<Place>()) }
    // the distance chosen before a place is (kept for when one is)
    var chosen by remember(near) { mutableStateOf<String?>(null) }
    val current = chosen ?: words.within(within)
    // Pick-up near me: looking, what went wrong, and whether the phone's settings would help
    var locating by remember { mutableStateOf(false) }
    var meSaid by remember(near) { mutableStateOf<String?>(null) }
    var off by remember(near) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(text, typed) {
        val q = text.trim()
        if (!typed || places == null || q.length < 2 || q == near) {
            found = emptyList()
            return@LaunchedEffect
        }
        // a moment's pause while they type, then the places that match (the edge keeps each answer a day)
        delay(200)
        found = try { places(q) } catch (e: CancellationException) { throw e } catch (e: Exception) { emptyList() }
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (search) Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).background(C.soft, RoundedCornerShape(Shape.field))
                .clickable(enabled = !locating, role = Role.Button) {
                    val me = nearMe ?: return@clickable
                    scope.launch {
                        locating = true
                        meSaid = null
                        off = false
                        try {
                            val p = me.find()
                            text = p.label
                            typed = false
                            found = emptyList()
                            change(mapOf("near" to p.label, "within" to if (current == words.defaultWithin) "" else current, "state" to "", "district" to "", "pickup" to "1"))
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: NearMeOff) {
                            meSaid = words.me("off")
                            off = true
                        } catch (e: ApiFailure) {
                            meSaid = e.message
                        } catch (_: Exception) {
                            meSaid = words.me("failed")
                        } finally {
                            locating = false
                        }
                    }
                }
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Glyph(Ico.Pin, size = 18.dp, color = C.blue)
            Text(if (locating) words.me("finding") else words.me("button"), style = T.strong, color = C.blue)
        }
        meSaid?.let { said ->
            Text(said, style = T.small, color = C.ink)
            if (off && nearMe != null) TextLink(words.me("settings"), { nearMe.settings() })
        }
        if (search) Text(words.me("note"), style = T.small)
        Field(words["title"], text, { text = it; typed = true }, placeholder = words["placeholder"], kind = FieldKind.Suburb)
        if (found.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().background(C.soft, RoundedCornerShape(Shape.field))) {
                found.forEachIndexed { i, p ->
                    Text(
                        words.line(p), style = T.label,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .clickable(role = Role.Button) {
                                text = p.label
                                typed = false
                                found = emptyList()
                                change(mapOf("near" to p.label, "within" to if (current == words.defaultWithin) "" else current, "state" to "", "district" to ""))
                            }
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                    )
                    if (i < found.lastIndex) HorizontalDivider(color = C.line, modifier = Modifier.padding(start = 16.dp))
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SelectBox(words["distance"], words.within, current, Modifier.weight(1f)) { v ->
                chosen = v
                if (near != null) change(mapOf("within" to if (v == words.defaultWithin) "" else v))
            }
            if (near != null && search) TextLink(words["clear"], { text = ""; found = emptyList(); change(mapOf("near" to "", "within" to "")) })
        }
        Text(words["hint"], style = T.small)
    }
}
