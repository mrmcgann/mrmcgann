package au.com.tyrebiter.app.ui

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.toMutableStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.CardPrices
import au.com.tyrebiter.app.data.LivePrices
import au.com.tyrebiter.app.data.Reach
import au.com.tyrebiter.app.data.ReachTop
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Steady
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.answerWarning
import au.com.tyrebiter.app.data.appConfig
import au.com.tyrebiter.app.push.Push
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Each tab's stack, saved as the routes' keys. */
private val StacksSaver = listSaver<Map<Tab, SnapshotStateList<Route>>, String>(
    save = { stacks -> Tab.entries.map { tab -> stacks.getValue(tab).joinToString("\u0001") { it.key } } },
    restore = { saved ->
        Tab.entries.mapIndexed { i, tab ->
            tab to (saved.getOrNull(i)?.split("\u0001")?.mapNotNull(Route::from)?.ifEmpty { null } ?: listOf(tab.root)).toMutableStateList()
        }.toMap()
    },
)

/** A route or none, kept as its key. */
private val MaybeRouteSaver = androidx.compose.runtime.saveable.Saver<Route?, String>(save = { it?.key ?: "" }, restore = { Route.from(it) })

/**
 * The app: four tabs (Discover, Notifications, Watchlists, My Tyrebiter), each with its own back stack, and signing in
 * or joining over the top. Tapping the tab you're on takes it back to its start, as the reference site's app does.
 */
/** What the API says at start-up (/api/app/config): the oldest version that may still be used, where to update, a notice. */
val LocalAppConfig = compositionLocalOf<AppConfig?> { null }

