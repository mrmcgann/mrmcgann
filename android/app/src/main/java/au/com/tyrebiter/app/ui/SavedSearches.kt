package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.SavedSearch
import au.com.tyrebiter.app.data.SavedSeen
import au.com.tyrebiter.app.data.SavedWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.savedSearches
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The member's saved searches with how many listings are new on each since they last opened it (migration 153), as the reference
 * site's app counts them: asked each time Discover's shown and each time they come back to the app ([pulls] when they pull
 * it down), since they may have opened one, and more may have been listed; nothing for someone not logged in.
 */
@Composable
fun rememberSavedSearches(api: TyrebiterApi, signedIn: Boolean, pulls: Int = 0): List<SavedSearch> {
    var items by remember { mutableStateOf<List<SavedSearch>>(emptyList()) }
    val scope = rememberCoroutineScope()
    LifecycleResumeEffect(signedIn, pulls) {
        val job = scope.launch {
            items = if (!signedIn) emptyList() else try {
                api.savedSearches()
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                items
            }
        }
        onPauseOrDispose { job.cancel() }
    }
    return items
}

/** How many are new on a saved search ("3 new"), or that nothing is; nothing said when they couldn't be counted just now. */
@Composable
fun SavedCount(count: Int?, words: SavedWords, modifier: Modifier = Modifier) {
    val new = words.count(count)
    when {
        new != null -> Tag(new, C.blueFill, modifier)
        count == 0 -> Text(words["nothing"], style = T.small, modifier = modifier)
    }
}

/**
 * Discover's "Your saved searches", as the website's home page has them: a row to swipe, those with something new first,
 * each opening newest first with the new ones marked.
 */
@Composable
fun SavedSearchesRow(items: List<SavedSearch>, shared: Shared, nav: Nav) {
    val w = shared.words.saved
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.padding(horizontal = Shape.gutter), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            SectionHead(w["title"] + ".")
            Text(w["lede"], style = T.small)
            Text(w["all"] + " ›", style = T.strong.copy(color = C.blue), modifier = Modifier.clickableNoRipple { nav.push(Route.SavedSearches) })
        }
        // six at the most, each as tall as the tallest
        val along = rememberScrollState()
        Sideways(along) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(along).padding(horizontal = Shape.gutter).height(IntrinsicSize.Max),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                w.first(items).forEach { s ->
                    Filled(
                        C.panel,
                        Modifier.width(232.dp).fillMaxHeight().heightIn(min = 116.dp).clip(RoundedCornerShape(20.dp))
                            .clickable(role = Role.Button) { nav.go(Route.Results(s.openQuery, s.label)) },
                        round = 20.dp, pad = PaddingValues(16.dp),
                    ) {
                        Text(s.label, style = T.strong, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.weight(1f))
                        SavedCount(s.newCount, w)
                    }
                }
            }
        }
    }
}

/**
 * The saved searches as a list, on Watchlists and on their own screen: how many are new on each, opened newest first while
 * something is, and deleted.
 */
@Composable
fun SavedSearchList(list: List<SavedSearch>, shared: Shared, nav: Nav, delete: (SavedSearch) -> Unit) {
    val w = shared.words.saved
    if (list.isEmpty()) {
        Empty("No saved searches.", shared.words.watch.searchesEmpty)
        return
    }
    Text(w["lede"], style = T.small)
    Column {
        list.forEach { s ->
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    Modifier.weight(1f).clickable(role = Role.Button) { nav.go(Route.Results(s.openQuery, s.label)) }.padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(s.label, style = T.strong)
                        Text("Saved ${MemberWords.day(s.createdAt)}", style = T.small)
                    }
                    SavedCount(s.newCount, w)
                }
                Box(
                    Modifier.size(44.dp).clickable(role = Role.Button) { delete(s) }.semantics { contentDescription = "Delete the saved search ${s.label}" },
                    contentAlignment = Alignment.Center,
                ) { Glyph(Ico.Close, size = 18.dp, color = C.muted) }
            }
            HorizontalDivider(color = C.line)
        }
    }
}

/**
 * Every saved search on a screen of its own (the website's /watchlist#searches): from Discover, a saved search's results
 * and an alert about new matches.
 */
@Composable
fun SavedSearchesScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<SavedSearch>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            items = member.api.savedSearches()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (items == null) failed = true
            member.words(x)
        }
    }

    // each time it's shown, and back in the app: they've opened one since, or more has been listed
    LifecycleResumeEffect(Unit) {
        val job = scope.launch { load() }
        onPauseOrDispose { job.cancel() }
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Saved searches", nav)
        Refreshable(::load) {
            SavedSearchesContent(items, failed, error, shared, nav, delete = { s ->
                scope.launch {
                    try {
                        member.api.deleteSearch(s.id)
                        items = items?.filter { it.id != s.id }
                        error = null
                    } catch (c: CancellationException) {
                        throw c
                    } catch (x: Exception) {
                        error = member.words(x)
                    }
                }
            }) { scope.launch { load() } }
        }
    }
}

/** The saved searches' screen as it's drawn. */
@Composable
fun SavedSearchesContent(
    items: List<SavedSearch>?, failed: Boolean, error: String?, shared: Shared, nav: Nav, delete: (SavedSearch) -> Unit, retry: () -> Unit = {},
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        ScreenHead("Saved searches.")
        error?.let { Notice(it) }
        when {
            items != null -> SavedSearchList(items, shared, nav, delete)
            failed -> CantReach(retry)
            else -> Loading()
        }
    }
}

/** Over a saved search's results: how many are new since they last looked (each marked on its card), and the rest of them. */
@Composable
fun SavedNoteBox(seen: SavedSeen, w: SavedWords, nav: Nav, modifier: Modifier = Modifier) {
    Filled(C.panel, modifier.fillMaxWidth(), round = 22.dp, pad = PaddingValues(16.dp), gap = 6.dp) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(w["results"]) }
                w.line(seen.newCount)?.let { append(" $it") }
            },
            style = T.body,
        )
        TextLink(w["all"] + " ›", { nav.push(Route.SavedSearches) })
    }
}
