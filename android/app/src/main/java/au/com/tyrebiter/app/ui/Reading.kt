package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.Article
import au.com.tyrebiter.app.data.ArticleBlock
import au.com.tyrebiter.app.data.ArticleCard
import au.com.tyrebiter.app.data.ArticleListing
import au.com.tyrebiter.app.data.ArticlePicture
import au.com.tyrebiter.app.data.ArticleRun
import au.com.tyrebiter.app.data.ArticlesHome
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.article
import au.com.tyrebiter.app.data.articleList
import au.com.tyrebiter.app.data.articles
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException

// Reviews & advice, the reference site's way (migration 168; register section 122): car reviews, news and features, and
// advice on buying and selling. The words are the website's (shared.json "words.reading"); a piece is drawn from its blocks,
// never as markup, so nothing in one can run.

/** The newest pieces for Discover's row, asked for once there's something to read; none when they can't be had. */
@Composable
fun rememberLatestReading(api: TyrebiterApi, on: Boolean): List<ArticleCard> {
    var latest by remember { mutableStateOf<List<ArticleCard>>(emptyList()) }
    LaunchedEffect(on) {
        latest = if (!on) emptyList() else try {
            api.articles().latest()
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            latest
        }
    }
    return latest
}

/** A piece's picture, or one of our own drawings on one of our colours when it has none ([small]: in the middle of it). */
@Composable
private fun ReadingPicture(card: ArticleCard, shared: Shared, modifier: Modifier = Modifier, small: Boolean = false) {
    val picture = card.picture
    val art = shared.words.reading.art(card.id)
    Box(modifier.background(if (picture != null) C.panel else backdrop(art.colour)).clearAndSetSemantics {}, contentAlignment = if (small) Alignment.Center else Alignment.BottomCenter) {
        if (picture != null) AsyncImage(picture.url, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else CarArt(art.drawing, Modifier.fillMaxWidth(if (small) 0.82f else 0.76f).aspectRatio(ART).padding(bottom = if (small) 0.dp else 4.dp))
    }
}

private fun open(card: ArticleCard, nav: Nav) = nav.go(Route.Article(card.section, card.slug))

/** A piece on a card: its picture, its title, what it's about, and who wrote it or how long it takes to read. One somebody
 *  paid for says so over its title. */
@Composable
fun ReadingCard(card: ArticleCard, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val line = shared.words.reading.line(card)
    Column(
        modifier.clickable(role = Role.Button) { open(card, nav) }.semantics(mergeDescendants = true) {}.testTag("article-${card.id}"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ReadingPicture(card, shared, Modifier.fillMaxWidth().aspectRatio(1.6f).clip(RoundedCornerShape(Shape.soft)))
        Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            if (card.paidBy != null) Tag(line, C.sun)
            Text(card.title, style = T.title.copy(fontSize = 19.sp, lineHeight = 24.sp), maxLines = lines(3), overflow = TextOverflow.Ellipsis)
            card.standfirst?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body.copy(fontSize = 15.sp, lineHeight = 21.sp, color = C.ink2), maxLines = lines(3), overflow = TextOverflow.Ellipsis) }
            if (card.paidBy == null) Text(line, style = T.small)
        }
    }
}

/** A piece on a line: a small picture beside its title, for guides and what to read next. */
@Composable
fun ReadingRow(card: ArticleCard, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val line = shared.words.reading.line(card)
    Row(
        modifier.fillMaxWidth().clickable(role = Role.Button) { open(card, nav) }.semantics(mergeDescendants = true) {}.testTag("article-${card.id}"),
        horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        ReadingPicture(card, shared, Modifier.width(112.dp).aspectRatio(1.35f).clip(RoundedCornerShape(18.dp)), small = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (card.paidBy != null) Tag(line, C.sun)
            Text(card.title, style = T.strong.copy(fontSize = 17.sp, lineHeight = 22.sp), maxLines = lines(3), overflow = TextOverflow.Ellipsis)
            if (card.paidBy == null) Text(line, style = T.small)
        }
    }
}

