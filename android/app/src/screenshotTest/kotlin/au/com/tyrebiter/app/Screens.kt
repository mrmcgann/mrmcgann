package au.com.tyrebiter.app

import android.content.res.Configuration
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.AdLines
import au.com.tyrebiter.app.data.AdsData
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.Article
import au.com.tyrebiter.app.data.ArticleListing
import au.com.tyrebiter.app.data.ArticlesHome
import au.com.tyrebiter.app.data.Balance
import au.com.tyrebiter.app.data.BidSide
import au.com.tyrebiter.app.data.Capture
import au.com.tyrebiter.app.data.CarRatings
import au.com.tyrebiter.app.data.CarSafety
import au.com.tyrebiter.app.data.CarValue
import au.com.tyrebiter.app.data.ChatDoc
import au.com.tyrebiter.app.data.ChatMessage
import au.com.tyrebiter.app.data.CourierBooking
import au.com.tyrebiter.app.data.CourierEstimate
import au.com.tyrebiter.app.data.CourierForm
import au.com.tyrebiter.app.data.CourierPrices
import au.com.tyrebiter.app.data.Couriers
import au.com.tyrebiter.app.data.DealerSeat
import au.com.tyrebiter.app.data.DealerSpins
import au.com.tyrebiter.app.data.DisputeForm
import au.com.tyrebiter.app.data.DisputeView
import au.com.tyrebiter.app.data.FavouriteState
import au.com.tyrebiter.app.data.FeedAdSlot
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.FixedOfferBrief
import au.com.tyrebiter.app.data.FixedOfferDoc
import au.com.tyrebiter.app.data.FixedOfferView
import au.com.tyrebiter.app.data.GuideAuctions
import au.com.tyrebiter.app.data.GuideForSale
import au.com.tyrebiter.app.data.GuideLines
import au.com.tyrebiter.app.data.GuideSold
import au.com.tyrebiter.app.data.HelpDoc
import au.com.tyrebiter.app.data.LegalDoc
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.ListingPlan
import au.com.tyrebiter.app.data.LotMe
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.MakeOffer
import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.MeConfig
import au.com.tyrebiter.app.data.MemberProfile
import au.com.tyrebiter.app.data.MessageWarning
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.Notice
import au.com.tyrebiter.app.data.Photo
import au.com.tyrebiter.app.data.PhotoFound
import au.com.tyrebiter.app.data.PlanAnswer
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.PlanView
import au.com.tyrebiter.app.data.PlateValue
import au.com.tyrebiter.app.data.PriceGuide
import au.com.tyrebiter.app.data.PriceTestSaw
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.PurchaseItem
import au.com.tyrebiter.app.data.ReachTop
import au.com.tyrebiter.app.data.RecentlyViewed
import au.com.tyrebiter.app.data.ReportDoc
import au.com.tyrebiter.app.data.ReportRow
import au.com.tyrebiter.app.data.SafetyModel
import au.com.tyrebiter.app.data.SavedCards
import au.com.tyrebiter.app.data.SavedSeen
import au.com.tyrebiter.app.data.SearchPage
import au.com.tyrebiter.app.data.SecondStepCheck
import au.com.tyrebiter.app.data.SecurityChange
import au.com.tyrebiter.app.data.SecurityFactor
import au.com.tyrebiter.app.data.SecurityPage
import au.com.tyrebiter.app.data.SecurityWhere
import au.com.tyrebiter.app.data.SellerQuestion
import au.com.tyrebiter.app.data.SellingDays
import au.com.tyrebiter.app.data.ServiceWays
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipRow
import au.com.tyrebiter.app.data.ShippingTemplates
import au.com.tyrebiter.app.data.Showroom
import au.com.tyrebiter.app.data.ShowroomHome
import au.com.tyrebiter.app.data.ShowroomMakePage
import au.com.tyrebiter.app.data.ShowroomModelPage
import au.com.tyrebiter.app.data.Sides
import au.com.tyrebiter.app.data.SpinJob
import au.com.tyrebiter.app.data.SpinSender
import au.com.tyrebiter.app.data.Spots
import au.com.tyrebiter.app.data.SpotsPage
import au.com.tyrebiter.app.data.StoreCard
import au.com.tyrebiter.app.data.StorePage
import au.com.tyrebiter.app.data.Suggestions
import au.com.tyrebiter.app.data.TemplateDraft
import au.com.tyrebiter.app.data.TitleSays
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.ValueAsk
import au.com.tyrebiter.app.data.WaitingSpin
import au.com.tyrebiter.app.data.Workshops
import au.com.tyrebiter.app.data.parsePartners
import au.com.tyrebiter.app.data.parseSavedSearches
import au.com.tyrebiter.app.data.planViewOf
import au.com.tyrebiter.app.ui.AdOptions
import au.com.tyrebiter.app.ui.AdSpots
import au.com.tyrebiter.app.ui.AppFrame
import au.com.tyrebiter.app.ui.ArticleContent
import au.com.tyrebiter.app.ui.AuthFlow
import au.com.tyrebiter.app.ui.BalanceContent
import au.com.tyrebiter.app.ui.BidModel
import au.com.tyrebiter.app.ui.C
import au.com.tyrebiter.app.ui.CarRatingsBox
import au.com.tyrebiter.app.ui.ChatContent
import au.com.tyrebiter.app.ui.CompareContent
import au.com.tyrebiter.app.ui.ConfirmBidForm
import au.com.tyrebiter.app.ui.CourierContent
import au.com.tyrebiter.app.ui.CouriersContent
import au.com.tyrebiter.app.ui.DealerSpinContent
import au.com.tyrebiter.app.ui.DealerSpinsContent
import au.com.tyrebiter.app.ui.DescribeActions
import au.com.tyrebiter.app.ui.DescribePanel
import au.com.tyrebiter.app.ui.DetailsScreen
import au.com.tyrebiter.app.ui.DiscoverContent
import au.com.tyrebiter.app.ui.DisputeContent
import au.com.tyrebiter.app.ui.DisputeModel
import au.com.tyrebiter.app.ui.FeedAd
import au.com.tyrebiter.app.ui.FileDisputeContent
import au.com.tyrebiter.app.ui.FileDisputeModel
import au.com.tyrebiter.app.ui.FilterPanel
import au.com.tyrebiter.app.ui.FinanceContent
import au.com.tyrebiter.app.ui.FinanceOfferPanel
import au.com.tyrebiter.app.ui.FreshCheckBody
import au.com.tyrebiter.app.ui.Front
import au.com.tyrebiter.app.ui.HelpContent
import au.com.tyrebiter.app.ui.InsideHow
import au.com.tyrebiter.app.ui.InspectionsContent
import au.com.tyrebiter.app.ui.InsuranceContent
import au.com.tyrebiter.app.ui.JoinFlow
import au.com.tyrebiter.app.ui.Layouts
import au.com.tyrebiter.app.ui.LegalContent
import au.com.tyrebiter.app.ui.ListItemContent
import au.com.tyrebiter.app.ui.ListItemModel
import au.com.tyrebiter.app.ui.ListingBody
import au.com.tyrebiter.app.ui.Load
import au.com.tyrebiter.app.ui.LocalAds
import au.com.tyrebiter.app.ui.LocalAppConfig
import au.com.tyrebiter.app.ui.LocalAppWindow
import au.com.tyrebiter.app.ui.LocalDrawnSpin
import au.com.tyrebiter.app.ui.LocalMember
import au.com.tyrebiter.app.ui.LocalNow
import au.com.tyrebiter.app.ui.LocalWarnings
import au.com.tyrebiter.app.ui.LocalZone
import au.com.tyrebiter.app.ui.MakeOfferForm
import au.com.tyrebiter.app.ui.MechanicsContent
import au.com.tyrebiter.app.ui.MemberProfileContent
import au.com.tyrebiter.app.ui.MemberSession
import au.com.tyrebiter.app.ui.MineActions
import au.com.tyrebiter.app.ui.MyListingContent
import au.com.tyrebiter.app.ui.MyListingsContent
import au.com.tyrebiter.app.ui.MyTyrebiterContent
import au.com.tyrebiter.app.ui.Nav
import au.com.tyrebiter.app.ui.NewCourierContent
import au.com.tyrebiter.app.ui.NewCourierModel
import au.com.tyrebiter.app.ui.NotificationsContent
import au.com.tyrebiter.app.ui.OnBlack
import au.com.tyrebiter.app.ui.OutageBanner
import au.com.tyrebiter.app.ui.PartnerForm
import au.com.tyrebiter.app.ui.PhotoActions
import au.com.tyrebiter.app.ui.PhotoNote
import au.com.tyrebiter.app.ui.PhotoPages
import au.com.tyrebiter.app.ui.PhotoSearchPanel
import au.com.tyrebiter.app.ui.PlanPicker
import au.com.tyrebiter.app.ui.PlanState
import au.com.tyrebiter.app.ui.PriceGuidePanel
import au.com.tyrebiter.app.ui.PurchaseContent
import au.com.tyrebiter.app.ui.PurchasesContent
import au.com.tyrebiter.app.ui.Raised
import au.com.tyrebiter.app.ui.ReadingContent
import au.com.tyrebiter.app.ui.ReadingListContent
import au.com.tyrebiter.app.ui.RecentAsk
import au.com.tyrebiter.app.ui.RecentlyViewedContent
import au.com.tyrebiter.app.ui.ReportContent
import au.com.tyrebiter.app.ui.ReportsContent
import au.com.tyrebiter.app.ui.ResultsActions
import au.com.tyrebiter.app.ui.ResultsContent
import au.com.tyrebiter.app.ui.ResultsView
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.SavedCardsContent
import au.com.tyrebiter.app.ui.SavedSearchesContent
import au.com.tyrebiter.app.ui.SecurityActions
import au.com.tyrebiter.app.ui.SecurityContent
import au.com.tyrebiter.app.ui.SecurityState
import au.com.tyrebiter.app.ui.SellerBackgroundBox
import au.com.tyrebiter.app.ui.ServicePayState
import au.com.tyrebiter.app.ui.SheetPage
import au.com.tyrebiter.app.ui.ShippingTemplatesContent
import au.com.tyrebiter.app.ui.ShowroomContent
import au.com.tyrebiter.app.ui.ShowroomMakeContent
import au.com.tyrebiter.app.ui.ShowroomModelContent
import au.com.tyrebiter.app.ui.SignInForm
import au.com.tyrebiter.app.ui.SignedOut
import au.com.tyrebiter.app.ui.SignedOutKind
import au.com.tyrebiter.app.ui.SpecialOfferPanel
import au.com.tyrebiter.app.ui.SpinDoing
import au.com.tyrebiter.app.ui.SpinHow
import au.com.tyrebiter.app.ui.SpinLook
import au.com.tyrebiter.app.ui.SpinOf
import au.com.tyrebiter.app.ui.SpinOverlay
import au.com.tyrebiter.app.ui.SpinTaker
import au.com.tyrebiter.app.ui.SpinsModel
import au.com.tyrebiter.app.ui.SpotBar
import au.com.tyrebiter.app.ui.SpotCard
import au.com.tyrebiter.app.ui.SpotDots
import au.com.tyrebiter.app.ui.SpotPlaced
import au.com.tyrebiter.app.ui.SpotsContent
import au.com.tyrebiter.app.ui.SpotsModel
import au.com.tyrebiter.app.ui.StoreContent
import au.com.tyrebiter.app.ui.StoresContent
import au.com.tyrebiter.app.ui.T
import au.com.tyrebiter.app.ui.Tab
import au.com.tyrebiter.app.ui.TemplatesModel
import au.com.tyrebiter.app.ui.TyrebiterTheme
import au.com.tyrebiter.app.ui.ValueContent
import au.com.tyrebiter.app.ui.ValueModel
import au.com.tyrebiter.app.ui.WaitingView
import au.com.tyrebiter.app.ui.Warnings
import au.com.tyrebiter.app.ui.WatchActions
import au.com.tyrebiter.app.ui.WatchlistsContent
import coil3.asImage
import coil3.compose.AsyncImagePreviewHandler
import coil3.compose.LocalAsyncImagePreviewHandler
import com.android.tools.screenshot.PreviewTest
import java.io.File
import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

// The screens drawn from the API's own answers (saved in tests/fixtures/api), so a change to how they look shows up
// in review: ./gradlew :app:updateDebugScreenshotTest to accept, :app:validateDebugScreenshotTest to check.

private fun where(path: String) = listOf(File(path), File("app/$path")).first { it.exists() }
private fun file(path: String) = where(path).readText()
private fun fixture(name: String) = file("../../tests/fixtures/api/$name")
private fun picture(path: String) = where(path).readBytes().let { BitmapFactory.decodeByteArray(it, 0, it.size) }
private val shared get() = TyrebiterApi.json.decodeFromString(Shared.serializer(), file("src/main/assets/shared.json"))
private val nav = Nav(go = {}, back = {}, web = {})
/** Never asked for anything while the screens are drawn (it only would be if a button were pressed). */
private val api = TyrebiterApi("https://tyrebiter.invalid")

/** The phone set to dark: a screen drawn again in the app's other look (src/lib/appLooks.ts). */
private const val NIGHT = Configuration.UI_MODE_NIGHT_YES

/** A tablet's or a Chromebook's screen, drawn coarser than a phone's (as it is), so its pictures stay a sensible size. */
private const val BIG = "spec:width=1280dp,height=800dp,dpi=240"

/** A phone's, drawn coarser still: for somebody whose words are set as big as Android makes them (twice the size), which makes every screen long. */
private const val COARSE = "spec:width=412dp,height=915dp,dpi=160"

// fixed moments: the Saturday afternoon the browsing answers were saved, and the Friday afternoon the member's were
private val browsing = Instant.parse("2026-12-12T06:00:00Z")
private val members = Instant.parse("2026-12-18T06:00:00Z")
// and the Saturday afternoon the stores' and compare's were
private val shopping = Instant.parse("2026-12-19T06:00:00Z")
// and the Monday lunchtime the vehicles' background checks were
private val checking = Instant.parse("2026-12-28T02:00:00Z")
// and the Tuesday lunchtime the couriers were
private val sending = Instant.parse("2026-12-29T02:00:00Z")
// and the Wednesday lunchtime the reviews and the new cars were
private val reading = Instant.parse("2026-12-30T02:00:00Z")

/** The member the answers were saved for (Tia, authenticated, with $20 on her balance), or nobody. */
private fun me(): Me = TyrebiterApi.json.decodeFromString(Me.serializer(), fixture("me.json"))

/**
 * The app's own frame round a screen: the tabs along the bottom on a phone, down the side in a wider picture, and the screen
 * in the room it gets. [on] is where it is on the tab (My Tyrebiter's pages have its menu beside them where there's room).
 */
@Composable
private fun Frame(
    tab: Tab, now: Instant = browsing, member: Me? = null, unread: Int = 0, top: @Composable () -> Unit = {}, on: List<Route> = listOf(tab.root),
    content: @Composable () -> Unit,
) {
    // never asked for anything: the API isn't called while the screens are drawn
    val session = remember { MemberSession(api).also { it.show(member) } }
    // the times in Brisbane, whatever the build machine's own zone
    CompositionLocalProvider(LocalNow provides { now }, LocalZone provides ZoneId.of("Australia/Brisbane"), LocalMember provides session) {
        TyrebiterTheme {
            AppFrame(tab, unread, shared.words.header["list"].orEmpty(), onTab = {}, onList = {}, top = top) {
                Front(tab, on, rememberSaveableStateHolder(), shared, nav) { content() }
            }
        }
    }
}

