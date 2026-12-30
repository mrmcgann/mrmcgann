package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.HelpDoc
import au.com.tyrebiter.app.data.HelpWords
import au.com.tyrebiter.app.data.LegalDoc
import au.com.tyrebiter.app.data.LegalPageWords
import au.com.tyrebiter.app.data.LegalText
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.help
import au.com.tyrebiter.app.data.legal
import kotlinx.coroutines.launch

/** A paragraph of the legal copy as Compose shows it: its bold and links the website's way (`LegalText.runs()`). */
@Composable
@ReadOnlyComposable
fun legalText(html: String, open: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    for (r in LegalText.runs(html)) {
        val href = r.href
        when {
            href != null -> withLink(LinkAnnotation.Clickable(href, TextLinkStyles(SpanStyle(color = C.blue, fontWeight = if (r.bold) FontWeight.ExtraBold else FontWeight.Bold))) { open(href) }) {
                append(r.text)
            }
            r.bold -> withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = C.ink)) { append(r.text) }
            else -> append(r.text)
        }
    }
}

/** A question, its answer opened in place (the website's details and summary). */
@Composable
fun FaqRow(q: String, a: String, modifier: Modifier = Modifier, startOpen: Boolean = false) {
    var open by rememberSaveable(q, startOpen) { mutableStateOf(startOpen) }
    Filled(
        C.panel,
        modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).clickable(role = Role.Button) { open = !open }
            .semantics { stateDescription = if (open) "Open" else "Closed" },
        round = 18.dp, pad = PaddingValues(16.dp),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(q, style = T.strong, modifier = Modifier.weight(1f))
            Glyph(Ico.Chevron, Modifier.padding(top = 4.dp).rotate(if (open) 270f else 90f), size = 14.dp, color = C.muted)
        }
        if (open) SelectionContainer { Text(a, style = T.body.copy(color = C.ink2)) }
    }
}

/** The website's notice: a line on sun yellow. */
@Composable
private fun SunNotice(text: String) {
    Filled(C.sun, Modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(16.dp)) { Text(text, style = T.strong) }
}

/**
 * A legal document (the website's /terms, /seller-agreement, /website-terms and /privacy): the copy is the API's (filled
 * with the live fees and the business's details), the page's own words the websites' (LEGAL_PAGES).
 */
@Composable
fun LegalScreen(route: Route.Legal, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "legal:${route.doc}") { LoadModel { api.legal(route.doc) } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    val page = shared.words.legal.pages[route.doc] ?: LegalPageWords()
    when (val s = state) {
        Load.Loading -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(page.title, nav); Loading() }
        Load.Failed, Load.Missing -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(page.title, nav); CantReach(model::reload, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) }
        is Load.Ready -> LegalContent(s.value, page, route.anchor, nav)
    }
}

/**
 * A legal document as it's drawn (the screenshots draw it from the API's own answer): the page's heading, lede and
 * notice, the terms' sections each a tap away, every section (the terms' first as points in a panel), and where to go
 * next. A link in the copy to a page the app has opens here; a link from elsewhere to a section (#m-rights) opens at it.
 */
@Composable
fun LegalContent(doc: LegalDoc, page: LegalPageWords, anchor: String?, nav: Nav) {
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val summary = doc.doc == "terms"
    // the head, then (the terms) their sections: the sections start after these
    val first = if (summary) 2 else 1
    LaunchedEffect(doc, anchor) {
        val i = doc.sections.indexOfFirst { it.id == anchor }
        if (i >= 0) list.scrollToItem(first + i)
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(page.title, nav)
        LazyColumn(state = list, contentPadding = PaddingValues(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    page.eyebrow?.let { Text(it, style = T.eyebrow.copy(color = C.grapeInk)) }
                    Text(page.heading, style = T.d2, modifier = Modifier.semantics { heading() })
                    page.lede(doc.version).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.muted) }
                    page.notice?.invoke(doc.version)?.let { SunNotice(it) }
                }
            }
            if (summary) item { Contents(doc) { i -> scope.launch { list.animateScrollToItem(first + i) } } }
            itemsIndexed(doc.sections, key = { i, s -> "$i ${s.id}" }) { i, s ->
                if (summary && i == 0) {
                    // the terms' first section, the short version, as points in a panel
                    Filled(C.panel, Modifier.fillMaxWidth(), round = Shape.card, pad = PaddingValues(24.dp), gap = 14.dp) {
                        Text(s.title, style = T.d3, modifier = Modifier.semantics { heading() })
                        s.paras.forEach { p ->
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text("•", style = T.body)
                                Para(p, doc.html, nav)
                            }
                        }
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(s.title, style = T.h, modifier = Modifier.semantics { heading() })
                        s.paras.forEach { p -> Para(p, doc.html, nav) }
                    }
                }
            }
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    page.links.filter { it.size == 2 }.forEachIndexed { i, (label, href) ->
                        PillButton(label, { nav.open(href) }, kind = if (i == 0) ButtonKind.Blue else ButtonKind.Soft)
                    }
                }
            }
        }
    }
}