/** The search over every Reviews & advice page. */
@Composable
private fun ReadingSearch(start: String, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val w = shared.words.reading.page
    var text by rememberSaveable(start) { mutableStateOf(start) }
    val go = { text.trim().takeIf { it.isNotEmpty() }?.let { nav.go(Route.ReadingList(null, q = it)) }; Unit }
    TextField(
        value = text, onValueChange = { text = it.take(80) }, singleLine = true,
        placeholder = { Text(w["search"], style = T.body.copy(color = C.muted)) },
        leadingIcon = { Glyph(Ico.Search, color = C.muted) },
        textStyle = T.body, shape = RoundedCornerShape(Shape.field),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { go() }),
        colors = TextFieldDefaults.colors(
            focusedContainerColor = C.soft, unfocusedContainerColor = C.soft,
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
        ),
        modifier = modifier.widthIn(max = Spread.Form.max).fillMaxWidth().enterSends(go).fieldEdge().called(w["search"]).testTag("reading-search"),
    )
}

/** Reviews & advice's front page: each section there's something in, its newest, and the rest a tap away. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReadingScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "articles") { LoadModel { api.articles() } }
    val state by model.state.collectAsState()
    val refreshing by model.refreshing.collectAsState()
    OnRefresh(model::reload)
    ReadingContent(state, refreshing, shared, nav, model::reload)
}

/** The front page as it's drawn (the screenshots draw it from the API's own answer). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReadingContent(state: Load<ArticlesHome>, refreshing: Boolean, shared: Shared, nav: Nav, retry: () -> Unit) {
    val w = shared.words.reading
    val pad = Modifier.padding(horizontal = Shape.gutter)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.page["title"], nav)
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = retry, modifier = Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(34.dp)) {
                Column(pad, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    ScreenHead("${w.page["title"]}.", w.page["lede"])
                    ReadingSearch("", shared, nav)
                }
                when (state) {
                    Load.Loading -> Loading()
                    Load.Failed, Load.Missing -> CantReach(retry, pad)
                    is Load.Ready -> {
                        if (state.value.sections.isEmpty()) Empty(w.page["empty"], "", pad)
                        state.value.sections.forEach { s ->
                            val section = w.section(s.section) ?: return@forEach
                            Column(Modifier.testTag("reading-${s.section}"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                Column(pad) {
                                    val all = if (s.count > s.items.size) "${w.all(s.count)} ›" else null
                                    SectionHead("${section.title}.", all) { nav.go(Route.ReadingList(s.section)) }
                                }
                                // guides are read one after another; the rest go along the page with their pictures
                                if (section.advice) CardGrid(pad, min = 330.dp, gap = 28.dp, rows = 18.dp, most = 2) { s.items.forEach { ReadingRow(it, shared, nav) } }
                                // one on its own has the width of a phone to itself
                                else if (s.items.size == 1 && !LocalAppWindow.current.side) ReadingCard(s.items.first(), shared, nav, pad)
                                else Shelf(s.items, { it.id }, gap = 16.dp) { ReadingCard(it, shared, nav, Modifier.width(280.dp)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * A section of Reviews & advice, or what a search found across all of it: reviews, news and features newest first, narrowed by
 * the make and model they're about; advice gathered under what people are up to.
 */
@Composable
fun ReadingListScreen(route: Route.ReadingList, api: TyrebiterApi, shared: Shared, nav: Nav) {
    var make by rememberSaveable(route.key) { mutableStateOf(route.make.orEmpty()) }
    var model by rememberSaveable(route.key) { mutableStateOf(route.model.orEmpty()) }
    var page by rememberSaveable(route.key) { mutableIntStateOf(1) }
    val asked = viewModel(key = listOf(route.key, make, model, page).joinToString("\u0001")) {
        LoadModel { api.articleList(route.section, route.q, make.ifEmpty { null }, model.ifEmpty { null }, page) }
    }
    val state by asked.state.collectAsState()
    OnRefresh(asked::reload)
    // the makes stay to choose from while the next answer's on its way
    var makes by remember(route.key) { mutableStateOf<List<ArticleListing.Make>>(emptyList()) }
    (state as? Load.Ready)?.value?.makes?.takeIf { it.isNotEmpty() }?.let { makes = it }
    ReadingListContent(
        route, state, makes, make, model, shared, nav, asked::reload, turn = { page = it },
        pick = { a, b ->
            make = a
            model = b
            page = 1
        },
    )
}