@Composable
fun TyrebiterApp(
    api: TyrebiterApi, shared: Shared, siteUrl: String, member: MemberSession, link: String? = null,
    /** Where a button on an alert (a listing, at a step: migration 174) or a shortcut under the app's icon goes, in place of a
     *  link. */
    asked: Route? = null,
    version: String = "1.0.0",
    /** Whether Tyrebiter can be reached, as the app finds out from its own calls (none in the screenshots). */
    reach: Reach? = null,
    /** How old what's on the screen is, when it isn't new. */
    steady: Steady? = null,
    /** Keeps where the status page is on this phone, for the next time the app opens without reaching Tyrebiter. */
    keepStatusPage: (String) -> Unit = {},
    /** Told which screen's showing, for what's said of a crash (CrashWatch). */
    turned: (String) -> Unit = {},
    /** Showing it's them again before something that matters is changed, over whatever's on screen (none in the screenshots). */
    fresh: FreshAsk? = null,
    onLinkHandled: () -> Unit = {},
) {
    var config by remember { mutableStateOf<AppConfig?>(null) }
    /** Keeps the API's settings, and where it says the status page is. */
    fun keep(fresh: AppConfig?) {
        if (fresh == null) return
        config = fresh
        val page = fresh.statusPage ?: return
        if (reach != null && reach.statusPage != page) {
            reach.statusPage = page
            keepStatusPage(page)
        }
    }
    LaunchedEffect(api) { keep(loadConfig(api)) }
    val stacks = rememberSaveable(saver = StacksSaver) { Tab.entries.associateWith { mutableListOf(it.root).toMutableStateList() } }
    var tab by rememberSaveable { mutableStateOf(Tab.Discover) }
    /** Signing in, joining or a forgotten password, over the top. */
    var auth by rememberSaveable(stateSaver = MaybeRouteSaver) { mutableStateOf(null) }
    /** Where signing in leads once it's done (a listing they were watching, say). */
    var after by rememberSaveable(stateSaver = MaybeRouteSaver) { mutableStateOf(null) }
    val stack = stacks.getValue(tab)
    val context = LocalContext.current
    /** The listings picked to compare, on this phone only. */
    val comparing = remember { Comparing(context.getSharedPreferences("compare", Context.MODE_PRIVATE), shared.words.compare.max) }
    // where the buyer's delivering to, for search results' shipping (migration 94), on this phone only
    val deliverTo = remember { DeliverTo(context.getSharedPreferences("deliver-to", Context.MODE_PRIVATE)) }
    // the last search made with a photo (register section 82): its results say so
    val photoNotes = remember { PhotoNotes() }
    // the ad spots (migration 121): what they pick from, loaded when a screen with one shows
    val ads = remember(api) { AdSpots(api, siteUrl) }
    // prices as they change, for what's on the screen (build 25): the cards' only while somebody's looking
    val follow = rememberCoroutineScope()
    val prices = remember(api) { LivePrices(api, shared.words.live) }
    val cards = remember(prices) { CardPrices(prices, follow) }
    // what time it is by our clock, not the device's: an auction closes on the second we say
    val ours = remember(api) { { api.clock.now() } }
    LifecycleStartEffect(cards) {
        cards.active = true
        onStopOrDispose { cards.active = false }
    }

    fun home(t: Tab) {
        tab = t
        stacks.getValue(t).let { s -> while (s.size > 1) s.removeAt(s.lastIndex) }
    }

    fun go(route: Route) {
        val home = route.home
        when {
            route.overlay -> auth = route
            home != null -> {
                tab = home
                val s = stacks.getValue(home)
                while (s.size > 1) s.removeAt(s.lastIndex)
                if (route != home.root) s.add(route)
            }
            else -> stacks.getValue(tab).add(route)
        }
    }

    /** A link (an App Link, an alert's): its screen in the app, else the page on the website. */
    fun open(link: String) {
        val route = Route.fromLink(link)
        if (route == null) {
            if (link.startsWith("/") && !link.startsWith("//")) Browser.open(context, siteUrl.trimEnd('/') + link)
            return
        }
        // a listing opens on Discover unless you're on a tab that lists them
        if (route is Route.Listing && tab == Tab.Account) tab = Tab.Discover
        go(route)
    }

    var presses by rememberSaveable { mutableIntStateOf(0) }

    /** What an alert's button or a shortcut asked for: in its own place when it's what's on screen already. */
    fun openAsked(route: Route) {
        presses += 1
        if (route is Route.Listing && tab == Tab.Account) tab = Tab.Discover
        val s = stacks.getValue(route.home ?: tab)
        if (s.size > 1 && s.last().page == route.page) s.removeAt(s.lastIndex)
        go(route.pressed(presses))
    }

    val nav = Nav(
        go = ::go,
        push = { route -> stacks.getValue(tab).add(route) },
        back = { if (stack.size > 1) stack.removeAt(stack.lastIndex) },
        web = { path -> Browser.open(context, siteUrl.trimEnd('/') + path) },
        signIn = { then -> after = then; auth = Route.SignIn },
        open = ::open,
        home = ::home,
    )

    LaunchedEffect(link, asked) {
        if (asked != null) openAsked(asked) else if (link != null) open(link)
        if (asked != null || link != null) onLinkHandled()
    }
    // signed in or not, and this phone's alerts
    LaunchedEffect(member) {
        member.start()
        Push.tokens.collect { token -> if (token != null) member.gotPushToken(token) }
    }
    // back in the app: what's changed (the count on Notifications, say)
    val scope = rememberCoroutineScope()
    LifecycleResumeEffect(member) {
        val job = scope.launch {
            if (member.state != MemberSession.State.Unknown) member.load()
            keep(loadConfig(api))
            // a 360° spin taken on this device that hasn't been sent (build 17)
            if (member.signedIn) (context.applicationContext as? au.com.tyrebiter.app.TyrebiterApplication)?.spins?.wake()
        }
        onPauseOrDispose { job.cancel() }
    }

    // too old to use: time for an update, and where to get it
    config?.takeIf { AppConfig.older(version, it.minAndroid) }?.let { c ->
        UpdateScreen(shared, c.androidStore)
        return
    }

    BackHandler(enabled = auth == null && stack.size > 1) { stack.removeAt(stack.lastIndex) }

    // Ctrl and a key (a Chromebook, a tablet's keyboard); not while they're signing in over the top
    LaunchedEffect(Unit) {
        Shortcut.pressed.collect { key ->
            val to = key.tab
            when {
                auth != null -> Unit
                to != null -> if (to == tab) home(to) else tab = to
                key == Shortcut.Search -> if (stacks.getValue(tab).last() != Route.Search) go(Route.Search)
                key == Shortcut.StartListing -> go(Route.ListItem())
            }
        }
    }

    // every screen that's still on a stack keeps its place while another is over it (how far down it was, what's half typed),
    // and once it's gone back from, it's forgotten
    val kept = rememberSaveableStateHolder()
    val there = stacks.flatMap { (t, s) -> s.mapIndexed { i, route -> placeOf(t, i, route) } }.toSet()
    val before = remember { mutableSetOf<String>() }
    LaunchedEffect(there) {
        (before - there).forEach { kept.removeState(it) }
        before.clear()
        before.addAll(there)
    }

    // Tyrebiter can't be reached, they're offline, or what's on the screen isn't new: said across the top, on every screen
    val top = rememberTop(reach, steady, shared.words)
    // it can be again: who's logged in, and the app's settings if they never came
    val backs = rememberBacks(reach)
    LaunchedEffect(backs) {
        if (backs == 0) return@LaunchedEffect
        if (member.signedIn) member.load()
        if (config == null) keep(loadConfig(api))
    }
    // which screen's showing, before anything on it is asked for (so not in an effect): what isn't new on it is its own
    val showing = "$tab ${stack.size} ${stack.last().key}"
    remember(showing) { showing.also { steady?.turned(it); turned(it) } }

    // their own screens, and logging in over the top: never in the app switcher's picture, nor shown to somebody on the phone without asking
    KeepPrivate(auth != null || stack.last().isPrivate, shared)
    // a message that reads like a known scam, wherever one's shown
    val warnings = remember(api, shared, member) { Warnings(shared.words.scam, { id, report -> api.answerWarning(id, report) }, member::words) }

    CompositionLocalProvider(
        LocalMember provides member, LocalAppConfig provides config, LocalComparing provides comparing, LocalDeliverTo provides deliverTo,
        LocalAds provides ads, LocalPhotoNotes provides photoNotes, LocalBacks provides backs,
        LocalNow provides ours, LocalPrices provides prices, LocalCardPrices provides cards,
        LocalWarnings provides warnings,
    ) {
        Box(Modifier.fillMaxSize()) {
            AppFrame(
                tab, member.unread, shared.words.header["list"].orEmpty(),
                onTab = { t -> if (t == tab) home(t) else tab = t }, onList = { go(Route.ListItem()) },
                top = {
                    // nothing here otherwise, so the screens sit under the status bar as before
                    if (top != null) when (top.press) {
                        ReachTop.Press.Status -> {
                            val page = reach?.statusPage
                            OutageBanner(top, shared.words.status.link.takeIf { page != null }) { page?.let { Browser.open(context, it) } }
                        }
                        ReachTop.Press.Reload -> OutageBanner(top, shared.words.status.reload) { Shortcut.press(Shortcut.Refresh) }
                        null -> OutageBanner(top, null) {}
                    }
                },
                // the listings picked to compare, at the foot of every screen but Compare's own
                tray = { if (stack.last() !is Route.Compare) CompareTray(shared, nav) },
            ) {
                Front(tab, stack, kept, shared, nav) { Screen(it, api, shared, nav) }
            }
            auth?.let { start ->
                AuthFlow(start, shared, nav, close = { auth = null; after = null }) { joined ->
                    // signed in: on to where they were going (or, having joined, to their account)
                    auth = null
                    val next = after
                    after = null
                    if (next != null) go(next) else if (joined && tab != Tab.Discover) home(Tab.Account)
                }
            }
            fresh?.let { FreshCheck(it, shared) }
        }
    }
}

