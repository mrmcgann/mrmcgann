package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.Home
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words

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

/** All 13 categories, in the reference site's order, with what's live in each. */
@Composable
fun CategoriesScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "home") { LoadModel { api.home() } }
    val state by model.state.collectAsState()
    val cats = (state as? Load.Ready<Home>)?.value?.cats
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.allCategories, nav)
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