/** A section as it's drawn. */
@Composable
fun ReadingListContent(
    route: Route.ReadingList, state: Load<ArticleListing>, makes: List<ArticleListing.Make>, make: String, model: String, shared: Shared, nav: Nav,
    retry: () -> Unit = {}, turn: (Int) -> Unit = {}, pick: (String, String) -> Unit = { _, _ -> },
) {
    val w = shared.words.reading
    val section = w.section(route.section)
    val title = section?.title ?: route.q?.let { MemberWords.fill(w.page["searchFor"], mapOf("q" to it)) } ?: w.page["search"]
    val scroll = rememberScrollState()
    val list = (state as? Load.Ready)?.value
    // the next page starts at its top
    LaunchedEffect(list?.page) { if ((list?.page ?: 1) > 1) scroll.scrollTo(0) }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(section?.title ?: w.page["title"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(scroll).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            ScreenHead("$title.", section?.lede)
            ReadingSearch(route.q.orEmpty(), shared, nav)
            if (makes.isNotEmpty() && section?.advice != true) {
                val models = makes.firstOrNull { it.slug == make }?.models.orEmpty()
                Column(Modifier.widthIn(max = Spread.Form.max), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Beside(gap = 12.dp) {
                        SelectBox(w.page["make"], listOf(FilterOption("", w.page["allMakes"])) + makes.map { FilterOption(it.slug, "${it.make} (${it.n})") }, make, Modifier.share().testTag("reading-make")) { pick(it, "") }
                        SelectBox(w.page["model"], if (models.isEmpty()) emptyList() else listOf(FilterOption("", w.page["allModels"])) + models.map { FilterOption(it.slug, "${it.model} (${it.n})") },
                            model.ifEmpty { if (models.isEmpty()) w.page["allModels"] else "" }, Modifier.share().testTag("reading-model")) { pick(make, it) }
                    }
                    if (make.isNotEmpty()) TextLink(w.page["clear"], { pick("", "") })
                }
            }
            when (state) {
                Load.Loading -> Loading()
                Load.Failed -> CantReach(retry)
                Load.Missing -> Empty(w.page["empty"], "")
                is Load.Ready -> {
                    val l = state.value
                    val narrowed = !route.q.isNullOrEmpty() || make.isNotEmpty()
                    if (narrowed) Text(w.count(l.total), style = T.muted, modifier = Modifier.testTag("reading-count"))
                    when {
                        l.items.isEmpty() -> Empty(if (narrowed) w.page["none"] else w.page["empty"], if (narrowed) w.page["noneLine"] else "")
                        section?.advice == true -> l.groups(w, section.key).forEach { (name, items) ->
                            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                if (name != null) Text("$name.", style = T.h, modifier = Modifier.semantics { heading() })
                                CardGrid(min = 330.dp, gap = 28.dp, rows = 18.dp) { items.forEach { ReadingRow(it, shared, nav) } }
                            }
                        }
                        else -> CardGrid(min = 270.dp, gap = 24.dp, rows = 30.dp) { l.items.forEach { ReadingCard(it, shared, nav) } }
                    }
                    if (l.pages > 1) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                        if (l.page > 1) PillButton(w.page["previous"], { turn(l.page - 1) }, kind = ButtonKind.Soft)
                        Text(MemberWords.fill(w.page["pageOf"], mapOf("page" to l.page.toString(), "pages" to l.pages.toString())), style = T.muted)
                        if (l.page < l.pages) PillButton(w.page["next"], { turn(l.page + 1) }, kind = ButtonKind.Soft)
                    }
                }
            }
        }
    }
}

