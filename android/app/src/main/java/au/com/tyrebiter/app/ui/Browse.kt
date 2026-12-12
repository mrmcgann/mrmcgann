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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.Home
import au.com.tyrebiter.app.data.SearchPage
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import kotlinx.coroutines.launch

/** A screen's title bar with a way back. */
@Composable
fun TopBar(title: String, nav: Nav, action: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = "Back", onClick = nav.back).semantics { contentDescription = "Back" },
            contentAlignment = Alignment.Center,
        ) { Glyph(Ico.Back) }
        Text(title, style = T.title, maxLines = 1, modifier = Modifier.weight(1f).padding(horizontal = 4.dp))
        action?.invoke()
    }
}

/** All 13 categories, in Trade Me Motors' order, with what's live in each. */
@Composable
fun CategoriesScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "home") { LoadModel { api.home() } }
    val state by model.state.collectAsState()
    val cats = (state as? Load.Ready<Home>)?.value?.cats
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("All categories", nav)
        LazyColumn(contentPadding = PaddingValues(horizontal = Shape.gutter, vertical = 8.dp)) {
            items(shared.categories, key = { it.key }) { c ->
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Results("cat=${c.key}", c.label)) }.padding(vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Box(Modifier.size(64.dp, 44.dp).background(backdrop(c.backdrop), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                        CarArt(c.silhouette, Modifier.fillMaxWidth(0.86f))
                    }
                    Text(c.label, style = T.strong, modifier = Modifier.weight(1f))
                    if (cats != null) Text("${Words.count(cats[c.key] ?: 0)} live", style = T.small)
                    Glyph(Ico.Chevron, size = 18.dp, color = C.muted)
                }
                HorizontalDivider(color = C.line)
            }
        }
    }
}

/** Search: type what you're after, or start from one of the suggestions. */
@Composable
fun SearchScreen(nav: Nav) {
    var text by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val submit = { if (text.isNotBlank()) nav.go(Route.Results("q=${TyrebiterApi.enc(text.trim())}", text.trim())) }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Search", nav)
        TextField(
            value = text, onValueChange = { text = it.take(80) }, singleLine = true,
            placeholder = { Text("Search cars, boats, bikes, parts…", style = T.body.copy(color = C.muted)) },
            leadingIcon = { Glyph(Ico.Search, color = C.muted) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submit() }),
            textStyle = T.body, shape = RoundedCornerShape(28.dp),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = Color.White, unfocusedContainerColor = Color.White,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
            ),
            modifier = Modifier.padding(horizontal = Shape.gutter).fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(28.dp)).focusRequester(focus),
        )
        Text("Try", style = T.eyebrow, modifier = Modifier.padding(start = Shape.gutter, top = 24.dp, bottom = 8.dp))
        TRY.forEach { (label, query) ->
            Text(label, style = T.strong.copy(color = C.blue), modifier = Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Results(query, label)) }
                .padding(horizontal = Shape.gutter, vertical = 12.dp))
        }
    }
}

/** Search results, a page at a time (48 a page, like the website). */
class ResultsModel(private val api: TyrebiterApi, private val query: String) : ViewModel() {
    val lots = mutableStateListOf<CardLot>()
    var state by mutableStateOf<Load<Unit>>(Load.Loading)
        private set
    var hasMore by mutableStateOf(false)
        private set
    var loadingMore by mutableStateOf(false)
        private set
    private var page = 0

    init { more() }

    fun more() {
        if (loadingMore) return
        loadingMore = true
        viewModelScope.launch {
            try {
                val next: SearchPage = api.search(query, page + 1)
                lots.addAll(next.lots.filter { n -> lots.none { it.id == n.id } })
                page = next.page
                hasMore = next.hasMore
                state = Load.Ready(Unit)
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                if (lots.isEmpty()) state = Load.Failed
            } finally {
                loadingMore = false
            }
        }
    }

    fun retry() {
        state = Load.Loading
        more()
    }
}

@Composable
fun ResultsScreen(route: Route.Results, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = route.key) { ResultsModel(api, route.query) }
    val open = { id: Long -> nav.go(Route.Listing(id)) }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(route.title, nav)
        when (model.state) {
            Load.Loading -> Loading()
            Load.Failed, Load.Missing -> CantReach(model::retry, Modifier.padding(Shape.gutter))
            is Load.Ready -> if (model.lots.isEmpty()) {
                Empty("Nothing matches yet.", "Try fewer words, or another category. New listings go up every day.", Modifier.padding(Shape.gutter))
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 300.dp),
                    contentPadding = PaddingValues(start = Shape.gutter, end = Shape.gutter, top = 8.dp, bottom = 32.dp),
                    horizontalArrangement = Arrangement.spacedBy(18.dp), verticalArrangement = Arrangement.spacedBy(28.dp),
                ) {
                    items(model.lots, key = { it.id }) { LotCard(it, shared, open) }
                    if (model.hasMore) item(span = { GridItemSpan(maxLineSpan) }) {
                        LaunchedEffect(model.lots.size) { model.more() }
                        Loading()
                    }
                }
            }
        }
    }
}