/** A screen's place on its tab's stack. */
private fun placeOf(tab: Tab, depth: Int, route: Route) = "${tab.name}\u0001$depth\u0001${route.key}"

/**
 * The screen at the front of a tab, in the room it gets ([Pane]). With room for two, My Tyrebiter's menu stays beside its
 * pages: its own first screen is then the overview, and the pages the menu opens need no way back.
 */
@Composable
fun Front(tab: Tab, stack: List<Route>, kept: SaveableStateHolder, shared: Shared, nav: Nav, screen: @Composable (Route) -> Unit) {
    val route = stack.last()
    val member = LocalMember.current
    val beside = tab == Tab.Account && route.beside && LocalAppWindow.current.two && member.state == MemberSession.State.SignedIn && member.me?.profile != null
    Row(Modifier.fillMaxSize().background(C.bg)) {
        if (beside) AccountMenu(stack.getOrNull(1) ?: Route.Account, shared, nav)
        Pane(route.spread, Modifier.weight(1f)) {
            CompositionLocalProvider(LocalMenuBeside provides beside, LocalWayBack provides !(beside && stack.size <= 2)) {
                kept.SaveableStateProvider(placeOf(tab, stack.lastIndex, route)) { screen(route) }
            }
        }
    }
}

/** The API's settings for the app, or none when it can't be reached. */
private suspend fun loadConfig(api: TyrebiterApi): AppConfig? = try {
    api.appConfig()
} catch (e: Exception) {
    if (e is CancellationException) throw e
    null
}