/** One piece, or that it's been taken down. */
@Composable
fun ArticleScreen(route: Route.Article, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = route.key) { LoadModel { api.article(route.slug) } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    val w = shared.words.reading
    val title = w.section(route.section)?.title ?: w.page["title"]
    val pad = Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)
    when (val s = state) {
        is Load.Ready -> ArticleContent(s.value, shared, nav)
        Load.Loading -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(title, nav); Loading() }
        Load.Failed -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(title, nav); CantReach(model::reload, pad) }
        Load.Missing -> Column(Modifier.fillMaxSize().background(C.bg)) {
            TopBar(title, nav)
            Empty(w.article["gone"], "", pad) { PillButton(w.page["title"], { nav.go(Route.Reading) }) }
        }
    }
}

/**
 * A piece as it's drawn: who wrote it and when, whose it is when a publisher gave it to us, and, before anything it says,
 * whether somebody paid for it or lent us what it's about. Then the piece, what's for sale here of the car it's about, and
 * what to read next.
 */
@Composable
fun ArticleContent(a: Article, shared: Shared, nav: Nav) {
    val w = shared.words.reading
    val say = w.article
    val card = a.card
    val section = w.section(card.section)
    val context = LocalContext.current
    fun fill(key: String, vararg blanks: Pair<String, String>) = MemberWords.fill(say[key], mapOf(*blanks))
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(section?.title ?: w.page["title"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Text(card.title, style = T.d2, modifier = Modifier.padding(top = 4.dp).semantics { heading() })
            card.standfirst?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body.copy(fontSize = 18.sp, lineHeight = 26.sp, color = C.ink2)) }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                w.byline(a).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.strong) }
                // (each part of it stays on one line, unless somebody's words are too big for that)
                Text(w.under(card).let { if (bigWords) it.replace('\u00a0', ' ') else it }, style = T.small)
            }
            card.paidBy?.let { SunNote(fill("paid", "by" to it)) }
            a.lentBy?.let { SunNote(fill("lent", "by" to it)) }
            card.publisher?.let { p ->
                Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 6.dp) {
                    Text(fill("published", "publisher" to p), style = T.body)
                    a.theirs?.let { url -> TextLink("${say["readThere"]} ›", { Browser.open(context, url) }) }
                }
            }
            card.picture?.let { PictureBlock(it, w.caption(it)) }
            ArticleBody(a.body, shared, nav)
            if (section?.advice == true) Text(say["general"], style = T.small)
            card.car?.let { name ->
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    val query = listOfNotNull("cat=cars", "make=${TyrebiterApi.enc(card.make.orEmpty())}", card.model?.takeIf { it.isNotEmpty() }?.let { "model=${TyrebiterApi.enc(it)}" })
                    PillButton(fill("forSale", "name" to name), { nav.go(Route.Results(query.joinToString("&"), name)) }, kind = ButtonKind.Soft)
                    a.showroom?.let { link -> PillButton(fill("showroom", "name" to name), { nav.open(link) }, kind = ButtonKind.Soft) }
                }
            }
            if (a.related.isNotEmpty()) Column(Modifier.padding(top = 18.dp).testTag("article-related"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("${say["more"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
                a.related.forEach { ReadingRow(it, shared, nav) }
            }
        }
    }
}

/** What has to be known before reading it: who paid, or who lent us what it's about. */
@Composable
private fun SunNote(text: String) {
    Filled(C.sun, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) { Text(text, style = T.strong) }
}

@Composable
private fun PictureBlock(p: ArticlePicture, caption: String) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AsyncImage(
            p.url, p.alt.ifEmpty { null }, Modifier.fillMaxWidth().aspectRatio(p.shape.coerceIn(0.6f, 3f)).clip(RoundedCornerShape(Shape.soft)).background(C.panel), contentScale = ContentScale.Crop,
        )
        if (caption.isNotEmpty()) Text(caption, style = T.small)
    }
}