@PreviewTest
@Preview(name = "Discover", widthDp = 412, heightDp = 2400, showBackground = true)
@Preview(name = "Discover, twice the size", widthDp = 412, heightDp = 4600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Discover, at night", widthDp = 412, heightDp = 2400, showBackground = true, uiMode = NIGHT)
@Preview(name = "Discover, on a tablet held upright", widthDp = 800, heightDp = 1280, device = BIG, showBackground = true)
@Composable
fun DiscoverPreview() = Frame(Tab.Discover) {
    DiscoverContent(Load.Ready(TyrebiterApi.parseHome(fixture("home.json"))), false, shared, nav) {}
}

/**
 * Discover for a member (migrations 153, 122 and 134): their saved searches with what's new on each, their Look again, and
 * Listings you might like after the featured listings, as the API answered for a member who looked at a boat, a caravan and
 * a car on the seed (tests/fixtures/api/saved-searches.json, recently-viewed.json and suggestions.json).
 */
@PreviewTest
@Preview(name = "Discover, for a member", widthDp = 412, heightDp = 3200, showBackground = true)
@Preview(name = "Discover, for a member, twice the size", widthDp = 412, heightDp = 5600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Discover, on a tablet", widthDp = 1280, heightDp = 3000, device = BIG, showBackground = true)
@Composable
fun DiscoverMemberPreview() = Frame(Tab.Discover) {
    val saved = parseSavedSearches(fixture("saved-searches.json"))
    val kept = TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), fixture("recently-viewed.json"))
    val found = TyrebiterApi.json.decodeFromString(Suggestions.serializer(), fixture("suggestions.json"))
    // and what there is to read, with the New Car Showroom's way in (migration 168)
    val latest = articlesHome().latest()
    CompositionLocalProvider(LocalAppConfig provides showing) {
        WithReading { DiscoverContent(Load.Ready(TyrebiterApi.parseHome(fixture("home.json"))), false, shared, nav, lookAgain = kept.items, suggested = found.items, saved = saved, reading = latest) {} }
    }
}

/** Every saved search on its own screen (migration 153), as an alert about new matches opens it. */
@PreviewTest
@Preview(name = "Saved searches", widthDp = 412, heightDp = 915, showBackground = true)
@Composable
fun SavedSearchesPreview() = Frame(Tab.Watchlists, now = members, member = me()) {
    SavedSearchesContent(parseSavedSearches(fixture("saved-searches.json")), false, null, shared, nav, {})
}

/** Tyrebiter can't be reached but its status page can (docs/legal-basis.md section 59): the banner across the top, with what the status page says. */
@PreviewTest
@Preview(name = "Discover, can't reach Tyrebiter", widthDp = 412, heightDp = 900, showBackground = true)
@Preview(name = "Discover, can't reach Tyrebiter, at night", widthDp = 412, heightDp = 900, showBackground = true, uiMode = NIGHT)
@Composable
fun OutagePreview() = Frame(Tab.Discover, top = {
    OutageBanner(ReachTop("Bidding isn't working", "Looking into it.", press = ReachTop.Press.Status), shared.words.status.link) {}
}) {
    DiscoverContent(Load.Ready(TyrebiterApi.parseHome(fixture("home.json"))), false, shared, nav) {}
}

private val fromThen get() = shared.words.status.from.replace("{time}", "9:41 pm")

/** They're offline (build 24): it says so, and when what they can see is from. */
@PreviewTest
@Preview(name = "Discover, offline", widthDp = 412, heightDp = 900, showBackground = true)
@Preview(name = "Discover, offline, at night", widthDp = 412, heightDp = 900, showBackground = true, uiMode = NIGHT)
@Composable
fun OfflinePreview() = Frame(Tab.Discover, top = {
    OutageBanner(ReachTop(shared.words.status.offline, shared.words.status.offlineLine, fromThen), null) {}
}) {
    DiscoverContent(Load.Ready(TyrebiterApi.parseHome(fixture("home.json"))), false, shared, nav) {}
}

