package au.com.tyrebiter.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.toMutableStateList
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi

/** Each tab's stack, saved as the routes' keys. */
private val StacksSaver = listSaver<Map<Tab, SnapshotStateList<Route>>, String>(
    save = { stacks -> Tab.entries.map { tab -> stacks.getValue(tab).joinToString("\u0001") { it.key } } },
    restore = { saved ->
        Tab.entries.mapIndexed { i, tab ->
            tab to (saved.getOrNull(i)?.split("\u0001")?.mapNotNull(Route::from)?.ifEmpty { null } ?: listOf(tab.root)).toMutableStateList()
        }.toMap()
    },
)

/**
 * The app: four tabs (Discover, Notifications, Watchlists, My Tyrebiter), each with its own back stack. Tapping the tab
 * you're on takes it back to its start, as Trade Me's app does.
 */
@Composable
fun TyrebiterApp(api: TyrebiterApi, shared: Shared, siteUrl: String, link: Route? = null, onLinkHandled: () -> Unit = {}) {
    val stacks = rememberSaveable(saver = StacksSaver) { Tab.entries.associateWith { mutableListOf(it.root).toMutableStateList() } }
    var tab by rememberSaveable { mutableStateOf(Tab.Discover) }
    val stack = stacks.getValue(tab)
    val uri = LocalUriHandler.current

    // a link to a listing opens it on Discover
    LaunchedEffect(link) {
        if (link != null) {
            tab = Tab.Discover
            stacks.getValue(Tab.Discover).add(link)
            onLinkHandled()
        }
    }

    BackHandler(enabled = stack.size > 1) { stack.removeAt(stack.lastIndex) }

    val nav = Nav(
        go = { stack.add(it) },
        back = { if (stack.size > 1) stack.removeAt(stack.lastIndex) },
        web = { path -> uri.openUri(siteUrl.trimEnd('/') + path) },
    )

    Scaffold(
        containerColor = C.bg,
        bottomBar = {
            TabBar(tab) { t ->
                if (t == tab) stacks.getValue(t).let { s -> while (s.size > 1) s.removeAt(s.lastIndex) } else tab = t
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            Screen(stack.last(), api, shared, nav)
        }
    }
}

/** The four tabs along the bottom. */
@Composable
fun TabBar(current: Tab, onSelect: (Tab) -> Unit) {
    NavigationBar(containerColor = C.bg, tonalElevation = 0.dp) {
        Tab.entries.forEach { t ->
            val on = t == current
            NavigationBarItem(
                selected = on,
                onClick = { onSelect(t) },
                icon = { Glyph(t.icon, color = if (on) C.ink else C.muted) },
                label = { Text(t.title, style = T.small.copy(fontSize = 11.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.SemiBold, color = if (on) C.ink else C.muted), maxLines = 1) },
                colors = NavigationBarItemDefaults.colors(indicatorColor = C.panel),
            )
        }
    }
}

/** How a screen moves you on: to another screen, back, or to a page on the website. */
class Nav(val go: (Route) -> Unit, val back: () -> Unit, val web: (String) -> Unit)

@Composable
private fun Screen(route: Route, api: TyrebiterApi, shared: Shared, nav: Nav) {
    when (route) {
        Route.Discover -> DiscoverScreen(api, shared, nav)
        Route.Categories -> CategoriesScreen(api, shared, nav)
        Route.Search -> SearchScreen(nav)
        is Route.Results -> ResultsScreen(route, api, shared, nav)
        is Route.Listing -> ListingScreen(route.id, api, shared, nav)
        Route.Notifications -> SignedOut(
            "Notifications.",
            "Never miss a moment.",
            "Sign in for alerts when you're outbid, when something you're watching is about to close, when a seller answers your question, and when your saved searches find something new.",
            nav, "/account/notifications",
        )
        Route.Watchlists -> SignedOut(
            "Watchlists.",
            "Keep an eye on listings.",
            "Tap the heart on any listing to watch it. We'll remind you before it closes, everything you bid on shows here, and your saved searches live here too. All you need is a free account.",
            nav, "/watchlist",
        )
        Route.Account -> SignedOut(
            "My Tyrebiter.",
            "Buy and sell anything with tyres.",
            "Join free to watch listings, save searches and get alerts. ${shared.words.authFree} To bid, buy, ask sellers questions or list your own, top up once to get authenticated.",
            nav, "/account",
        )
    }
}