/** What a piece says, a block at a time. */
@Composable
private fun ArticleBody(blocks: List<ArticleBlock>, shared: Shared, nav: Nav) {
    val context = LocalContext.current
    val body = T.body.copy(fontSize = 17.sp, lineHeight = 27.sp)
    // one of our own pages opens here; one anywhere else in the browser
    val open = { link: String -> if (link.startsWith("/")) nav.open(link) else Browser.open(context, link) }
    SelectionContainer {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            blocks.forEach { b ->
                when (b) {
                    is ArticleBlock.Heading -> Text(b.text, style = if (b.level == 2) T.d3.copy(fontSize = 26.sp, lineHeight = 31.sp) else T.h.copy(fontSize = 20.sp, lineHeight = 26.sp),
                        modifier = Modifier.padding(top = if (b.level == 2) 14.dp else 6.dp).semantics { heading() })
                    is ArticleBlock.Paragraph -> Text(words(b.runs, open), style = body)
                    is ArticleBlock.Note -> Filled(C.mint, Modifier.fillMaxWidth(), round = Shape.soft, pad = PaddingValues(horizontal = 20.dp, vertical = 16.dp)) {
                        // its ink is the box's, not the page's: dark on green in both looks
                        Text(words(b.runs, open, C.brightLink), style = body.copy(color = C.ink))
                    }
                    is ArticleBlock.Quote -> Text(
                        words(b.runs, open), style = body.copy(fontSize = 19.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold),
                        modifier = Modifier.drawBehind { drawRoundRect(C.sun, size = Size(5.dp.toPx(), size.height), cornerRadius = CornerRadius(3.dp.toPx())) }.padding(start = 21.dp),
                    )
                    is ArticleBlock.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        b.items.forEachIndexed { i, item ->
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text(if (b.numbered) "${i + 1}." else "•", style = body.copy(fontWeight = FontWeight.Bold), modifier = Modifier.widthIn(min = if (b.numbered) 24.dp else 12.dp))
                                Text(words(item, open), style = body, modifier = Modifier.weight(1f))
                            }
                        }
                    }
                    is ArticleBlock.Picture -> PictureBlock(b.picture, shared.words.reading.caption(b.picture))
                    is ArticleBlock.Table -> TableBlock(b, body)
                    is ArticleBlock.Video -> shared.words.video.id(b.id)?.let { id ->
                        VideoPage(id, b.title, shared, Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(Shape.soft)))
                    }
                }
            }
        }
    }
}

/** Words with their bold, their leaning and their links. */
@Composable
private fun words(runs: List<ArticleRun>, open: (String) -> Unit, colour: Color = C.blue): AnnotatedString = buildAnnotatedString {
    for (r in runs) {
        val style = SpanStyle(fontWeight = if (r.bold) FontWeight.Bold else null, fontStyle = if (r.italic) FontStyle.Italic else null)
        val link = r.link
        if (link == null) withStyle(style) { append(r.text) }
        else withLink(LinkAnnotation.Clickable(link, TextLinkStyles(style.copy(color = colour, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline))) { open(link) }) { append(r.text) }
    }
}

/** A table, its columns sharing the page's width, or going on past its edge when there isn't room. */
@Composable
private fun TableBlock(t: ArticleBlock.Table, body: TextStyle) {
    if (t.head.isEmpty()) return
    val round = RoundedCornerShape(18.dp)
    BoxWithConstraints(Modifier.fillMaxWidth().clip(round).border(1.dp, C.line, round)) {
        val one = maxOf(132.dp, maxWidth / t.head.size)
        val small = body.copy(fontSize = 15.sp, lineHeight = 21.sp)
        Column(Modifier.horizontalScroll(rememberScrollState())) {
            Row(Modifier.background(C.panel)) { t.head.forEach { Text(it, style = small.copy(fontWeight = FontWeight.ExtraBold), modifier = Modifier.width(one).padding(horizontal = 14.dp, vertical = 12.dp)) } }
            t.rows.forEach { row ->
                HorizontalDivider(Modifier.width(one * t.head.size), color = C.line)
                Row { row.forEach { Text(it, style = small, modifier = Modifier.width(one).padding(horizontal = 14.dp, vertical = 12.dp)) } }
            }
        }
    }
}
