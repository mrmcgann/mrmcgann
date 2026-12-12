package au.com.tyrebiter.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.ui.C
import au.com.tyrebiter.app.ui.DiscoverContent
import au.com.tyrebiter.app.ui.LocalNow
import au.com.tyrebiter.app.ui.ListingBody
import au.com.tyrebiter.app.ui.Load
import au.com.tyrebiter.app.ui.Nav
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.SignedOut
import au.com.tyrebiter.app.ui.Tab
import au.com.tyrebiter.app.ui.TabBar
import au.com.tyrebiter.app.ui.TyrebiterTheme
import com.android.tools.screenshot.PreviewTest
import java.io.File
import java.time.Instant

// The screens drawn from the API's own answers (saved in tests/fixtures/api), so a change to how they look shows up
// in review: ./gradlew :app:updateDebugScreenshotTest to accept, :app:validateDebugScreenshotTest to check.

private fun file(path: String) = listOf(File(path), File("app/$path")).first { it.exists() }.readText()
private fun fixture(name: String) = file("../../tests/fixtures/api/$name")
private val shared get() = TyrebiterApi.json.decodeFromString(Shared.serializer(), file("src/main/assets/shared.json"))
private val nav = Nav(go = {}, back = {}, web = {})

// a fixed moment: the Saturday afternoon the sample answers were saved
private val now = Instant.parse("2026-12-12T06:00:00Z")

@Composable
private fun Frame(tab: Tab, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalNow provides { now }) {
        TyrebiterTheme {
            Scaffold(containerColor = C.bg, bottomBar = { TabBar(tab) {} }) { padding ->
                Box(Modifier.fillMaxSize().padding(padding)) { content() }
            }
        }
    }
}

@PreviewTest
@Preview(name = "Discover", widthDp = 412, heightDp = 2400, showBackground = true)
@Composable
fun DiscoverPreview() = Frame(Tab.Discover) {
    DiscoverContent(Load.Ready(TyrebiterApi.parseHome(fixture("home.json"))), false, shared, nav) {}
}

@PreviewTest
@Preview(name = "Listing", widthDp = 412, heightDp = 2000, showBackground = true)
@Composable
fun ListingPreview() = Frame(Tab.Discover) {
    val listing = TyrebiterApi.parseListing(fixture("lot.json"))
    // no photos on the build machine: the silhouette shows instead
    ListingBody(listing.copy(bundle = listing.bundle.copy(photos = emptyList())), shared, nav)
}

@PreviewTest
@Preview(name = "Watchlists signed out", widthDp = 412, heightDp = 915, showBackground = true)
@Composable
fun WatchlistsPreview() = Frame(Tab.Watchlists) {
    SignedOut(
        "Watchlists.", "Keep an eye on listings.",
        "Tap the heart on any listing to watch it. We'll remind you before it closes, everything you bid on shows here, and your saved searches live here too. All you need is a free account.",
        nav, Route.Watchlists.key,
    )
}