/** The terms' sections, each a tap away (the website's side menu). */
@Composable
private fun Contents(doc: LegalDoc, go: (Int) -> Unit) {
    Filled(C.panel, Modifier.fillMaxWidth(), pad = PaddingValues(horizontal = 18.dp, vertical = 8.dp), gap = 0.dp) {
        doc.sections.forEachIndexed { i, s ->
            Box(Modifier.fillMaxWidth().heightIn(min = 40.dp).clickable(role = Role.Button) { go(i) }, contentAlignment = Alignment.CenterStart) {
                Text(s.title, style = T.label.copy(color = C.blue))
            }
        }
    }
}

/** A paragraph: the copy's bold and links when it has them (the privacy policy is plain text). */
@Composable
private fun Para(p: String, html: Boolean, nav: Nav) {
    val style = T.body.copy(color = C.ink2, lineHeight = 25.sp)
    // the copy's links stay tappable; plain text can be selected and copied
    if (html) Text(legalText(p) { href -> nav.open(href) }, style = style) else SelectionContainer { Text(p, style = style) }
}

/**
 * Help (the website's /help): a search that finds answers as you type, a tile for each section, every answer by section,
 * and how to reach us. The questions and answers are the API's (filled with the live fees); the page's own words are the
 * websites' (HELP_PAGE).
 */
@Composable
fun HelpScreen(route: Route.Help, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "help") { LoadModel { api.help() } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    val config = LocalAppConfig.current
    val w = shared.words.legal.help
    when (val s = state) {
        Load.Loading -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(w.title, nav); Loading() }
        Load.Failed, Load.Missing -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(w.title, nav); CantReach(model::reload, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) }
        is Load.Ready -> HelpContent(s.value, w, route.anchor, config?.phone, config?.supportEmail, nav)
    }
}

/** Help as it's drawn (the screenshots draw it from the API's own answer). A link to a section (#h-feedback) opens at it. */
@Composable
fun HelpContent(help: HelpDoc, w: HelpWords, anchor: String?, phone: String?, email: String?, nav: Nav) {
    var query by rememberSaveable { mutableStateOf("") }
    val (words, hits) = remember(help, query) { LegalText.search(help.items, query) { it.q to it.a } }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    // the head (with the answers found) and the tiles: the sections start after these
    val first = 2
    LaunchedEffect(help, anchor) {
        val i = help.sections.indexOfFirst { it.id == anchor }
        if (i >= 0) list.scrollToItem(first + i)
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.title, nav)
        LazyColumn(state = list, contentPadding = PaddingValues(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(w.eyebrow, style = T.eyebrow.copy(color = C.blue))
                    Text(w.heading, style = T.d2, modifier = Modifier.semantics { heading() })
                    Text(w.lede, style = T.muted)
                    TextField(
                        value = query, onValueChange = { query = it.take(200) }, singleLine = true,
                        placeholder = { Text(w.search, style = T.body.copy(color = C.muted)) },
                        leadingIcon = { Glyph(Ico.Search, color = C.muted) },
                        textStyle = T.body, shape = RoundedCornerShape(50),
                        colors = TextFieldDefaults.colors(
                            focusedContainerColor = C.card, unfocusedContainerColor = C.card,
                            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
                        ),
                        modifier = Modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(50)).semantics { contentDescription = w.searchLabel },
                    )
                    // the answers found as you type
                    if (words.isNotEmpty()) {
                        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            if (hits.isEmpty()) Text(w.none, style = T.muted)
                            hits.forEach { h -> androidx.compose.runtime.key(h.q, query) { FaqRow(h.q, h.a, startOpen = hits.size <= 3) } }
                        }
                    }
                }
            }
            item {
                // a tile for each section, in the help centre's colours, each a tap away
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    help.sections.chunked(2).forEachIndexed { row, pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            pair.forEachIndexed { col, s ->
                                val i = row * 2 + col
                                val colour = w.tiles.getOrNull(i % maxOf(1, w.tiles.size)) ?: "sun"
                                Column(
                                    Modifier.weight(1f).heightIn(min = 96.dp).background(backdrop(colour), RoundedCornerShape(22.dp))
                                        .clickable(role = Role.Button) { scope.launch { list.animateScrollToItem(first + i) } }.padding(16.dp),
                                    verticalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(s.title, style = T.title.copy(color = onBackdrop(colour)))
                                    Text(w.answers(s.items.size), style = T.label.copy(color = onBackdrop(colour)), modifier = Modifier.padding(top = 8.dp))
                                }
                            }
                            if (pair.size == 1) Box(Modifier.weight(1f))
                        }
                    }
                }
            }
            itemsIndexed(help.sections, key = { i, s -> "$i ${s.id}" }) { _, s ->
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("${s.title}.", style = T.d3, modifier = Modifier.semantics { heading() })
                    s.items.forEach { FaqRow(it.q, it.a) }
                }
            }
            item {
                Panel {
                    Text(w.stillTitle, style = T.d3)
                    if (!email.isNullOrEmpty()) SelectionContainer { Text(w.still(phone, email), style = T.muted) }
                    PillButton(w.terms, { nav.go(Route.Legal("terms")) }, kind = ButtonKind.Soft)
                }
            }
        }
    }
}