/** The last good copy of a listing (build 24): when it's from, and the way to load it again. */
@PreviewTest
@Preview(name = "Listing, an old copy", widthDp = 412, heightDp = 900, showBackground = true)
@Preview(name = "Listing, an old copy, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun OldCopyPreview() = Frame(Tab.Discover, members, me(), top = {
    OutageBanner(ReachTop(old = fromThen, press = ReachTop.Press.Reload), shared.words.status.reload) {}
}) {
    val listing = TyrebiterApi.parseListing(fixture("lot-bid.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members }.also { it.show(LotMe(mask = "Seelh Nvmtem")) } }, shared, nav, rememberScrollState())
}

/** A search for cars under $40,000, as the API answered it (tests/fixtures/api/search.json). */
private fun searchPage(): SearchPage = TyrebiterApi.json.decodeFromString(SearchPage.serializer(), fixture("search.json"))

@PreviewTest
@Preview(name = "Search results", widthDp = 412, heightDp = 1800, showBackground = true)
@Preview(name = "Search results, twice the size", widthDp = 412, heightDp = 3400, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Search results, at night", widthDp = 412, heightDp = 1300, showBackground = true, uiMode = NIGHT)
@Preview(name = "Search results, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Preview(name = "Search results, on a tablet, at night", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true, uiMode = NIGHT)
@Preview(name = "Search results, on a tablet held upright", widthDp = 800, heightDp = 1280, device = BIG, showBackground = true)
@Composable
fun ResultsPreview() = Frame(Tab.Discover) {
    val page = searchPage()
    ResultsContent(ResultsView(Load.Ready(Unit), page.lots, page.hasMore, page.filters, page.facets, page.heading, page.chips), "Cars", shared, nav, ResultsActions({}, {}, {}, {}))
}

/**
 * One of a member's saved searches, opened (migration 153): how many are new since they last looked, the one that is marked
 * on its card, and the other from before.
 */
@PreviewTest
@Preview(name = "Search results, a saved search", widthDp = 412, heightDp = 1800, showBackground = true)
@Composable
fun ResultsSavedPreview() = Frame(Tab.Discover, now = members, member = me()) {
    val page = searchPage()
    val lots = page.lots.mapIndexed { i, l -> if (i == 0) l else l.copy(publishedAt = "2026-12-17T09:12:00+10:00") }
    val seen = SavedSeen("5a7ed5ea-0000-4000-8000-000000000003", "2026-12-18T08:00:00+10:00", 1)
    ResultsContent(ResultsView(Load.Ready(Unit), lots, page.hasMore, page.filters + ("sort" to "newest"), page.facets, page.heading, page.chips, saved = true, seen = seen), "Cars", shared, nav, ResultsActions({}, {}, {}, {}))
}

/** A dealer's prices on the cards (migration 164, tests/fixtures/api/search-price-ways.json): in full, plus GST and on application. */
@PreviewTest
@Preview(name = "Search results, a dealer's prices", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Search results, a dealer's prices, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun PriceWayCardsPreview() = Frame(Tab.Discover, sending) {
    val page = TyrebiterApi.json.decodeFromString(SearchPage.serializer(), fixture("search-price-ways.json"))
    // the ones with something to say first
    val lots = page.lots.sortedBy { if (it.priceType == "asking") 1 else 0 }
    ResultsContent(ResultsView(Load.Ready(Unit), lots, false, page.filters, page.facets, page.heading, page.chips), "Search results", shared, nav, ResultsActions({}, {}, {}, {}))
}

/** The ads the API answered (tests/fixtures/api/ads.json), as the app's ad spots hold them; nothing's asked for. */
private fun adSpots(): AdSpots = AdSpots(null, "https://tyrebiter.invalid", AdsData.parse(fixture("ads.json")))

/**
 * An ad among the results (migration 121): the search spot's banner after the 4th listing, as the website places it (a
 * native ad comes after the 7th: the next screenshot), the two saved listings shown again. Pictures don't load on the
 * build machine, so the banner shows its grey.
 */
@PreviewTest
@Preview(name = "Search results, ads", widthDp = 412, heightDp = 2500, showBackground = true)
@Preview(name = "Search results, ads, on a tablet", widthDp = 1280, heightDp = 2000, device = BIG, showBackground = true)
@Composable
fun ResultsAdsPreview() = Frame(Tab.Discover) {
    val page = searchPage()
    // enough for one among them: after the 4th on a phone, and once two lines are full on a tablet
    val lots = (0 until if (LocalAppWindow.current.side) 13 else 5).map { i -> page.lots[i % page.lots.size].copy(id = 20000L + i) }
    val ads = remember { adSpots() }
    CompositionLocalProvider(LocalAds provides ads) {
        ResultsContent(ResultsView(Load.Ready(Unit), lots, false, page.filters, page.facets, page.heading, page.chips), "Cars", shared, nav, ResultsActions({}, {}, {}, {}))
    }
}

/** A native ad as it shows among the results, and "About this ad" for it: why it's there, and reporting it. */
@PreviewTest
@Preview(name = "Native ad, about this ad", widthDp = 412, heightDp = 1400, showBackground = true)
@Composable
fun NativeAdPreview() = Frame(Tab.Discover) {
    val ads = remember { adSpots() }
    val native = ads.data!!.banners.first { it.native != null }
    CompositionLocalProvider(LocalAds provides ads) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            Box(Modifier.padding(horizontal = 20.dp)) { FeedAd(FeedAdSlot(7, "native", 0), native, AdLines.searchContext(mapOf("cat" to "cars")), shared, nav) }
            Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(shared.words.ads["title"], style = T.h)
                AdOptions(native, "native", shared.words.ads, switch = {})
            }
        }
    }
}

/** A stand-in for the buyer's photo (pictures from a phone aren't on the build machine): sky over a road. */
private fun samplePhoto(w: Int = 224, h: Int = 224): ImageBitmap {
    val b = ImageBitmap(w, h)
    val c = Canvas(b)
    val road = (h * 150 / 224).toFloat()
    c.drawRect(0f, 0f, w.toFloat(), road, Paint().apply { color = Color(0xFF9EC9E8) })
    c.drawRect(0f, road, w.toFloat(), h.toFloat(), Paint().apply { color = Color(0xFF6B6B6B) })
    return b
}

/** Search with a photo (register section 82): what it does, the photo's two ways in, and that it goes to Claude. */
@PreviewTest
@Preview(name = "Search with a photo", widthDp = 412, heightDp = 900, showBackground = true)
@Composable
fun PhotoSearchPreview() = Frame(Tab.Discover) {
    PhotoSearchPanel(shared.words.photo, busy = false, thumb = null, problem = null, take = {}, choose = {}, privacy = {}, close = {})
}

/** The results of a photo of a Ford Ranger: the search it became, with the photo and another try at the top. */
@PreviewTest
@Preview(name = "Search results, from a photo", widthDp = 412, heightDp = 1400, showBackground = true)
@Composable
fun ResultsPhotoPreview() = Frame(Tab.Discover) {
    val page = searchPage()
    val f = mapOf("cat" to "cars", "make" to "Ford", "model" to "Ranger")
    val lots = page.lots.filter { it.make == "Ford" }
    val chips = listOf(FilterOption("make", "Ford"), FilterOption("model", "Ranger"))
    val found = PhotoFound(f, "/auctions?cat=cars&make=Ford&model=Ranger", listOf("Ford Ranger"), "Ford Ranger for sale", lots.size)
    val note = PhotoNote(found.query, found, remember { samplePhoto() })
    // the counts as the search for it gives them: the one Ford Ranger, in Cars
    val facets = page.facets?.copy(total = lots.size, cats = mapOf("cars" to lots.size))
    ResultsContent(ResultsView(Load.Ready(Unit), lots, false, f, facets, "Ford Ranger for sale", chips), "Search results", shared, nav, ResultsActions({}, {}, {}, {}), note)
}

@PreviewTest
@Preview(name = "Search filters", widthDp = 412, heightDp = 2600, showBackground = true)
@Preview(name = "Search filters, twice the size", widthDp = 412, heightDp = 4900, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Search filters, at night", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Composable
fun FiltersPreview() = Frame(Tab.Discover) {
    val page = searchPage()
    FilterPanel(shared.words.search, shared, page.filters, page.facets, {}) {}
}

/** The same search near Fortitude Valley (migration 123): where it's near, and how far away each listing is. */
private val nearFilters = mapOf("cat" to "cars", "max" to "40000", "near" to "Fortitude Valley, QLD 4006", "within" to "100", "sort" to "near")

@PreviewTest
@Preview(name = "Search results, near a place", widthDp = 412, heightDp = 1400, showBackground = true)
@Composable
fun ResultsNearPreview() = Frame(Tab.Discover) {
    val page = searchPage()
    // Eagle Farm is 6 km from Fortitude Valley (the database's earth_km() between the two suburbs' points)
    val lots = page.lots.filter { it.state == "QLD" }.map { it.copy(distance = 6.0) }
    val chips = listOf(FilterOption("near", "Within 100 km of Fortitude Valley, QLD 4006"), FilterOption("max", "Under $40,000"))
    ResultsContent(ResultsView(Load.Ready(Unit), lots, false, nearFilters, page.facets, page.heading, chips), "Cars", shared, nav, ResultsActions({}, {}, {}, {}))
}

@PreviewTest
@Preview(name = "Search filters, near a place", widthDp = 412, heightDp = 1200, showBackground = true)
@Composable
fun FiltersNearPreview() = Frame(Tab.Discover) {
    FilterPanel(shared.words.search, shared, nearFilters, searchPage().facets, {}) {}
}

@PreviewTest
@Preview(name = "Listing", widthDp = 412, heightDp = 3000, showBackground = true)
@Preview(name = "Listing, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Preview(name = "Listing, on a tablet held upright", widthDp = 800, heightDp = 1280, device = BIG, showBackground = true)
@Preview(name = "Listing, on a Chromebook", widthDp = 1600, heightDp = 900, device = BIG, showBackground = true)
@Preview(name = "Listing, on a folding phone", widthDp = 841, heightDp = 701, device = BIG, showBackground = true)
@Preview(name = "Listing, on a phone on its side", widthDp = 915, heightDp = 412, device = BIG, showBackground = true)
@Composable
fun ListingPreview() = Frame(Tab.Discover) {
    val listing = TyrebiterApi.parseListing(fixture("lot.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    // no photos on the build machine: the silhouette shows instead
    ListingBody(listing, remember { BidModel(api, listing) { browsing } }, shared, nav)
}

/** A business's map (migration 166), one of our own of a town that doesn't exist, in the look it's asked for
 *  (tests/fixtures/api/map-light.webp and map-dark.webp); any other picture shows as it does without one. */
@Composable
private fun WithMap(content: @Composable () -> Unit) {
    val maps = remember { listOf("light", "dark").associateWith { look -> picture("../../tests/fixtures/api/map-$look.webp").asImage() } }
    val handler = AsyncImagePreviewHandler { loader, asked ->
        val from = asked.data.toString()
        val map = maps.getValue(if (from.endsWith("dark.webp")) "dark" else "light")
        (if ("/map/" in from) AsyncImagePreviewHandler { map } else AsyncImagePreviewHandler.Default).handle(loader, asked)
    }
    CompositionLocalProvider(LocalAsyncImagePreviewHandler provides handler, content = content)
}

/** Every photo the screens ask for, drawn here: the build machine has none (a stand-in, sky over a road). */
@Composable
private fun WithPhotos(content: @Composable () -> Unit) {
    val picture = remember { samplePhoto(1200, 900).asAndroidBitmap().asImage() }
    CompositionLocalProvider(LocalAsyncImagePreviewHandler provides AsyncImagePreviewHandler { picture }, content = content)
}

/** A listing with its photos: tapped open, or turned with the arrows where there's a mouse. */
@PreviewTest
@Preview(name = "Listing with photos, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Preview(name = "Listing with photos", widthDp = 412, heightDp = 700, showBackground = true)
@Composable
fun ListingPhotosPreview() = Frame(Tab.Discover) {
    val listing = TyrebiterApi.parseListing(fixture("lot.json")).let { it.copy(bundle = it.bundle.copy(photos = List(6) { i -> Photo("$i", url = "https://tyrebiter.invalid/$i.jpg") })) }
    WithPhotos { ListingBody(listing, remember { BidModel(api, listing) { browsing } }, shared, nav) }
}

/** Its photos over everything: which one it is and Close, and in a wide window the arrows and the rest along the foot. */
@PreviewTest
@Preview(name = "Photos, full screen", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Photos, full screen, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun PhotosPreview() = TyrebiterTheme {
    WithPhotos {
        BoxWithConstraints { PhotoPages(List(9) { "https://tyrebiter.invalid/$it.jpg" }, rememberPagerState(2) { 9 }, maxWidth >= Layouts.side, {}) }
    }
}

@PreviewTest
@Preview(name = "Listing, asking price", widthDp = 412, heightDp = 3000, showBackground = true)
@Preview(name = "Listing, asking price, twice the size", widthDp = 412, heightDp = 5600, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun AskingPreview() = Frame(Tab.Discover, members, me()) {
    // the same listing put up with an asking price (migration 64): contacted, not bid on
    val listing = TyrebiterApi.parseListing(fixture("lot-asking.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav)
}

@PreviewTest
@Preview(name = "Listing, arrange a viewing", widthDp = 412, heightDp = 3000, showBackground = true)
@Composable
fun ViewingPreview() = Frame(Tab.Discover, members, me()) {
    // the same asking price from a business whose store is on show (migration 79): a viewing asked for at a time it offers
    val listing = TyrebiterApi.parseListing(fixture("lot-dealer.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav, enquiry = "viewing")
}

@PreviewTest
@Preview(name = "Listing, about the dealer", widthDp = 412, heightDp = 2600, showBackground = true)
@Preview(name = "Listing, about the dealer, on a tablet", widthDp = 1280, heightDp = 1400, device = BIG, showBackground = true)
@Composable
fun DealerPreview() = Frame(Tab.Discover, members, me()) {
    // the same business with a Premium dealer package (migration 85): the reference site's "about the dealer", and more of its listings;
    // its standard listing text under the description (migration 86), and its pin on the map (migration 166)
    val listing = TyrebiterApi.parseListing(fixture("lot-branded.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    WithMap { ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav, rememberScrollState(Int.MAX_VALUE)) }
}

/**
 * Live chat (migration 137): the same business has live chat on, with someone on its team answering now, so its live
 * listing offers "Chat with Westside Trucks" under the asking box (tests/fixtures/api/lot-chat.json).
 */
@PreviewTest
@Preview(name = "Listing, live chat", widthDp = 412, heightDp = 1500, showBackground = true)
@Composable
fun ListingChatPreview() = Frame(Tab.Discover, members, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-chat.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav)
}

/**
 * A live chat with a business (migration 137), as the API answered the buyer on the seed (tests/fixtures/api/chat.json):
 * the business's greeting, the buyer's two messages, Sam's answer under his first name, the buyer's details shared, and
 * "Seen" under their last message, at 3:10 pm in Brisbane on Christmas Day.
 */
@PreviewTest
@Preview(name = "Chat with a business", widthDp = 412, heightDp = 1300, showBackground = true)
@Preview(name = "Chat with a business, twice the size", widthDp = 412, heightDp = 2500, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Chat with a business, at night", widthDp = 412, heightDp = 1300, showBackground = true, uiMode = NIGHT)
@Preview(name = "Chat with a business, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun ChatPreview() = Frame(Tab.Account, Instant.parse("2026-12-25T05:10:00Z"), me(), on = listOf(Route.Account, Route.Chats, Route.Chat(1))) {
    val chat = TyrebiterApi.json.decodeFromString(ChatDoc.serializer(), fixture("chat.json"))
    ChatContent(chat, chat.messages, null, null, false, null, null, "", null, shared.words.chat, nav)
}

/** The same chat, its team's message reading like a known scam (migration 186): what it reads like, what to do, and the two answers; and once it's reported. */
@PreviewTest
@Preview(name = "Chat, a message that reads like a scam", widthDp = 412, heightDp = 1700, showBackground = true)
@Preview(name = "Chat, a message that reads like a scam, twice the size", widthDp = 412, heightDp = 3200, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Chat, a message that reads like a scam, at night", widthDp = 412, heightDp = 1700, showBackground = true, uiMode = NIGHT)
@Composable
fun ScamWarningPreview() = Frame(Tab.Account, Instant.parse("2026-12-25T05:10:00Z"), me(), on = listOf(Route.Account, Route.Chats, Route.Chat(1))) {
    val chat = TyrebiterApi.json.decodeFromString(ChatDoc.serializer(), fixture("chat.json"))
    val said = chat.messages.map { if (it.from == "team") it.copy(warning = MessageWarning(41, listOf("elsewhere", "payid"))) else it }
    val reported = ChatMessage(35, "team", "Sam", "The courier wants paying first.", at = "2026-12-25T15:04:00+10:00", warning = MessageWarning(42, listOf("courier"), reported = true))
    CompositionLocalProvider(LocalWarnings provides Warnings(shared.words.scam, { _, _ -> "fine" }, { "" })) {
        ChatContent(chat, said + reported, null, null, false, null, null, "", null, shared.words.chat, nav)
    }
}

/**
 * A business's special offer and finance offer on its listing (migration 163, tests/fixtures/api/lot-dealer-offers.json): a free
 * towbar under the price, and in "Before you buy." what its lender's loan comes to a week, its rate and its comparison rate, all
 * the one size, with the warning under them.
 */
@PreviewTest
@Preview(name = "Listing, a business's offers", widthDp = 412, heightDp = 2500, showBackground = true)
@Preview(name = "Listing, a business's offers, at night", widthDp = 412, heightDp = 2500, showBackground = true, uiMode = NIGHT)
@Preview(name = "Listing, a business's offers, on a tablet", widthDp = 1280, heightDp = 1500, device = BIG, showBackground = true)
@Composable
fun DealerOffersPreview() = Frame(Tab.Discover, members, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-dealer-offers.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav)
}

/**
 * How a dealer's asking price shows (migration 164): plus GST with the full price under it, as big (tests/fixtures/api/
 * lot-plus-gst.json), and on application, with the email asking for it a tap away (lot-on-application.json).
 */
@PreviewTest
@Preview(name = "Listing, plus GST", widthDp = 412, heightDp = 1100, showBackground = true)
@Preview(name = "Listing, plus GST, at night", widthDp = 412, heightDp = 1100, showBackground = true, uiMode = NIGHT)
@Composable
fun PlusGstPreview() = Frame(Tab.Discover, sending, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-plus-gst.json"))
    ListingBody(listing, remember { BidModel(api, listing) { sending } }, shared, nav)
}

@PreviewTest
@Preview(name = "Listing, price on application", widthDp = 412, heightDp = 1400, showBackground = true)
@Preview(name = "Listing, price on application, at night", widthDp = 412, heightDp = 1400, showBackground = true, uiMode = NIGHT)
@Preview(name = "Listing, price on application, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun OnApplicationPreview() = Frame(Tab.Discover, sending, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-on-application.json"))
    ListingBody(listing, remember { BidModel(api, listing) { sending } }, shared, nav)
}

/** The two offers opened: what the towbar is and who has to honour it, and every sum in the finance. */
@PreviewTest
@Preview(name = "A special offer, opened", widthDp = 412, heightDp = 720, showBackground = true)
@Preview(name = "A special offer, opened, at night", widthDp = 412, heightDp = 720, showBackground = true, uiMode = NIGHT)
@Composable
fun SpecialOfferPreview() = Frame(Tab.Discover, members, me()) {
    val offer = TyrebiterApi.parseListing(fixture("lot-dealer-offers.json")).bundle.offers!!.special!!
    Raised { SheetPage(offer.title, {}) { SpecialOfferPanel(offer) {} } }
}

@PreviewTest
@Preview(name = "About this finance", widthDp = 412, heightDp = 1560, showBackground = true)
@Preview(name = "About this finance, at night", widthDp = 412, heightDp = 1560, showBackground = true, uiMode = NIGHT)
@Composable
fun FinanceOfferPreview() = Frame(Tab.Discover, members, me()) {
    val offer = TyrebiterApi.parseListing(fixture("lot-dealer-offers.json")).bundle.offers!!.finance!!
    Raised { SheetPage(offer.about, {}) { FinanceOfferPanel(offer) {} } }
}

/** Asking the business about its finance: that they'd like to know is enough. */
@PreviewTest
@Preview(name = "Listing, a finance enquiry", widthDp = 412, heightDp = 1300, showBackground = true)
@Composable
fun FinanceEnquiryPreview() = Frame(Tab.Discover, members, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-dealer-offers.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav, enquiry = "finance")
}

@PreviewTest
@Preview(name = "Listing, watchlist offer", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Listing, watchlist offer, at night", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Composable
fun WatchOfferPreview() = Frame(Tab.Discover, members, me()) {
    // the same business has offered the members watching it $2,000 off until Monday (migration 84, the reference site's
    // watchlist offers): Tia got it, so the asking box shows it, with "Ask about this offer"
    val listing = TyrebiterApi.parseListing(fixture("lot-branded.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    val mine = TyrebiterApi.json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-offer.json")).state
    ListingBody(listing, remember { BidModel(api, listing) { members }.also { it.show(mine) } }, shared, nav)
}

@PreviewTest
@Preview(name = "Listing, Fixed Price Offer", widthDp = 412, heightDp = 1100, showBackground = true)
@Composable
fun FixedOfferPreview() = Frame(Tab.Discover, members, me()) {
    // the HiLux closed without selling, and its seller has sent its bidders and watchers a Fixed Price Offer (migration
    // 131, the reference site's): Tia watched it, so it's hers to accept or say no thanks to, until Monday evening
    val listing = TyrebiterApi.parseListing(fixture("lot.json")).let {
        it.copy(bundle = it.bundle.copy(photos = emptyList(), lot = it.bundle.lot.copy(status = "passed")))
    }
    val mine = LotMe(
        watched = true,
        fixedOffer = FixedOfferView(price = 21500.0, endsAt = "2026-12-21T09:00:00Z", status = "open", mine = "sent", state = "QLD", seller = "rory_qld"),
    )
    ListingBody(listing, remember { BidModel(api, listing) { members }.also { it.show(mine) } }, shared, nav)
}

/** A private seller's Pajero that takes offers (migration 150, the reference site's Make an offer), as the API answered it. */
private fun offersLot() = TyrebiterApi.parseListing(fixture("lot-offers.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }

@PreviewTest
@Preview(name = "Listing, a counter-offer", widthDp = 412, heightDp = 1700, showBackground = true)
@Composable
fun CounterOfferPreview() = Frame(Tab.Discover, members, me()) {
    // the member offered $10,900 and the seller has sent back $11,500: accept it, say no, or make another
    val listing = offersLot()
    val mine = TyrebiterApi.json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-offers.json")).state
    ListingBody(listing, remember { BidModel(api, listing) { members }.also { it.show(mine) } }, shared, nav)
}

@PreviewTest
@Preview(name = "Listing, make an offer", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Listing, make an offer, twice the size", widthDp = 412, heightDp = 2800, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun MakeOfferPreview() = Frame(Tab.Discover, members) {
    // the same listing for someone who hasn't made one, logged out: that it takes offers
    val listing = offersLot()
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav)
}

/** A private seller's Ranger with its background check (migration 157), as the API answered it: written off once and back on the road, money owing not checked. */
@PreviewTest
@Preview(name = "Listing, background check", widthDp = 412, heightDp = 2700, showBackground = true)
@Preview(name = "Listing, background check, at night", widthDp = 412, heightDp = 2700, showBackground = true, uiMode = NIGHT)
@Preview(name = "Listing, background check, on a tablet", widthDp = 1280, heightDp = 1300, device = BIG, showBackground = true)
@Composable
fun BackgroundPreview() = Frame(Tab.Discover, checking, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-background.json"))
    ListingBody(listing, remember { BidModel(api, listing) { checking } }, shared, nav)
}

/** A car's safety stars on its listing (migration 158): with what it uses; one that could be either of two; one of the
 *  ratings' Safer Picks; and one they don't have. */
@PreviewTest
@Preview(name = "Listing, safety and fuel", widthDp = 412, heightDp = 1750, showBackground = true)
@Preview(name = "Listing, safety and fuel, at night", widthDp = 412, heightDp = 1750, showBackground = true, uiMode = NIGHT)
@Composable
fun CarRatingsPreview() = Frame(Tab.Discover, checking, me()) {
    val w = shared.words.carRatings
    val corolla = SafetyModel("Toyota Corolla", null, 2007, 2013, null, 2, 3, 3, "Small")
    val forester = SafetyModel("Subaru Forester", null, 2012, 2018, null, 5, null, 5, "SUV - Medium", true)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(36.dp)) {
        for (r in listOf(
            TyrebiterApi.parseListing(fixture("lot-rated.json")).bundle.ratings,
            CarRatings(CarSafety(2021, 2013, "Corolla", listOf(corolla, corolla.copy(from = 2012, to = 2019, driver = 3)))),
            CarRatings(CarSafety(2021, 2015, "Forester", listOf(forester))),
            CarRatings(CarSafety(2021, 2021, "Model 3", emptyList())),
        )) w.view(r)?.let { v ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(v.title, style = T.h)
                CarRatingsBox(v, shared, nav)
            }
        }
    }
}

/** One the police's records say is stolen, while it's still listed: no way to bid on it, buy it or reach its seller. */
@PreviewTest
@Preview(name = "Listing, recorded as stolen", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Listing, recorded as stolen, at night", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Composable
fun StolenPreview() = Frame(Tab.Discover, checking, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-stolen.json"))
    ListingBody(listing, remember { BidModel(api, listing) { checking } }, shared, nav)
}

/** The step an offer's made in (it opens over the listing): how much, how they'd get it, what it comes to and the rules. */
@PreviewTest
@Preview(name = "Make an offer, how much", widthDp = 412, heightDp = 1100, showBackground = true)
@Preview(name = "Make an offer, how much, twice the size", widthDp = 412, heightDp = 2100, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun MakeOfferStepPreview() = Frame(Tab.Discover, members, me()) {
    val listing = offersLot()
    val lot = listing.bundle.lot
    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(shared.words.buy.makeOffer["title"], style = T.h)
        MakeOfferForm(
            lot.title, listing.trade.sellerType, MakeOffer.range(lot), 1, shared.words.buy.makeOffer["arrange"], null, shared.words.buy, nav,
            close = {}, choices = listing.bundle.delivery, start = "10900",
        ) { _, _, _ -> null }
    }
}

@PreviewTest
@Preview(name = "Listing, spin", widthDp = 412, heightDp = 900, showBackground = true)
@Composable
fun SpinPreview() = Frame(Tab.Discover, members, me()) {
    // the same business once it's added a 360° spin (migration 88): with no photos here, its spin is the first page, with
    // its tag and "Tap to spin it" (its pictures aren't fetched in a screenshot)
    val listing = TyrebiterApi.parseListing(fixture("lot-spin.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav)
}

@PreviewTest
@Preview(name = "Spin, hotspots", widthDp = 412, heightDp = 640, showBackground = true)
@Preview(name = "Spin, hotspots, at night", widthDp = 412, heightDp = 640, showBackground = true, uiMode = NIGHT)
@Composable
fun SpinHotspotsPreview() {
    // the business's spin once it's marked its hotspots (migration 144), in its viewer on the picture the tow bar was placed
    // on (its pictures aren't fetched in a screenshot): the dots, the tow bar's card open (with its video), and the list
    val spin = TyrebiterApi.parseListing(fixture("lot-spots.json")).bundle.spin!!
    val words = shared.words.spots
    TyrebiterTheme {
        OnBlack {
            Box(Modifier.align(Alignment.Center).fillMaxWidth().aspectRatio(spin.width.toFloat() / spin.height).background(Color(0xFF1F1F22))) {
                SpotDots(spin.spots.mapIndexedNotNull { n, s -> Spots.at(s, 18, spin.frames)?.let { (x, y) -> SpotPlaced(s, n + 1, x, y) } }, 41, {})
            }
            Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SpotCard(spin.spots[0], words, {}, Modifier.padding(horizontal = 16.dp), shared.words.video)
                SpotBar(spin.spots, words, words.word("outside"), 41, true, {}, {})
            }
        }
    }
}

@PreviewTest
@Preview(name = "Listing, video", widthDp = 412, heightDp = 900, showBackground = true)
@Preview(name = "Listing, video, at night", widthDp = 412, heightDp = 900, showBackground = true, uiMode = NIGHT)
@Composable
fun VideoPreview() = Frame(Tab.Discover, members, me()) {
    // the same business once it's added a YouTube video (migration 124): with no photos or spin here, its video is the
    // first page, with its tag and play button; pressed, it opens on YouTube
    val listing = TyrebiterApi.parseListing(fixture("lot-video.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList(), spin = null)) }
    ListingBody(listing, remember { BidModel(api, listing) { members } }, shared, nav)
}

/** The first step (register section 105): her title typed, the two things it could be, and the ute picked with the list folded away. */
@PreviewTest
@Preview(name = "List an item, every category", widthDp = 412, heightDp = 1300, showBackground = true)
@Preview(name = "List an item, every category, twice the size", widthDp = 412, heightDp = 2500, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "List an item, every category, at night", widthDp = 412, heightDp = 1300, showBackground = true, uiMode = NIGHT)
@Composable
fun CategoriesPreview() = Frame(Tab.Account, members, me()) {
    val session = LocalMember.current
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            loaded = true
            form = ListingForm(words.blank).with("category", "motorbike-gear")
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

@PreviewTest
@Preview(name = "List an item, a category from the title", widthDp = 412, heightDp = 1100, showBackground = true)
@Preview(name = "List an item, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun TitleIdeasPreview() = Frame(Tab.Account, members, me(), on = listOf(Route.Account, Route.ListItem())) {
    val session = LocalMember.current
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            loaded = true
            form = ListingForm(words.blank).with("title", "2018 Toyota HiLux canopy")
            says = TyrebiterApi.json.decodeFromString(TitleSays.serializer(), fixture("listing-category.json")).copy(title = typedTitle)
            pickIdea(says!!.ideas.last(), parts = false)
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

@PreviewTest
@Preview(name = "List an item, photos and video", widthDp = 412, heightDp = 1100, showBackground = true)
@Preview(name = "List an item, photos and video, twice the size", widthDp = 412, heightDp = 2100, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun ListItemVideoPreview() = Frame(Tab.Account, members, me()) {
    // her ute's photos step with a video added (migration 124): it's opened on YouTube or taken off from here
    val session = LocalMember.current
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            id = 10600
            loaded = true
            step = "photos"
            form = ListingForm(words.blank).with("category", "cars").with("kind", "ute").with("state", "QLD").with("suburb", "Toowoomba")
            video = "Tyreb1terVd"
            videoSaid = shared.words.video["added"]
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

@PreviewTest
@Preview(name = "Listing, Buy Now only", widthDp = 412, heightDp = 1600, showBackground = true)
@Preview(name = "Listing, Buy Now only, at night", widthDp = 412, heightDp = 1600, showBackground = true, uiMode = NIGHT)
@Composable
fun BuyOnlyPreview() = Frame(Tab.Discover, members, me()) {
    // twelve the same, two bought (migration 89, the reference site's multiple-quantity listings): the price each, how many are left,
    // how many to buy, and what the member's bought from it already
    val listing = TyrebiterApi.parseListing(fixture("lot-buynow.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    val mine = TyrebiterApi.json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-buynow.json")).state
    ListingBody(listing, remember { BidModel(api, listing) { members }.also { it.show(mine) } }, shared, nav)
}

/** The listing Tia's winning, with two questions of her own (one answered). */
@Composable
private fun Bidding(scroll: ScrollState) = Frame(Tab.Discover, members, me()) {
    val listing = TyrebiterApi.parseListing(fixture("lot-bid.json")).let { it.copy(bundle = it.bundle.copy(photos = emptyList())) }
    val mine = TyrebiterApi.json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me.json")).state
    ListingBody(listing, remember { BidModel(api, listing) { members }.also { it.show(mine) } }, shared, nav, scroll)
}

@PreviewTest
@Preview(name = "Listing, bidding", widthDp = 412, heightDp = 3000, showBackground = true)
@Preview(name = "Listing, bidding, twice the size", widthDp = 412, heightDp = 5600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Listing, bidding, at night", widthDp = 412, heightDp = 1700, showBackground = true, uiMode = NIGHT)
@Composable
fun BiddingPreview() = Bidding(rememberScrollState())

/** The steps before a bid is placed (each opens over the listing): a bid, all of which goes in, and an auto-bid. */
@PreviewTest
@Preview(name = "Confirm a bid", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Confirm a bid, twice the size", widthDp = 412, heightDp = 2800, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun ConfirmBidPreview() = Frame(Tab.Discover, members, me()) {
    val buy = shared.words.buy
    val side = BidSide(bid = 500.0, bids = 4, start = 100.0)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        listOf(1100.0 to false, 900.0 to true).forEach { (amount, auto) ->
            val check = au.com.tyrebiter.app.data.Bidding(buy.bidding).check(side, "Warn 12V winch", amount, auto)
            Text(check.title, style = T.h)
            ConfirmBidForm(check, "private", amount, buy, nav, busy = false, changeLabel = "Change amount", place = {}, makeAuto = {}, close = {})
        }
    }
}

/** The same step in its dialog at night: its greys a step lighter than the page it's over. */
@PreviewTest
@Preview(name = "Confirm a bid, at night", widthDp = 412, heightDp = 900, showBackground = true, uiMode = NIGHT)
@Composable
fun ConfirmBidNightPreview() = Frame(Tab.Discover, members, me()) {
    val buy = shared.words.buy
    val check = au.com.tyrebiter.app.data.Bidding(buy.bidding).check(BidSide(bid = 500.0, bids = 4, start = 100.0), "Warn 12V winch", 1100.0, false)
    Raised {
        SheetPage(check.title, {}) { ConfirmBidForm(check, "private", 1100.0, buy, nav, busy = false, changeLabel = "Change amount", place = {}, makeAuto = {}, close = {}) }
    }
}

@PreviewTest
@Preview(name = "Listing, the seller and questions", widthDp = 412, heightDp = 2000, showBackground = true)
@Preview(name = "Listing, the seller and questions, twice the size", widthDp = 412, heightDp = 3800, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun QuestionsPreview() = Bidding(rememberScrollState(Int.MAX_VALUE))

@PreviewTest
@Preview(name = "Purchases", widthDp = 412, heightDp = 915, showBackground = true)
@Composable
fun PurchasesPreview() = Frame(Tab.Account, members, me()) {
    PurchasesContent(TyrebiterApi.json.decodeFromString(ListSerializer(PurchaseItem.serializer()), fixture("purchases.json")), false, shared, nav) {}
}

/**
 * Recently viewed (migration 122), as the API answered for a member who looked at a car, a caravan and a boat on the seed
 * (tests/fixtures/api/recently-viewed.json): the reference site's switch on, what's kept, and "Clear all" asked on the screen.
 */
@PreviewTest
@Preview(name = "Recently viewed", widthDp = 412, heightDp = 1700, showBackground = true)
@Preview(name = "Recently viewed, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun RecentlyViewedPreview() = Frame(Tab.Account, now = members, member = me(), on = listOf(Route.Account, Route.RecentlyViewed)) {
    val kept = TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), fixture("recently-viewed.json"))
    RecentlyViewedContent(kept, false, false, null, RecentAsk.Clear, shared, nav, {}, {}, {}, {}, {})
}

@PreviewTest
@Preview(name = "Purchase, to pay", widthDp = 412, heightDp = 1400, showBackground = true)
@Preview(name = "Purchase, to pay, twice the size", widthDp = 412, heightDp = 2700, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Purchase, to pay, at night", widthDp = 412, heightDp = 1400, showBackground = true, uiMode = NIGHT)
@Preview(name = "Purchase, to pay, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun PurchasePreview() = Frame(Tab.Account, members, me(), on = listOf(Route.Account, Route.Purchases, Route.Purchase("1"))) {
    PurchaseContent(TyrebiterApi.json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase.json")), shared, nav, saidPaid = {}) {}
}

@PreviewTest
@Preview(name = "Purchase, paid", widthDp = 412, heightDp = 1400, showBackground = true)
@Composable
fun PurchasePaidPreview() = Frame(Tab.Account, members, me()) {
    PurchaseContent(TyrebiterApi.json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-paid.json")), shared, nav, saidPaid = {}) {}
}

@PreviewTest
@Preview(name = "Purchase, shipping", widthDp = 412, heightDp = 1600, showBackground = true)
@Preview(name = "Purchase, shipping, twice the size", widthDp = 412, heightDp = 3000, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun PurchaseShippingPreview() = Frame(Tab.Account, members, me()) {
    // three by courier (migration 90, the reference site's shipping): the way chosen, $25 each, where it's going, and the total
    PurchaseContent(TyrebiterApi.json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-shipping.json")), shared, nav, saidPaid = {}) {}
}

@PreviewTest
@Preview(name = "Purchase, by an offer", widthDp = 412, heightDp = 1700, showBackground = true)
@Composable
fun PurchaseArrangedPreview() = Frame(Tab.Account, members, me()) {
    // an asking price the seller accepted an offer on (migration 150): the two of them arrange how it's paid
    PurchaseContent(TyrebiterApi.json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-arranged.json")), shared, nav, saidPaid = {}) {}
}

@PreviewTest
@Preview(name = "Purchase, a vehicle", widthDp = 412, heightDp = 2100, showBackground = true)
@Preview(name = "Purchase, a vehicle, at night", widthDp = 412, heightDp = 2100, showBackground = true, uiMode = NIGHT)
@Composable
fun PurchaseBackgroundPreview() = Frame(Tab.Account, checking, me()) {
    // before it's paid for (migration 157): search the PPSR with its whole VIN, and what its background check says
    PurchaseContent(TyrebiterApi.json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-background.json")), shared, nav, {}, changed = {})
}

@PreviewTest
@Preview(name = "Purchase, the seller says it isn't going ahead", widthDp = 412, heightDp = 1700, showBackground = true)
@Composable
fun PurchaseFellThroughPreview() = Frame(Tab.Account, Instant.parse("2026-12-21T01:00:00Z"), me()) {
    // the seller told us the sale isn't going ahead (migration 142, the reference site's way): what they say, what happens if the
    // buyer doesn't answer, and their answer
    val told = TyrebiterApi.json.parseToJsonElement(fixture("purchase.json")).jsonObject.let { o ->
        JsonObject(o + ("problem" to TyrebiterApi.json.parseToJsonElement(
            """{"id": 7, "reason": "pulled_out", "note": "You texted me to say you'd found another one", "status": "open", "how": null,
               "at": "2026-12-20T23:00:00Z", "paid": false, "auto_at": "2026-12-23T23:00:00Z", "answer": null, "answered_at": null,
               "answer_note": null, "staff_at": null, "decided_at": null, "decision_note": null, "relist": null}""",
        )))
    }
    PurchaseContent(TyrebiterApi.json.decodeFromJsonElement(PurchaseDetail.serializer(), told), shared, nav, saidPaid = {}) {}
}

@PreviewTest
@Preview(name = "Member", widthDp = 412, heightDp = 2500, showBackground = true)
@Preview(name = "A member, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun MemberPreview() = Frame(Tab.Discover, members, me()) {
    MemberProfileContent(TyrebiterApi.json.decodeFromString(MemberProfile.serializer(), fixture("member.json")), 1, FavouriteState(), shared, nav) {}
}

@PreviewTest
@Preview(name = "Watchlists signed out", widthDp = 412, heightDp = 915, showBackground = true)
@Composable
fun WatchlistsPreview() = Frame(Tab.Watchlists) {
    SignedOut(SignedOutKind.Watchlists, shared, nav)
}

@PreviewTest
@Preview(name = "Sign in", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Sign in, twice the size", widthDp = 412, heightDp = 1700, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun SignInPreview() = Frame(Tab.Account) {
    SignInForm(shared, "", {}, { _, _ -> }, {})
}

/** Logging in over the top of a wide window: the form in the middle of it. */
@PreviewTest
@Preview(name = "Log in, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun LogInTabletPreview() {
    val session = remember { MemberSession(api) }
    CompositionLocalProvider(LocalMember provides session) { TyrebiterTheme { AuthFlow(Route.SignIn, shared, nav, {}) {} } }
}

@PreviewTest
@Preview(name = "Join", widthDp = 412, heightDp = 1200, showBackground = true)
@Preview(name = "Join, twice the size", widthDp = 412, heightDp = 2300, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Join, at night", widthDp = 412, heightDp = 1200, showBackground = true, uiMode = NIGHT)
@Composable
fun JoinPreview() = Frame(Tab.Account) {
    JoinFlow(1, shared, nav, "", {}, false, {}, {}, {})
}

@PreviewTest
@Preview(name = "Your details", widthDp = 412, heightDp = 2600, showBackground = true)
@Preview(name = "Your details, twice the size", widthDp = 412, heightDp = 4900, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Your details, at night", widthDp = 412, heightDp = 2600, showBackground = true, uiMode = NIGHT)
@Composable
fun DetailsPreview() = Frame(Tab.Account, members, me()) {
    DetailsScreen(shared, nav, fresh = false)
}

@PreviewTest
@Preview(name = "My Tyrebiter", widthDp = 412, heightDp = 2100, showBackground = true)
@Preview(name = "My Tyrebiter, twice the size", widthDp = 412, heightDp = 4000, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "My Tyrebiter, at night", widthDp = 412, heightDp = 2100, showBackground = true, uiMode = NIGHT)
@Preview(name = "My Tyrebiter, on a tablet", widthDp = 1280, heightDp = 960, device = BIG, showBackground = true)
@Composable
fun MyTyrebiterPreview() {
    val me = me()
    // with everything that's in its menu once there's something behind it
    CompositionLocalProvider(LocalAppConfig provides showing.copy(value = AppConfig.Value(on = true, shown = true, plates = true))) {
        Frame(Tab.Account, members, me, unread = me.profile!!.unread) {
            MyTyrebiterContent(me, me.profile!!, shared, nav, me.profile!!.unread, 10.0, false) {}
        }
    }
}

@PreviewTest
@Preview(name = "Watchlist", widthDp = 412, heightDp = 2300, showBackground = true)
@Preview(name = "Watchlist, twice the size", widthDp = 412, heightDp = 4400, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Watchlist, at night", widthDp = 412, heightDp = 1400, showBackground = true, uiMode = NIGHT)
@Preview(name = "Watchlist, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun WatchlistPreview() {
    val me = me()
    Frame(Tab.Watchlists, members, me) {
        WatchlistsContent(TyrebiterApi.parseWatchlist(fixture("watchlist.json")), false, shared, nav, WatchActions()) {}
    }
}

@PreviewTest
@Preview(name = "Notifications", widthDp = 412, heightDp = 1100, showBackground = true)
@Preview(name = "Notifications, twice the size", widthDp = 412, heightDp = 2100, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Notifications, at night", widthDp = 412, heightDp = 1100, showBackground = true, uiMode = NIGHT)
@Composable
fun NotificationsPreview() = Frame(Tab.Notifications, members, me()) {
    NotificationsContent(TyrebiterApi.json.decodeFromString(ListSerializer(Notice.serializer()), fixture("notifications.json")), false, shared, nav) {}
}

@PreviewTest
@Preview(name = "Balance", widthDp = 412, heightDp = 3000, showBackground = true)
@Preview(name = "Balance, twice the size", widthDp = 412, heightDp = 5600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Balance, at night", widthDp = 412, heightDp = 3000, showBackground = true, uiMode = NIGHT)
@Preview(name = "Balance, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun BalancePreview() = Frame(Tab.Account, members, me(), on = listOf(Route.Account, Route.Balance)) {
    BalanceContent(TyrebiterApi.json.decodeFromString(Balance.serializer(), fixture("balance.json")), shared, nav, null, false, {}) {}
}

/** Stripe isn't answering us (build 24): said beside paying by card before anyone tries, and never the way that's chosen first. */
@PreviewTest
@Preview(name = "Balance, cards down", widthDp = 412, heightDp = 1500, showBackground = true)
@Composable
fun CardsDownPreview() = Frame(Tab.Account, members, cardsDown(), on = listOf(Route.Account, Route.Balance)) {
    BalanceContent(TyrebiterApi.json.decodeFromString(Balance.serializer(), fixture("balance.json")), shared, nav, null, false, {}) {}
}

private fun cardsDown(): Me = me().let { m ->
    m.copy(config = m.config?.copy(trouble = listOf(MeConfig.Trouble("stripe", "Card payments aren't working just now: Stripe, who takes them for us, isn't answering. PayID, bank transfer and your Tyrebiter balance still work."))))
}

/** Tia's saved cards (migration 132), as the API answered (tests/fixtures/api/cards.json): one in date, one expiring, one expired, its removal asked on the screen. */
@PreviewTest
@Preview(name = "Saved cards", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Saved cards, twice the size", widthDp = 412, heightDp = 2800, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun SavedCardsPreview() = Frame(Tab.Account, members, me()) {
    val mine = TyrebiterApi.json.decodeFromString(SavedCards.serializer(), fixture("cards.json"))
    SavedCardsContent(mine, false, false, null, null, 1L, shared.words.cards, {}, {}, {}, {})
}

/** The same member where cards are set up (Stripe's key, and Google Pay on this phone), so a fee can be paid with one. */
private fun paying(): Me = me().let { it.copy(config = it.config!!.copy(stripe = true, stripeKey = "pk_test_x", googlePay = "test")) }

/** The same member as a business, whose stock it is. */
private fun dealing(): Me = paying().let { it.copy(profile = it.profile!!.copy(membership = "business", companyName = "Westside Trucks Pty Ltd")) }

/** Tia listing her ute with an asking price (migration 64), at a step: what she's typed so far. */
@Composable
private fun Listing(
    step: String, plan: PlanView? = null, business: Boolean = false, ways: List<String> = listOf("asking"), also: (ListingForm) -> ListingForm = { it },
) = Frame(Tab.Account, members, if (business) dealing() else me()) {
    val session = LocalMember.current
    val scope = rememberCoroutineScope()
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            id = 10600
            loaded = true
            this.step = step
            priceWays = ways
            form = ListingForm(words.blank).with("category", "cars").with("kind", "ute").with("state", "QLD").with("suburb", "Toowoomba")
                .with("sale", "classified").with("asking_price", "24500").with("near_offer", true).with("show_phone", true).let(also)
            if (plan != null) {
                confirmed = true
                this.plan = PlanState(session, words, 10600, scope).also { it.show(plan) }
            }
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

/** "Write it for me" (register section 92) on her ute's details: its condition, history and what it's good for picked, and her notes. */
@PreviewTest
@Preview(name = "List an item, write my description", widthDp = 412, heightDp = 1400, showBackground = true)
@Preview(name = "List an item, write my description, at night", widthDp = 412, heightDp = 1400, showBackground = true, uiMode = NIGHT)
@Composable
fun DescribePreview() = Frame(Tab.Account, members, me()) {
    val w = shared.words.listHelp.describe
    Column(Modifier.padding(20.dp)) {
        DescribePanel(
            w, w.groups("cars", shared.categories.map { it.key }), setOf("excellent", "owner", "service", "towing"), "New tyres in May. Comes with a canopy and a towbar.",
            written = false, busy = false, draft = null, problem = null, actions = DescribeActions({ _, _ -> }, {}, {}, {}, {}, {}),
        )
    }
}

/** The price guide (register section 92) on her ute's price step, sold at auction: what similar utes sold for, how similar auctions went, and the starting price to use. */
@PreviewTest
@Preview(name = "List an item, price guide", widthDp = 412, heightDp = 700, showBackground = true)
@Composable
fun PriceGuidePreview() = Frame(Tab.Account, members, me()) {
    val w = shared.words.listHelp.guide
    val guide = PriceGuide(
        parts = false, how = "near", sold = GuideSold(12, 19000.0, 20500.0, 22500.0), auctions = GuideAuctions(9, 6, 11000.0), forSale = GuideForSale(14, 21000.0, 25500.0),
        search = "/auctions?cat=cars&make=Toyota&model=HiLux", closed = "/auctions?cat=cars&make=Toyota&model=HiLux&view=closed",
    )
    Column(Modifier.padding(20.dp)) {
        PriceGuidePanel(w, GuideLines.view(guide, "auction", w), guide, null, {}, {})
    }
}

/** A dealer with a package chooses how a new truck's price shows (migration 164): plus GST, with what buyers will see. */
@PreviewTest
@Preview(name = "List an item, how the price shows", widthDp = 412, heightDp = 1200, showBackground = true)
@Preview(name = "List an item, how the price shows, at night", widthDp = 412, heightDp = 1200, showBackground = true, uiMode = NIGHT)
@Composable
fun ListItemPriceWayPreview() = Listing("price", business = true, ways = listOf("asking", "plus_gst", "poa"), also = {
    it.with("category", "trucks").with("kind", "tipper").with("price_type", "plus_gst").with("price_before_gst", "118000").with("asking_price", "129800")
})

/** The same truck with its price on application: that it's new, and nothing to type. */
@PreviewTest
@Preview(name = "List an item, price on application", widthDp = 412, heightDp = 1000, showBackground = true)
@Composable
fun ListItemOnApplicationPreview() = Listing("price", business = true, ways = listOf("asking", "plus_gst", "poa"), also = {
    it.with("category", "trucks").with("kind", "tipper").with("price_type", "poa").with("condition", "new")
})

@PreviewTest
@Preview(name = "List an item, asking price", widthDp = 412, heightDp = 1000, showBackground = true)
@Preview(name = "List an item, asking price, twice the size", widthDp = 412, heightDp = 1900, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun ListItemPricePreview() = Listing("price")

@PreviewTest
@Preview(name = "List an item, how it's shown", widthDp = 412, heightDp = 1750, showBackground = true)
@Preview(name = "List an item, how it's shown, at night", widthDp = 412, heightDp = 1750, showBackground = true, uiMode = NIGHT)
@Composable
fun ListItemPlanPreview() = Listing(
    "confirm",
    // an asking price of $20,000 or more (band 6), the site's own prices, and $20 on her balance
    PlanView(
        lotId = 10600, status = "draft", state = "QLD", band = 6, bandText = "\$20,000 and over", current = ListingPlan(), paid = 0.0,
        hasPaid = false, runDays = null, endHour = null, subtitle = null, balance = 20.0, authenticated = true, asking = true,
        packagePrices = mapOf("basic" to 39.0, "standard" to 79.0, "premium" to 139.0), extraPrices = mapOf("subtitle" to 5.0, "highlight" to 9.0, "feature" to 29.0),
        classifiedDays = 90,
    ),
)

/** A price test (migration 145): her prices for an asking price of $20,000 or more, Standard $10 less and the home page
 *  spot $10 less than usual, with the usual prices beside them and why. */
@PreviewTest
@Preview(name = "List an item, a price test", widthDp = 412, heightDp = 1700, showBackground = true)
@Composable
fun ListItemPriceTestPreview() = Listing(
    "confirm",
    PlanView(
        lotId = 10600, status = "draft", state = "QLD", band = 6, bandText = "\$20,000 and over", current = ListingPlan(), paid = 0.0,
        hasPaid = false, runDays = null, endHour = null, subtitle = null, balance = 120.0, authenticated = true, asking = true,
        packagePrices = mapOf("basic" to 39.0, "standard" to 69.0, "premium" to 139.0), extraPrices = mapOf("subtitle" to 5.0, "highlight" to 9.0, "feature" to 19.0),
        classifiedDays = 90,
        usualPackagePrices = mapOf("basic" to 39.0, "standard" to 79.0, "premium" to 139.0), usualExtraPrices = mapOf("subtitle" to 5.0, "highlight" to 9.0, "feature" to 29.0),
        test = PriceTestSaw(lower = true),
    ),
)

/** A business's listing fee with every way to pay it (migrations 82 and 132; tests/fixtures/api/plan-account.json): on its monthly account, from a balance that's short, with either saved card or with a new one. */
@PreviewTest
@Preview(name = "List an item, how to pay", widthDp = 412, heightDp = 2000, showBackground = true)
@Preview(name = "List an item, how to pay, twice the size", widthDp = 412, heightDp = 3800, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "List an item, how to pay, at night", widthDp = 412, heightDp = 2000, showBackground = true, uiMode = NIGHT)
@Composable
fun ListItemPayPreview() = Listing("confirm", planViewOf(TyrebiterApi.json.decodeFromString(PlanAnswer.serializer(), fixture("plan-account.json"))), business = true)

/** The same business once its Premium dealer package covers the listing (migration 75; tests/fixtures/api/plan-covered.json): nothing to pay. */
@PreviewTest
@Preview(name = "List an item, covered by a dealer package", widthDp = 412, heightDp = 1650, showBackground = true)
@Composable
fun ListItemCoveredPreview() = Listing("confirm", planViewOf(TyrebiterApi.json.decodeFromString(PlanAnswer.serializer(), fixture("plan-covered.json"))), business = true)

/** A live listing's plan picker from its seller's "Add a money owing check" (migration 157; tests/fixtures/api/plan-background.json): what each package's check covers, and the extra ticked on her Basic. */
@PreviewTest
@Preview(name = "Promote it, a money owing check", widthDp = 412, heightDp = 1550, showBackground = true)
@Composable
fun PlanBackgroundPreview() = Frame(Tab.Account, checking, me()) {
    val session = LocalMember.current
    val scope = rememberCoroutineScope()
    val plan = remember {
        PlanState(session, shared.words.sell, 10831, scope).also {
            it.want("owing")
            it.show(planViewOf(TyrebiterApi.json.decodeFromString(PlanAnswer.serializer(), fixture("plan-background.json"))))
        }
    }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp)) { PlanPicker(plan, shared, nav) { _, _ -> } }
}

/** Its details while background checks are on: the number plate and its state, or the VIN of one that isn't registered. */
@PreviewTest
@Preview(name = "List an item, its number plate", widthDp = 412, heightDp = 2600, showBackground = true)
@Composable
fun ListItemPlatePreview() = Checks { Listing("details", also = { it.with("registration", "registered").with("rego_plate", "SAMPLE2").with("make", "Ford").with("model", "Ranger") }) }

@PreviewTest
@Preview(name = "List an item, its VIN", widthDp = 412, heightDp = 2600, showBackground = true)
@Composable
fun ListItemVinPreview() = Checks { Listing("details", also = { it.with("registration", "unregistered").with("make", "Ford").with("model", "Ranger") }) }

@Composable
private fun Checks(content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalAppConfig provides AppConfig(background = AppConfig.Checks(on = true)), content = content)

/** A seller's shipping templates (migrations 92 to 94), as the API answered (tests/fixtures/api/shipping-templates.json). */
private fun templates() = TyrebiterApi.json.decodeFromString(ShippingTemplates.serializer(), fixture("shipping-templates.json"))

/** Her pick-up and shipping step on a template: what it filled in, and where the cost for one state delivers to. */
@PreviewTest
@Preview(name = "List an item, a shipping template", widthDp = 412, heightDp = 1800, showBackground = true)
@Composable
fun ListItemTemplatePreview() = Frame(Tab.Account, members, me()) {
    val session = LocalMember.current
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            id = 10719
            loaded = true
            step = "delivery"
            templates = templates().templates
            template = templates.first().id
            form = ListingForm(words.blank).with("category", "car-parts").with("kind", "Brakes").with("state", "QLD").with("suburb", "Toowoomba")
                .with("sale", "buynow").with("quantity", "10").with("pay_methods", listOf("bank", "cash")).with(templates.first())
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

/** Every one of them: how a listing on each reads, and one being put on her open listings (the one with a sale can't be ticked). */
@PreviewTest
@Preview(name = "Shipping templates", widthDp = 412, heightDp = 2300, showBackground = true)
@Preview(name = "Shipping templates, at night", widthDp = 412, heightDp = 2300, showBackground = true, uiMode = NIGHT)
@Preview(name = "Shipping templates, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun ShippingTemplatesPreview() = Frame(Tab.Account, members, me(), on = listOf(Route.Account, Route.MyListings(), Route.ShippingTemplates)) {
    val session = LocalMember.current
    val model = remember {
        TemplatesModel(session, shared.words.templates).apply {
            templates = templates().templates
            using = templates().templates[1].id
            listings = templates().listings
            tick(10716L)
        }
    }
    ShippingTemplatesContent(model, shared, nav)
}

/** One being changed: her own costs, each with where it delivers to and how long it takes, combined shipping, and how soon it's sent. */
@PreviewTest
@Preview(name = "A shipping template", widthDp = 412, heightDp = 3100, showBackground = true)
@Preview(name = "A shipping template, at night", widthDp = 412, heightDp = 3100, showBackground = true, uiMode = NIGHT)
@Composable
fun ShippingTemplatePreview() = Frame(Tab.Account, members, me()) {
    val session = LocalMember.current
    val model = remember {
        TemplatesModel(session, shared.words.templates).apply {
            templates = templates().templates
            editing = TemplateDraft.of(templates().templates.first())
        }
    }
    ShippingTemplatesContent(model, shared, nav)
}

/** Filing a dispute report (migration 96; tests/fixtures/api/dispute-form.json): what's wrong, why some can't be chosen yet, what's happened, and two pictures. */
@PreviewTest
@Preview(name = "File a dispute report", widthDp = 412, heightDp = 1900, showBackground = true)
@Preview(name = "File a dispute report, twice the size", widthDp = 412, heightDp = 3600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "File a dispute report, at night", widthDp = 412, heightDp = 1900, showBackground = true, uiMode = NIGHT)
@Composable
fun FileDisputePreview() = Frame(Tab.Account, reporting, me()) {
    val session = LocalMember.current
    val model = remember {
        FileDisputeModel(session, "5a0c", shared.words.buy.dispute, "").apply {
            form = Load.Ready(TyrebiterApi.json.decodeFromString(DisputeForm.serializer(), fixture("dispute-form.json")))
            reason = "faulty"
            message.body = "It doesn't charge. I had it tested at a workshop on Friday and it's putting out 9 volts."
            message.pictures = listOf(ByteArray(1), ByteArray(2))
        }
    }
    WithPhotos { FileDisputeContent(model, shared, nav, PhotoActions({}, {})) {} }
}

/** A report as its buyer reads it (tests/fixtures/api/dispute.json): what both have said with their pictures, our team's note to her alone, and adding to it. */
@PreviewTest
@Preview(name = "A dispute report", widthDp = 412, heightDp = 2500, showBackground = true)
@Preview(name = "A dispute report, at night", widthDp = 412, heightDp = 2500, showBackground = true, uiMode = NIGHT)
@Preview(name = "A dispute report, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun DisputePreview() = Report("dispute.json", listOf(Route.Account, Route.Dispute(31)))

/** The same report as its seller reads it, once it's been sorted out (tests/fixtures/api/dispute-closed.json). */
@PreviewTest
@Preview(name = "A dispute report, closed", widthDp = 412, heightDp = 1500, showBackground = true)
@Composable
fun DisputeClosedPreview() = Report("dispute-closed.json")

/** The Tuesday the report was answered by our team. */
private val reporting = Instant.parse("2026-12-22T01:00:00Z")

@Composable
private fun Report(name: String, on: List<Route> = listOf(Route.Account)) = Frame(Tab.Account, reporting, me(), on = on) {
    val session = LocalMember.current
    val model = remember {
        DisputeModel(session, 31, shared.words.buy.dispute, "").apply {
            val v = TyrebiterApi.json.decodeFromString(DisputeView.serializer(), fixture(name))
            view = Load.Ready(v)
            pictures = v.pictures.associate { it.id to ByteArray(1) }
        }
    }
    WithPhotos { DisputeContent(model, picturesKept = true, shared, nav, PhotoActions({}, {})) }
}

/** Her HiLux auction, live with no bids, changed on its price tab: what stays once it's live shows as it is. */
@PreviewTest
@Preview(name = "Edit a live listing", widthDp = 412, heightDp = 1300, showBackground = true)
@Composable
fun EditListingPreview() = Frame(Tab.Account, members, me()) {
    val session = LocalMember.current
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            id = 10717
            loaded = true
            step = "price"
            editState = "open"
            locks = listOf("category", "state", "sale", "run_days", "end_hour", "buy_now")
            closes = "2026-12-26T08:00:00+00:00"
            form = ListingForm(words.blank).with("category", "cars").with("kind", "ute").with("state", "VIC").with("suburb", "Geelong")
                .with("sale", "auction").with("start_price", "12000").with("reserve", "18000").with("title", "Toyota HiLux SR5 dual cab")
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

/** Tia's listings as a seller sees them (tests/fixtures/api/seller-listings.json), and buyers' questions on them. */
private fun mine(): List<MyListing> = TyrebiterApi.json.parseToJsonElement(fixture("seller-listings.json")).jsonObject.getValue("listings")
    .let { TyrebiterApi.json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }
private fun asked(): List<SellerQuestion> = TyrebiterApi.json.parseToJsonElement(fixture("seller-questions.json")).jsonObject.getValue("questions")
    .let { TyrebiterApi.json.decodeFromJsonElement(ListSerializer(SellerQuestion.serializer()), it) }

@PreviewTest
@Preview(name = "My listings", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "My listings, twice the size", widthDp = 412, heightDp = 2800, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "My listings, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun MyListingsPreview() = Frame(Tab.Account, members, me(), on = listOf(Route.Account, Route.MyListings())) {
    // the tab that needs her first: three listings waiting on a decision
    MyListingsContent(mine(), asked(), false, null, shared, nav)
}

@PreviewTest
@Preview(name = "My listing, live auction", widthDp = 412, heightDp = 2000, showBackground = true)
@Preview(name = "My listing, live auction, twice the size", widthDp = 412, heightDp = 3800, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun MyListingLivePreview() = Frame(Tab.Account, members, me()) {
    val live = mine().first { it.id == 10717L }
    MyListingContent(live, asked().filter { it.lotId == live.id }, SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "My listing, sold", widthDp = 412, heightDp = 1600, showBackground = true)
@Preview(name = "My listing, sold, twice the size", widthDp = 412, heightDp = 3000, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "My listing, sold, at night", widthDp = 412, heightDp = 1600, showBackground = true, uiMode = NIGHT)
@Composable
fun MyListingSoldPreview() = Frame(Tab.Account, members, me()) {
    MyListingContent(mine().first { it.id == 10719L }, emptyList(), SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "My listing, Fixed Price Offer", widthDp = 412, heightDp = 1500, showBackground = true)
@Composable
fun MyListingFixedOfferPreview() = Frame(Tab.Account, members, me()) {
    // the Colorado closed without selling (migration 131): she's sent its four bidders and watchers a Fixed Price Offer
    // for three days, and one has said no thanks so far
    val passed = mine().first { it.id == 10721L }.copy(
        status = "passed",
        fixedOffer = FixedOfferBrief(
            can = false, reach = 4, asks = 1,
            offer = FixedOfferDoc(id = 1, price = 31500.0, days = 3, sentTo = 4, endsAt = "2026-12-21T09:00:00Z", status = "open", declined = 1),
        ),
    )
    MyListingContent(passed, emptyList(), SellingDays(), shared, nav, MineActions())
}

/** A private seller's listings that take offers (migration 150), as the API answered them. */
private fun offered(): List<MyListing> = TyrebiterApi.json.parseToJsonElement(fixture("seller-offers.json")).jsonObject.getValue("listings")
    .let { TyrebiterApi.json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }

/** A seller's vehicles and their background checks (migration 157), as the API answered them. */
private fun checked(title: String): MyListing = TyrebiterApi.json.parseToJsonElement(fixture("seller-background.json")).jsonObject.getValue("listings")
    .let { TyrebiterApi.json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }.first { title in it.title }

@PreviewTest
@Preview(name = "My listing, background check", widthDp = 412, heightDp = 1700, showBackground = true)
@Preview(name = "My listing, background check, at night", widthDp = 412, heightDp = 1700, showBackground = true, uiMode = NIGHT)
@Composable
fun MyListingBackgroundPreview() = Frame(Tab.Account, checking, me()) {
    // written off once, and money owing not checked: what she can do about each, and having it checked again
    MyListingContent(checked("Ranger"), emptyList(), SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "My listing, a number plate that isn't its own", widthDp = 412, heightDp = 1100, showBackground = true)
@Composable
fun MyListingUnmatchedPreview() = Frame(Tab.Account, checking, me()) {
    MyListingContent(checked("X-Trail"), emptyList(), SellingDays(), shared, nav, MineActions())
}

/** Buying another check for it (migration 159), never free: what it costs and how to pay, a saved card first in the queue
 *  after a balance that's short. */
@PreviewTest
@Preview(name = "My listing, another background check", widthDp = 412, heightDp = 1300, showBackground = true)
@Preview(name = "My listing, another background check, at night", widthDp = 412, heightDp = 1300, showBackground = true, uiMode = NIGHT)
@Composable
fun AnotherCheckPreview() = Frame(Tab.Account, checking, me()) {
    val ways = TyrebiterApi.json.decodeFromString(ServiceWays.serializer(), fixture("cards.json")).copy(balance = 5.15, ready = true)
    Column(Modifier.background(C.bg).padding(20.dp)) {
        SellerBackgroundBox(10831, checked("Ranger").background!!, shared, nav, MineActions(), ways = ways) {}
    }
}

/** Booking an inspection of that Ranger (migration 160): ask the seller, then the companies that would look at it. */
@PreviewTest
@Preview(name = "Inspections", widthDp = 412, heightDp = 2000, showBackground = true)
@Composable
fun InspectionsPreview() = Frame(Tab.Discover, checking) {
    val on = AppConfig.Vehicle(check = 6.6, report = 24.95, inspections = true, mechanics = true)
    InspectionsContent(TyrebiterApi.parseListing(fixture("lot-background.json")).bundle.lot, parsePartners(fixture("partners.json")), false, "", {}, on, shared, nav)
}

/** The workshops near Toowoomba, nearest first, and a company that books one online. */
@PreviewTest
@Preview(name = "Find a mechanic", widthDp = 412, heightDp = 1900, showBackground = true)
@Preview(name = "Find a mechanic, twice the size", widthDp = 412, heightDp = 3600, device = COARSE, showBackground = true, fontScale = 2f)
@Composable
fun MechanicsPreview() = Frame(Tab.Discover, checking) {
    val found = TyrebiterApi.json.decodeFromString(Workshops.serializer(), fixture("mechanics.json"))
    MechanicsContent("Toowoomba, QLD 4350", "", found, false, parsePartners(fixture("partners.json")), true, null, shared, nav) {}
}

/** What's on for Value my car (migration 161): it's in the menus, and a number plate can be typed. */
private val valuing = AppConfig(value = AppConfig.Value(on = true, shown = true, plates = true), vehicle = AppConfig.Vehicle(report = 24.95, inspections = true, mechanics = true))

/** Value my car with what's been asked and what came back (never asked for anything while it's drawn). */
@Composable
private fun ValueLook(member: Me? = null, fill: ValueModel.() -> Unit) = (if (member == null) Tab.Discover else Tab.Account).let { tab -> Frame(tab, checking, member, on = listOf(tab.root, Route.Value())) {
    val session = LocalMember.current
    val model = remember { ValueModel(session, shared.words.value).apply(fill) }
    CompositionLocalProvider(LocalAppConfig provides valuing) { ValueContent(model, shared, nav) }
} }

/** What a 2018 HiLux is worth, from nine that sold: the API's own answer (tests/fixtures/api/car-value.json). */
private fun ValueModel.worthIt(buying: Boolean = false) {
    ask = ValueAsk(make = "Toyota", model = "HiLux", year = "2018", km = "84000", buying = buying)
    worth = ask to TyrebiterApi.json.decodeFromString(CarValue.serializer(), fixture("car-value.json"))
}

/** Value my car (migration 161): what it is, what ones like it sold for, starting a listing with it, and what changes it. */
@PreviewTest
@Preview(name = "Value my car", widthDp = 412, heightDp = 2700, showBackground = true)
@Preview(name = "Value my car, twice the size", widthDp = 412, heightDp = 5100, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Value my car, at night", widthDp = 412, heightDp = 1700, showBackground = true, uiMode = NIGHT)
@Preview(name = "Value my car, on a tablet", widthDp = 1280, heightDp = 1100, device = BIG, showBackground = true)
@Composable
fun ValuePreview() = ValueLook { worthIt() }

/** Buying one, on a tablet held upright: ones like it for sale, and having one checked. */
@PreviewTest
@Preview(name = "Value my car, buying, on a tablet held upright", widthDp = 800, heightDp = 1280, device = BIG, showBackground = true)
@Composable
fun ValueBuyingPreview() = ValueLook(me()) { worthIt(buying = true) }

/** Before anything's asked: the kind of thing it is beside the form where there's room. */
@PreviewTest
@Preview(name = "Value my car, before asking", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Value my car, before asking, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun ValueStartPreview() = ValueLook { ask = ValueAsk(cat = "motorbikes") }

/** By its number plate, for a member who's authenticated: what the plate belongs to and what it's worth. */
@PreviewTest
@Preview(name = "Value my car, by number plate", widthDp = 412, heightDp = 1900, showBackground = true)
@Composable
fun ValuePlatePreview() = ValueLook(me()) {
    byPlate = true
    plate = "482 KQT"
    state = "QLD"
    ask = ValueAsk(km = "84000")
    valued = TyrebiterApi.json.decodeFromJsonElement(PlateValue.serializer(), TyrebiterApi.json.parseToJsonElement(fixture("plate-value.json")).jsonObject.getValue("value"))
}

/** By its number plate for a member who hasn't topped up yet, and one with too few sold to say. */
@PreviewTest
@Preview(name = "Value my car, a top-up first", widthDp = 412, heightDp = 915, showBackground = true)
@Composable
fun ValueTopUpPreview() = ValueLook(me().let { m -> m.copy(profile = m.profile?.copy(authenticated = false)) }) { byPlate = true }

@PreviewTest
@Preview(name = "Value my car, too few sold", widthDp = 412, heightDp = 1700, showBackground = true)
@Composable
fun ValueFewPreview() = ValueLook {
    ask = ValueAsk(cat = "boats", make = "Bayliner", model = "175", year = "2015")
    worth = ask to CarValue(how = "model", found = 2, search = "/auctions?cat=boats&make=Bayliner&model=175&ymin=2011&ymax=2019", closed = "/auctions?cat=boats&make=Bayliner&model=175&ymin=2011&ymax=2019&view=closed")
}

/** The vehicle history reports they've bought, and one of them: written off once, repaired and passed. */
@PreviewTest
@Preview(name = "Vehicle history reports", widthDp = 412, heightDp = 915, showBackground = true)
@Composable
fun ReportsPreview() = Frame(Tab.Account, checking, me()) {
    val mine = TyrebiterApi.json.parseToJsonElement(fixture("reports.json")).jsonObject.getValue("reports")
    ReportsContent(TyrebiterApi.json.decodeFromJsonElement(ListSerializer(ReportRow.serializer()), mine), false, false, null, true, shared, nav)
}

@PreviewTest
@Preview(name = "Vehicle history report", widthDp = 412, heightDp = 2600, showBackground = true)
@Preview(name = "Vehicle history report, at night", widthDp = 412, heightDp = 1400, showBackground = true, uiMode = NIGHT)
@Preview(name = "Vehicle history report, on a tablet", widthDp = 1280, heightDp = 1500, device = BIG, showBackground = true)
@Composable
fun ReportPreview() = Frame(Tab.Account, checking, me(), on = listOf(Route.Account, Route.Report("1"))) {
    ReportContent(TyrebiterApi.json.decodeFromString(ReportDoc.serializer(), fixture("report.json")), false, false, null, shared, nav)
}

@PreviewTest
@Preview(name = "My listings, offers to answer", widthDp = 412, heightDp = 1300, showBackground = true)
@Composable
fun MyListingsOffersPreview() = Frame(Tab.Account, members, me()) {
    MyListingsContent(offered(), emptyList(), false, null, shared, nav)
}

@PreviewTest
@Preview(name = "My listing, offers", widthDp = 412, heightDp = 1700, showBackground = true)
@Composable
fun MyListingOffersPreview() = Frame(Tab.Account, members, me()) {
    // the Pajero: one offer to answer, one answered with a counter-offer, and an earlier one
    MyListingContent(offered().first { it.id == 10820L }, emptyList(), SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "My listing, sold by an offer", widthDp = 412, heightDp = 1900, showBackground = true)
@Composable
fun MyListingSoldByOfferPreview() = Frame(Tab.Account, members, me()) {
    // an asking price sold by an offer: for how much, and the two of them arranging how it's paid
    MyListingContent(offered().first { it.id == 10823L }, emptyList(), SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "My listing, shipping", widthDp = 412, heightDp = 2400, showBackground = true)
@Composable
fun MyListingShippingPreview() = Frame(Tab.Account, members, me()) {
    // two sales of a Buy Now only listing (migration 90): one shipped after the sale with its cost sent, one by courier
    val listing = TyrebiterApi.json.parseToJsonElement(fixture("seller-shipping.json")).jsonObject.getValue("listings")
        .let { TyrebiterApi.json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }.first()
    MyListingContent(listing, emptyList(), SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "Stores", widthDp = 412, heightDp = 900, showBackground = true)
@Preview(name = "Stores, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun StoresPreview() = Frame(Tab.Discover, shopping) {
    StoresContent(Load.Ready(TyrebiterApi.json.decodeFromString(ListSerializer(StoreCard.serializer()), fixture("stores.json"))), shared, nav) {}
}

@PreviewTest
@Preview(name = "A store", widthDp = 412, heightDp = 3400, showBackground = true)
@Preview(name = "A store, twice the size", widthDp = 412, heightDp = 5600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "A store, at night", widthDp = 412, heightDp = 2150, showBackground = true, uiMode = NIGHT)
@Preview(name = "A store, on a tablet", widthDp = 1280, heightDp = 1700, device = BIG, showBackground = true)
@Composable
fun StorePreview() = Frame(Tab.Discover, shopping) {
    WithMap { StoreContent(TyrebiterApi.json.decodeFromString(StorePage.serializer(), fixture("store.json")), Route.Store("westside-trucks"), shared, nav, still = true) }
}

@PreviewTest
@Preview(name = "Compare", widthDp = 412, heightDp = 1400, showBackground = true)
@Preview(name = "Compare, twice the size", widthDp = 412, heightDp = 2700, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Compare, on a tablet", widthDp = 1280, heightDp = 900, device = BIG, showBackground = true)
@Composable
fun ComparePreview() = Frame(Tab.Discover, shopping) {
    val lots = TyrebiterApi.json.parseToJsonElement(fixture("compare.json")).jsonObject.getValue("lots").jsonArray
    val cards = lots.map { TyrebiterApi.json.decodeFromJsonElement(au.com.tyrebiter.app.data.CardLot.serializer(), it) }
    CompareContent(cards, lots.map { it as JsonObject }, shared, nav) {}
}

@PreviewTest
@Preview(name = "Marketplace terms", widthDp = 412, heightDp = 2600, showBackground = true)
@Composable
fun TermsPreview() = Frame(Tab.Account, shopping) {
    val doc = LegalDoc.parse(TyrebiterApi.json.parseToJsonElement(fixture("legal-terms.json")).jsonObject)
    LegalContent(doc, shared.words.legal.pages.getValue("terms"), null, nav)
}

@PreviewTest
@Preview(name = "Help", widthDp = 412, heightDp = 2200, showBackground = true)
@Preview(name = "Help, twice the size", widthDp = 412, heightDp = 4200, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Help, at night", widthDp = 412, heightDp = 1300, showBackground = true, uiMode = NIGHT)
@Preview(name = "Help, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun HelpPreview() = Frame(Tab.Account, shopping, on = listOf(Route.Account, Route.Help())) {
    val help = HelpDoc.parse(TyrebiterApi.json.parseToJsonElement(fixture("help.json")).jsonObject)
    HelpContent(help, shared.words.legal.help, null, null, "help@tyrebiter.com.au", nav)
}

/** The seed's sample lenders and insurers (tests/fixtures/api/partners.json), and the listing they're compared for. */
private fun partners(kind: String) = parsePartners(fixture("partners.json")).filter { it.kind == kind }
private fun financeLot() = TyrebiterApi.parseListing(fixture("lot-finance.json")).bundle.lot

@PreviewTest
@Preview(name = "Finance", widthDp = 412, heightDp = 3400, showBackground = true)
@Preview(name = "Finance, twice the size", widthDp = 412, heightDp = 5600, device = COARSE, showBackground = true, fontScale = 2f)
@Preview(name = "Finance, at night", widthDp = 412, heightDp = 1700, showBackground = true, uiMode = NIGHT)
@Composable
fun FinancePreview() = Frame(Tab.Discover, shopping) {
    val lenders = partners("finance")
    val lot = financeLot()
    val form = remember {
        PartnerForm().also { f ->
            f.seedPrice(lot, null)
            f.seedRate(lenders.mapNotNull { it.rateFrom }.minOrNull())
        }
    }
    FinanceContent(lot, lenders, false, form, shared.words.finance, nav)
}

@PreviewTest
@Preview(name = "Insurance", widthDp = 412, heightDp = 3800, showBackground = true)
@Composable
fun InsurancePreview() = Frame(Tab.Discover, shopping) {
    val lot = financeLot()
    val w = shared.words.finance
    val form = remember {
        PartnerForm().also { f ->
            f.seedVehicle(lot, null, null, null)
            f.cover = w.covers.first()
        }
    }
    InsuranceContent(lot, partners("insurance"), false, form, w, nav)
}

/**
 * Log-in and security as Tia would see it with a passkey and codes by WhatsApp, her passkey asked for first, logged in on her phone and
 * her computer.
 */
@PreviewTest
@Preview(name = "Log-in and security", widthDp = 412, heightDp = 2700, showBackground = true)
@Preview(name = "Log-in and security, at night", widthDp = 412, heightDp = 2700, showBackground = true, uiMode = NIGHT)
@Composable
fun SecurityPreview() = Frame(Tab.Account, shopping, me()) {
    val page = SecurityPage(
        factors = listOf(
            SecurityFactor("f1", "passkey", "Pixel 9", true, "2026-12-19T01:00:00Z", "2026-12-19T05:30:00Z"),
            SecurityFactor("f2", "sms", "WhatsApp", true, "2026-12-19T01:05:00Z", null, "•••• ••• 678", "whatsapp", true),
        ),
        recoveryLeft = 9, email = "tia@example.com", first = "passkey", whatsApp = true,
        sessions = listOf(
            SecurityWhere("s1", "the Tyrebiter app on Android", "QLD", "2026-12-19T01:00:00Z", "2026-12-19T05:40:00Z", here = true),
            SecurityWhere("s2", "Chrome on Mac", "QLD", "2026-11-30T01:00:00Z", "2026-12-18T09:12:00Z"),
        ),
        changes = listOf(
            SecurityChange("step_added", "A passkey", "the Tyrebiter app on Android", "QLD", "2026-12-19T01:00:00Z"),
            SecurityChange("mobile", "•••• ••• 678", "Chrome on Mac", "QLD", "2026-12-02T03:20:00Z"),
        ),
    )
    SecurityContent(page, SecurityState(), shared, false, null, SecurityActions(addPasskey = {}))
}

/** Showing it's you again before something that matters is changed: the code that's gone to their mobile. */
@PreviewTest
@Preview(name = "Check it's you, before a change", widthDp = 412, heightDp = 760, showBackground = true)
@Composable
fun FreshCheckPreview() {
    val session = remember { MemberSession(api).also { it.show(me()) } }
    CompositionLocalProvider(LocalMember provides session) {
        TyrebiterTheme {
            Raised {
                SheetPage("${shared.words.label("checkTitle")}.", {}) {
                    FreshCheckBody(SecondStepCheck("t1", listOf("sms", "recovery"), "•••• ••• 678", "whatsapp", listOf("whatsapp", "sms")), null, shared, {}, {}) {}
                }
            }
        }
    }
}

/** While couriers can be booked (migration 162). */
@Composable
private fun Couriering(on: List<Route> = listOf(Route.Account), content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalAppConfig provides AppConfig(couriers = true)) { Frame(Tab.Account, sending, me(), on = on, content = content) }

private fun <T> saved(of: DeserializationStrategy<T>, name: String): T = TyrebiterApi.json.decodeFromString(of, fixture(name))

/** What a courier would cost for something she's listing (migration 162; tests/fixtures/api/courier-estimate.json): what it's sent in, each state's price, and the ways to use them. */
@PreviewTest
@Preview(name = "List an item, courier costs", widthDp = 412, heightDp = 3000, showBackground = true)
@Preview(name = "List an item, courier costs, at night", widthDp = 412, heightDp = 3000, showBackground = true, uiMode = NIGHT)
@Composable
fun ListItemCourierPreview() = Couriering {
    val session = LocalMember.current
    val words = shared.words.sell
    val estimate = saved(CourierEstimate.serializer(), "courier-estimate.json")
    val model = remember {
        ListItemModel(session, words).apply {
            id = 10987
            loaded = true
            step = "delivery"
            form = ListingForm(words.blank).with("category", "car-parts").with("kind", "Brakes").with("suburb", "Eagle Farm").with("state", "QLD").with("postcode", "4009")
                .with("sale", "buynow").with("pay_methods", listOf("bank")).withShipMode("costs").withShipping(listOf(ShipRow("Courier Australia-wide", "14")))
            costs.start(estimate.parcel)
            costs.show(estimate, estimate.from)
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}

/** Booking one for a sale of hers (tests/fixtures/api/courier-form.json and courier-prices.json): both ends, what it's in, each courier's price, the day, and paying. */
@Composable
private fun Booking(end: Boolean = false, form: (CourierForm) -> CourierForm = { it }) = Couriering(listOf(Route.Account, Route.NewCourier("1"))) {
    val session = LocalMember.current
    val model = remember {
        NewCourierModel(session, shared.words.courier, "1").apply {
            start(form(saved(CourierForm.serializer(), "courier-form.json")))
            show(saved(CourierPrices.serializer(), "courier-prices.json"))
        }
    }
    val scope = rememberCoroutineScope()
    val pay = remember { ServicePayState(session, scope).apply { show(saved(ServiceWays.serializer(), "cards.json").copy(balance = 45.15, ready = true)) } }
    NewCourierContent(model, pay, 10.0, shared, nav, rememberScrollState(if (end) Int.MAX_VALUE else 0))
}

@PreviewTest
@Preview(name = "Book a courier", widthDp = 412, heightDp = 2200, showBackground = true)
@Preview(name = "Book a courier, on a tablet", widthDp = 1280, heightDp = 1500, device = BIG, showBackground = true)
@Composable
fun BookCourierPreview() = Booking()

/** The rest of it: the couriers to choose from, the day, what they won't carry, and paying. */
@PreviewTest
@Preview(name = "Book a courier, paying", widthDp = 412, heightDp = 2200, showBackground = true)
@Preview(name = "Book a courier, paying, at night", widthDp = 412, heightDp = 2200, showBackground = true, uiMode = NIGHT)
@Composable
fun PayCourierPreview() = Booking(end = true)

/** Before the buyer has paid, for a seller who said they'd send the cost of shipping: the prices, and telling the buyer. */
@PreviewTest
@Preview(name = "Book a courier, the shipping cost first", widthDp = 412, heightDp = 1200, showBackground = true)
@Composable
fun CourierCostPreview() = Booking(end = true) { it.copy(why = "unpaid", later = true, paid = null) }

/** The couriers she's booked (tests/fixtures/api/couriers.json), then one that's booked with its label to print, and one on its way. */
@PreviewTest
@Preview(name = "Courier bookings", widthDp = 412, heightDp = 1000, showBackground = true)
@Preview(name = "Courier bookings, at night", widthDp = 412, heightDp = 1000, showBackground = true, uiMode = NIGHT)
@Composable
fun CouriersPreview() = Couriering { CouriersContent(saved(Couriers.serializer(), "couriers.json"), failed = false, checking = false, null, shared, nav) }

@PreviewTest
@Preview(name = "Courier, booked", widthDp = 412, heightDp = 1500, showBackground = true)
@Preview(name = "Courier, booked, at night", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Preview(name = "Courier, booked, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun CourierPreview() = Couriering(listOf(Route.Account, Route.Courier(4))) { CourierContent(saved(CourierBooking.serializer(), "courier.json"), busy = false, null, shared, nav) }

@PreviewTest
@Preview(name = "Courier, on its way", widthDp = 412, heightDp = 1300, showBackground = true)
@Composable
fun CourierWayPreview() = Couriering { CourierContent(saved(CourierBooking.serializer(), "courier-way.json"), busy = false, null, shared, nav) }

/** On a listing's sales: booking one, one her buyer's sending, and one she's booked (tests/fixtures/api/seller-couriers.json); and on a purchase, one on its way and sending one. */
@PreviewTest
@Preview(name = "My listing, couriers", widthDp = 412, heightDp = 3000, showBackground = true)
@Composable
fun MyListingCouriersPreview() = Couriering {
    val listing = TyrebiterApi.json.parseToJsonElement(fixture("seller-couriers.json")).jsonObject.getValue("listings")
        .let { TyrebiterApi.json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }.first()
    MyListingContent(listing, emptyList(), SellingDays(), shared, nav, MineActions())
}

@PreviewTest
@Preview(name = "Purchase, its courier", widthDp = 412, heightDp = 1500, showBackground = true)
@Composable
fun PurchaseCourierPreview() = Couriering { PurchaseContent(saved(PurchaseDetail.serializer(), "purchase-courier.json"), shared, nav, saidPaid = {}) {} }

@PreviewTest
@Preview(name = "Purchase, sending a courier", widthDp = 412, heightDp = 1500, showBackground = true)
@Composable
fun PurchaseSendPreview() = Couriering { PurchaseContent(saved(PurchaseDetail.serializer(), "purchase-send.json"), shared, nav, saidPaid = {}) {} }

// ---- a business's 360° spins (build 17), as the API answered for one (tests/fixtures/api/dealer-spins.json, dealer-spots.json)

/** The Wednesday morning they were taken. */
private val spinning = Instant.parse("2026-12-30T00:00:00Z")

/** Its owner: her menu has them. */
private fun dealer(): Me = me().let { m -> m.copy(profile = m.profile?.copy(dealer = DealerSeat("owner", "Westside Trucks", "westside-utes"))) }

private fun spinPicture(n: Int) = picture("../../tests/fixtures/api/spin-%02d.jpg".format(listOf(0, 9, 18)[(n / 12).coerceIn(0, 2)])).asImageBitmap()

/** Every picture a spin asks for, drawn here: a made-up ute, seen from three sides. */
@Composable
private fun WithSpin(content: @Composable () -> Unit) {
    val drawn = remember { List(3) { spinPicture(it * 12) } }
    val cover = remember { drawn[0].asAndroidBitmap().asImage() }
    CompositionLocalProvider(
        LocalDrawnSpin provides { n -> drawn[(n / 12).coerceIn(0, 2)] }, LocalAsyncImagePreviewHandler provides AsyncImagePreviewHandler { cover }, content = content,
    )
}

@Composable
private fun rememberSpinsModel(): SpinsModel {
    val session = LocalMember.current
    return remember { SpinsModel(session, null).apply { page = TyrebiterApi.json.decodeFromString(DealerSpins.serializer(), fixture("dealer-spins.json")) } }
}

/** Her listings, one spin on its way and one waiting for its listing. */
@PreviewTest
@Preview(name = "Spins", widthDp = 412, heightDp = 2300, showBackground = true)
@Preview(name = "Spins, at night", widthDp = 412, heightDp = 2300, showBackground = true, uiMode = NIGHT)
@Preview(name = "Spins, on a tablet", widthDp = 1280, heightDp = 1500, device = BIG, showBackground = true)
@Composable
fun DealerSpinsPreview() = Frame(Tab.Account, spinning, dealer(), on = listOf(Route.Account, Route.DealerSpins)) {
    WithSpin {
        val going = WaitingSpin("a", "sally", 10720, "2019 Toyota HiLux SR5", pictures = 36)
        val waits = WaitingSpin("b", "sally", stock = "WU-1077", pictures = 36)
        val waiting = WaitingView(listOf(going, waits), SpinSender.Now("a", 0.42f), mapOf("a" to SpinJob.State.Send, "b" to SpinJob.State.Listing))
        DealerSpinsContent(rememberSpinsModel(), waiting, true, {}, shared, nav) {}
    }
}

/** One listing's: its spin with its background blurred, its inside and its hotspots. */
@PreviewTest
@Preview(name = "Spins, one listing", widthDp = 412, heightDp = 1650, showBackground = true)
@Composable
fun DealerSpinPreview() = Frame(Tab.Account, spinning, dealer(), on = listOf(Route.Account, Route.DealerSpins, Route.DealerSpin(10717))) {
    WithSpin { DealerSpinContent(rememberSpinsModel(), 10717, WaitingView(), shared, nav, SpinDoing({}, {}, {}, {}, {})) }
}

/** Before the camera's opened: how it's done. */
@PreviewTest
@Preview(name = "Take a spin, how it works", widthDp = 412, heightDp = 860, showBackground = true)
@Composable
fun SpinHowPreview() = TyrebiterTheme {
    SpinHow(SpinOf(10720, "2019 Toyota HiLux SR5", null), shared.words.spinMake, true, true, false, {}, allowed = false, refused = false, {}, {}, {})
}

/** A walk round it, as far as [round] degrees, held [tilt] degrees off level at the end. */
private fun walked(round: Double, tilt: Double = 0.0, side: Boolean = true): SpinTaker {
    val taker = SpinTaker(Capture(shared.words.spinMake.limits), timed = false, File("/tmp"))
    val level = Sides(9.8, 0.0, 0.5)
    taker.moved(0.0, level, 90, side, 0.02)
    if (round <= 0) return taker.apply { moved(0.0, if (side) level else Sides(0.0, 9.8, 0.5), if (side) 90 else 0, side, 0.02) }
    taker.start()
    repeat(3) { taker.tick() }
    var at = 0.0
    while (at < round) {
        taker.moved(at, level, 90, true, 0.05)
        taker.next()?.let { taker.got(it, true) }
        at += 0.4
    }
    val r = Math.toRadians(tilt)
    repeat(20) { taker.moved(at, Sides(9.8 * kotlin.math.cos(r), -9.8 * kotlin.math.sin(r), 0.5), 90, true, 0.05) }
    return taker
}

@Composable
private fun OverTheCamera(taker: SpinTaker) = TyrebiterTheme {
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Image(remember { spinPicture(12) }, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
        SpinOverlay(taker, true, 0.5f, false, {}, false, shared.words.spinMake) {}
    }
}

/** The camera, open: ready to start, part way round, told to hold it level, and nearly there. */
@PreviewTest
@Preview(name = "Take a spin, ready", widthDp = 860, heightDp = 400, showBackground = true)
@Composable
fun SpinReadyPreview() = OverTheCamera(remember { walked(0.0) })

@PreviewTest
@Preview(name = "Take a spin, walking round", widthDp = 860, heightDp = 400, showBackground = true)
@Preview(name = "Take a spin, walking round, on a tablet", widthDp = 1280, heightDp = 800, device = BIG, showBackground = true)
@Composable
fun SpinWalkingPreview() = OverTheCamera(remember { walked(128.0) })

@PreviewTest
@Preview(name = "Take a spin, not level", widthDp = 860, heightDp = 400, showBackground = true)
@Composable
fun SpinTiltedPreview() = OverTheCamera(remember { walked(205.0, tilt = 17.0) })

@PreviewTest
@Preview(name = "Take a spin, nearly there", widthDp = 860, heightDp = 400, showBackground = true)
@Composable
fun SpinNearlyPreview() = OverTheCamera(remember { walked(322.0) })

@PreviewTest
@Preview(name = "Take a spin, held upright", widthDp = 412, heightDp = 860, showBackground = true)
@Composable
fun SpinUprightPreview() = OverTheCamera(remember { walked(0.0, side = false) })

/** Looking at the one that's been taken. */
@PreviewTest
@Preview(name = "Take a spin, look at it", widthDp = 412, heightDp = 860, showBackground = true)
@Preview(name = "Take a spin, look at it, on a phone on its side", widthDp = 860, heightDp = 400, showBackground = true)
@Composable
fun SpinLookPreview() = TyrebiterTheme {
    WithSpin {
        SpinLook(List(36) { File("/tmp/$it.jpg") }, SpinOf(10720, "2019 Toyota HiLux SR5", null), false, true, shared, false, null, {}, {}, {})
    }
}

/** Placing a hotspot on it: where it is, what it shows, and a photo of it. */
@PreviewTest
@Preview(name = "Hotspots, adding one", widthDp = 412, heightDp = 1900, showBackground = true)
@Preview(name = "Hotspots, the list", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Preview(name = "Hotspots, adding one, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun SpotsEditorPreview() = Frame(Tab.Account, spinning, dealer(), on = listOf(Route.Account, Route.DealerSpins, Route.DealerSpin(10717))) {
    val session = LocalMember.current
    val adding = !androidx.compose.foundation.isSystemInDarkTheme()
    WithSpin {
        val model = remember {
            SpotsModel(session, 10717, shared.words.spinMake, shared.words.video).apply {
                page = TyrebiterApi.json.decodeFromString(SpotsPage.serializer(), fixture("dealer-spots.json"))
                frame = 18
                if (adding) {
                    add()
                    tapped(0.47, 0.62)
                    frame = 20
                    tapped(0.55, 0.6)
                    set { it.copy(label = "Scratch on the tailgate", kind = "damage", note = "About 10 cm long.") }
                }
            }
        }
        SpotsContent(model, shared) {}
    }
}

/** Adding the inside: one photo from a 360° camera. */
@PreviewTest
@Preview(name = "The inside, how to take it", widthDp = 412, heightDp = 900, showBackground = true)
@Composable
fun InsideHowPreview() = TyrebiterTheme { InsideHow("2019 Toyota HiLux SR5", false, null, shared, {}, {}) }

/** Reviews & advice has something to read, and the New Car Showroom is ours (migration 168): both are in the menus. */
private val showing = AppConfig(reading = true, showroom = Showroom.Ours, vehicle = AppConfig.Vehicle(report = 24.95, inspections = true, mechanics = true))
private fun articlesHome(): ArticlesHome = TyrebiterApi.json.decodeFromString(ArticlesHome.serializer(), fixture("articles.json"))
private fun articleList(name: String): ArticleListing = TyrebiterApi.json.decodeFromString(ArticleListing.serializer(), fixture("$name.json"))

/** The invented pieces' own pictures (tests/fixtures/api/article-1.jpg and article-2.jpg); any other shows as it does without one. */
@Composable
private fun WithReading(content: @Composable () -> Unit) {
    val drawn = remember { (1..2).associateWith { picture("../../tests/fixtures/api/article-$it.jpg").asImage() } }
    val handler = AsyncImagePreviewHandler { loader, asked ->
        val mine = drawn.entries.firstOrNull { "/media/articles/ute-${it.key}-" in asked.data.toString() }?.value
        (if (mine != null) AsyncImagePreviewHandler { mine } else AsyncImagePreviewHandler.Default).handle(loader, asked)
    }
    CompositionLocalProvider(LocalAsyncImagePreviewHandler provides handler, LocalAppConfig provides showing, content = content)
}

/** Reviews & advice's front page: each section's newest, a piece somebody paid for saying so. */
@PreviewTest
@Preview(name = "Reviews and advice", widthDp = 412, heightDp = 2900, showBackground = true)
@Preview(name = "Reviews and advice, at night", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Preview(name = "Reviews and advice, on a tablet", widthDp = 1280, heightDp = 1900, device = BIG, showBackground = true)
@Composable
fun ReadingPreview() = Frame(Tab.Discover, reading) { WithReading { ReadingContent(Load.Ready(articlesHome()), false, shared, nav) {} } }

/** The reviews, with the makes they're about to choose from. */
@PreviewTest
@Preview(name = "Car reviews", widthDp = 412, heightDp = 1900, showBackground = true)
@Preview(name = "Car reviews, on a tablet", widthDp = 1280, heightDp = 1000, device = BIG, showBackground = true)
@Composable
fun ReviewsPreview() = Frame(Tab.Discover, reading) {
    val list = articleList("articles-reviews")
    WithReading { ReadingListContent(Route.ReadingList("reviews"), Load.Ready(list), list.makes, "", "", shared, nav) }
}

/** Advice on buying, under what people are up to. */
@PreviewTest
@Preview(name = "Buying advice", widthDp = 412, heightDp = 2100, showBackground = true)
@Composable
fun BuyingAdvicePreview() = Frame(Tab.Discover, reading) {
    WithReading { ReadingListContent(Route.ReadingList("buying"), Load.Ready(articleList("articles-buying")), emptyList(), "", "", shared, nav) }
}

/** A review of a car a business lent, which says so first: its picture, every kind of block, and where to go next. */
@PreviewTest
@Preview(name = "An article", widthDp = 412, heightDp = 3700, showBackground = true)
@Preview(name = "An article, at night", widthDp = 412, heightDp = 3700, showBackground = true, uiMode = NIGHT)
@Preview(name = "An article, on a tablet", widthDp = 1280, heightDp = 1600, device = BIG, showBackground = true)
@Composable
fun ArticlePreview() = Frame(Tab.Discover, reading) { WithReading { ArticleContent(Article.parse(fixture("article.json")), shared, nav) } }

/** A buying guide, with links to each state's own page and the day its facts were checked. */
@PreviewTest
@Preview(name = "A buying guide", widthDp = 412, heightDp = 2900, showBackground = true)
@Composable
fun GuidePreview() = Frame(Tab.Discover, reading) { WithReading { ArticleContent(Article.parse(fixture("article-guide.json")), shared, nav) } }

private fun showroomHome(): ShowroomHome = TyrebiterApi.json.decodeFromString(ShowroomHome.serializer(), fixture("new-cars.json"))

/** The New Car Showroom: the makes with something new, by type, and the latest. */
@PreviewTest
@Preview(name = "New Car Showroom", widthDp = 412, heightDp = 3000, showBackground = true)
@Preview(name = "New Car Showroom, at night", widthDp = 412, heightDp = 1500, showBackground = true, uiMode = NIGHT)
@Preview(name = "New Car Showroom, on a tablet", widthDp = 1280, heightDp = 1600, device = BIG, showBackground = true)
@Composable
fun ShowroomPreview() = Frame(Tab.Discover, reading) { WithReading { ShowroomContent(Load.Ready(showroomHome()), null, shared, nav) } }

/** The showroom while our team sends people to a partner's own. */
@PreviewTest
@Preview(name = "New Car Showroom, a partner's", widthDp = 412, heightDp = 1100, showBackground = true)
@Composable
fun PartnerShowroomPreview() = Frame(Tab.Discover, reading) {
    ShowroomContent(Load.Ready(showroomHome()), Showroom.Partner("Sample Motoring", "https://motoring.example/new"), shared, nav)
}

/** A make: its models with what's here and what each starts from, who's authorised to sell it, and what there is to read. */
@PreviewTest
@Preview(name = "A make in the showroom", widthDp = 412, heightDp = 3700, showBackground = true)
@Composable
fun ShowroomMakePreview() = Frame(Tab.Discover, reading) {
    WithReading { ShowroomMakeContent(TyrebiterApi.json.decodeFromString(ShowroomMakePage.serializer(), fixture("new-cars-make.json")), shared, nav) }
}

/** A model: the ones for sale, cheapest first, then a made-up data company's versions with their drive-away prices. */
@PreviewTest
@Preview(name = "A model in the showroom", widthDp = 412, heightDp = 3500, showBackground = true)
@Preview(name = "A model in the showroom, at night", widthDp = 412, heightDp = 3500, showBackground = true, uiMode = NIGHT)
@Preview(name = "A model in the showroom, on a tablet", widthDp = 1280, heightDp = 1800, device = BIG, showBackground = true)
@Composable
fun ShowroomModelPreview() = Frame(Tab.Discover, reading) {
    WithReading { ShowroomModelContent(TyrebiterApi.json.decodeFromString(ShowroomModelPage.serializer(), fixture("new-cars-model.json")), shared, nav) }
}

/** A business listing a demonstrator (migration 168): asked first, with what it means. */
@PreviewTest
@Preview(name = "List an item, new or used", widthDp = 412, heightDp = 1000, showBackground = true)
@Composable
fun NewOrUsedPreview() = Frame(Tab.Account, reading, me().let { m -> m.copy(profile = m.profile?.copy(membership = "business")) }) {
    val session = LocalMember.current
    val words = shared.words.sell
    val model = remember {
        ListItemModel(session, words).apply {
            loaded = true
            pickCategory("cars", parts = false)
            step = "details"
            form = form.with("kind", "ute").with("make", "Toyota").with("model", "HiLux").with("year", "2026").picked("demo", words.fields["cars"].orEmpty())
        }
    }
    ListItemContent(model, shared, nav, PhotoActions({}, null))
}