/** A build too old to use (the API's minimum version is newer): time for an update, and where to get it. */
@Composable
fun UpdateScreen(shared: Shared, store: String?) {
    val words = shared.words.update
    val context = LocalContext.current
    Column(
        Modifier.fillMaxSize().background(C.bg).padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LogoMark(56.dp)
        Text(words.title, style = T.d3, textAlign = TextAlign.Center)
        Text(words.line, style = T.muted, textAlign = TextAlign.Center)
        PillButton(words.button, {
            val url = store ?: words.fallback["android"] ?: "market://details?id=au.com.tyrebiter.app"
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { Browser.open(context, "https://play.google.com/store/apps/details?id=au.com.tyrebiter.app") }
        })
    }
}

/** The four tabs along the bottom, with how many notifications they haven't seen. */
@Composable
fun TabBar(current: Tab, unread: Int = 0, width: Dp = 412.dp, onSelect: (Tab) -> Unit) {
    // each has a quarter of the window, less what's between them: the longest name as big as that lets it be
    val most = (width - 24.dp) / Tab.entries.size / 70.dp
    NavigationBar(containerColor = C.bg, tonalElevation = 0.dp) {
        Tab.entries.forEach { t ->
            val on = t == current
            NavigationBarItem(
                selected = on,
                onClick = { onSelect(t) },
                icon = {
                    if (t == Tab.Notifications && unread > 0) {
                        BadgedBox(badge = { Badge(containerColor = C.berry) { Text(Words.count(unread), style = T.small.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold, color = C.on(C.berry))) } }) {
                            Glyph(t.icon, color = if (on) C.ink else C.muted)
                        }
                    } else {
                        Glyph(t.icon, color = if (on) C.ink else C.muted)
                    }
                },
                label = {
                    NoBigger(most) {
                        Text(t.title, style = T.small.copy(fontSize = 11.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.SemiBold, color = if (on) C.ink else C.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                },
                colors = NavigationBarItemDefaults.colors(indicatorColor = C.panel),
            )
        }
    }
}

/**
 * How a screen moves you on: to another screen, back, to a page on the website, to signing in (and then on to a
 * screen), to a link (an alert's), or straight to a tab's start.
 */
class Nav(
    val go: (Route) -> Unit,
    val back: () -> Unit,
    /** Opens a screen on top of the tab you're on, whatever its own tab (a purchase straight after Buy Now, say). */
    val push: (Route) -> Unit = go,
    val web: (String) -> Unit,
    val signIn: (Route?) -> Unit = {},
    val open: (String) -> Unit = {},
    val home: (Tab) -> Unit = {},
) {
    /** The same, with a way back of the screen's own (out of a form it has open, say). */
    fun backTo(back: () -> Unit) = Nav(go, back, push, web, signIn, open, home)
}

/**
 * The website in the phone's browser, never back into this app: the app opens some of the website's links itself (App
 * Links), so a page it sends people to on the website goes straight to their browser.
 */
object Browser {
    fun open(context: Context, url: String) {
        val view = Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val any = Intent(Intent.ACTION_VIEW, "https://".toUri()).addCategory(Intent.CATEGORY_BROWSABLE)
        val pm = context.packageManager
        // their default browser, else the first one they have ("android" is the chooser, when there's no default)
        val browser = pm.resolveActivity(any, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName?.takeIf { it != "android" && it != context.packageName }
            ?: pm.queryIntentActivities(any, PackageManager.MATCH_ALL).map { it.activityInfo.packageName }.firstOrNull { it != context.packageName }
        try {
            context.startActivity(if (browser != null) Intent(view).setPackage(browser) else view)
        } catch (_: Exception) {
            runCatching { context.startActivity(view) }
        }
    }
}

@Composable
private fun Screen(route: Route, api: TyrebiterApi, shared: Shared, nav: Nav) {
    when (route) {
        Route.Discover -> DiscoverScreen(api, shared, nav)
        Route.Categories -> CategoriesScreen(api, shared, nav)
        Route.Search -> SearchScreen(api, shared, nav)
        is Route.Results -> ResultsScreen(route, api, shared, nav)
        is Route.Listing -> ListingScreen(route.id, api, shared, nav, route.step)
        Route.Notifications -> Members(SignedOutKind.Notifications, shared, nav) { NotificationsScreen(shared, nav) }
        Route.Watchlists -> Members(SignedOutKind.Watchlists, shared, nav) { WatchlistsScreen(shared, nav) }
        Route.SavedSearches -> Members(SignedOutKind.Watchlists, shared, nav) { SavedSearchesScreen(shared, nav) }
        Route.Account -> Members(SignedOutKind.Account, shared, nav) { MyTyrebiterScreen(shared, nav) }
        Route.Details -> Members(SignedOutKind.Account, shared, nav) { DetailsScreen(shared, nav) }
        Route.Alerts -> Members(SignedOutKind.Account, shared, nav) { AlertsScreen(shared, nav) }
        Route.Balance -> Members(SignedOutKind.Account, shared, nav) { BalanceScreen(shared, nav) }
        Route.DeleteAccount -> Members(SignedOutKind.Account, shared, nav) { DeleteAccountScreen(shared, nav) }
        Route.Security -> Members(SignedOutKind.Account, shared, nav) { SecurityScreen(shared, nav) }
        Route.RecentlyViewed -> Members(SignedOutKind.Account, shared, nav) { RecentlyViewedScreen(shared, nav) }
        Route.SavedCards -> Members(SignedOutKind.Account, shared, nav) { SavedCardsScreen(shared, nav) }
        is Route.Reports -> Members(SignedOutKind.Account, shared, nav) { ReportsScreen(route, shared, nav) }
        is Route.Report -> Members(SignedOutKind.Account, shared, nav) { ReportScreen(route.id, shared, nav) }
        is Route.Couriers -> Members(SignedOutKind.Account, shared, nav) { CouriersScreen(route, shared, nav) }
        is Route.Courier -> Members(SignedOutKind.Account, shared, nav) { CourierScreen(route.id, shared, nav) }
        is Route.NewCourier -> Members(SignedOutKind.Account, shared, nav) { NewCourierScreen(route, shared, nav) }
        Route.Chats -> Members(SignedOutKind.Account, shared, nav) { ChatsScreen(shared, nav) }
        is Route.Chat -> Members(SignedOutKind.Account, shared, nav) { ChatScreen(route.id, null, shared, nav) }
        is Route.LotChat -> Members(SignedOutKind.Account, shared, nav) { ChatScreen(null, route.lot, shared, nav) }
        Route.Purchases -> Members(SignedOutKind.Account, shared, nav) { PurchasesScreen(shared, nav) }
        is Route.Purchase -> Members(SignedOutKind.Account, shared, nav) { PurchaseScreen(route.id, shared, nav) }
        is Route.Dispute -> Members(SignedOutKind.Account, shared, nav) { DisputeScreen(route, shared, nav) }
        is Route.FileDispute -> Members(SignedOutKind.Account, shared, nav) { FileDisputeScreen(route.invoice, shared, nav) }
        is Route.Member -> MemberProfileScreen(route.name, api, shared, nav)
        is Route.ListItem -> Members(SignedOutKind.Selling, shared, nav) { ListItemScreen(route, shared, nav) }
        is Route.MyListings -> Members(SignedOutKind.Selling, shared, nav) { MyListingsScreen(route.tab, shared, nav) }
        is Route.MyListing -> Members(SignedOutKind.Selling, shared, nav) { MyListingScreen(route.id, shared, nav, route.step) }
        Route.ShippingTemplates -> Members(SignedOutKind.Selling, shared, nav) { ShippingTemplatesScreen(shared, nav) }
        Route.DealerSpins -> Members(SignedOutKind.Selling, shared, nav) { DealerSpinsScreen(shared, nav) }
        is Route.DealerSpin -> Members(SignedOutKind.Selling, shared, nav) { DealerSpinScreen(route.id, shared, nav) }
        Route.Stores -> StoresScreen(api, shared, nav)
        is Route.Store -> StoreScreen(route, api, shared, nav)
        is Route.Compare -> CompareScreen(route, api, shared, nav)
        is Route.Legal -> LegalScreen(route, api, shared, nav)
        is Route.Help -> HelpScreen(route, api, shared, nav)
        is Route.Finance -> FinanceScreen(route, api, shared, nav)
        is Route.Insurance -> InsuranceScreen(route, api, shared, nav)
        is Route.Inspections -> InspectionsScreen(route, api, shared, nav)
        is Route.Mechanics -> MechanicsScreen(route, api, shared, nav)
        is Route.Value -> ValueScreen(route, shared, nav)
        Route.Reading -> ReadingScreen(api, shared, nav)
        is Route.ReadingList -> ReadingListScreen(route, api, shared, nav)
        is Route.Article -> ArticleScreen(route, api, shared, nav)
        Route.Showroom -> ShowroomScreen(api, shared, nav)
        is Route.ShowroomMake -> ShowroomMakeScreen(route, api, shared, nav)
        is Route.ShowroomModel -> ShowroomModelScreen(route, api, shared, nav)
        // these open over the top; a restored stack lands here
        Route.SignIn, Route.Forgot, is Route.Join -> SignedOut(SignedOutKind.Account, shared, nav)
    }
}

/** A member's screen: waiting while we find out who's signed in, what it's for until they sign in, then the screen. */
@Composable
private fun Members(kind: SignedOutKind, shared: Shared, nav: Nav, content: @Composable () -> Unit) {
    val member = LocalMember.current
    when (member.state) {
        MemberSession.State.Unknown -> Box(Modifier.fillMaxSize().background(C.bg)) { Loading() }
        MemberSession.State.SignedOut -> SignedOut(kind, shared, nav)
        MemberSession.State.SignedIn -> content()
    }
}
