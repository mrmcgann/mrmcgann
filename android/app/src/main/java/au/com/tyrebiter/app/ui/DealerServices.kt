package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ServiceTile
import au.com.tyrebiter.app.data.ServiceWords

/** What a business's service tile on its listing asks (migration 107): an email about it ("Hi, I'd like to ask about
 *  finance."), or its trade-in form. Each is new (`n`), so asking about the same thing twice still takes the member there. */
data class AskRequest(val kind: String, val text: String, val n: Long = System.nanoTime())

/**
 * the reference site's Dealer Services (migration 107): a business's services as tiles, two a row, in the reference site's order (the
 * website's DealerServices). A tile with a link opens the business's own page about it in the phone's browser ("View");
 * one without, on a listing whose email it can fill in, asks about it there ("Ask about finance"), and anywhere else says
 * to ask them. Beside its warranties, what a buyer has without one. The words are the website's (SERVICE_WORDS).
 */
@Composable
fun DealerServices(tiles: List<ServiceTile>, words: ServiceWords, modifier: Modifier = Modifier, onAsk: ((ServiceTile) -> Unit)? = null) {
    Column(modifier.fillMaxWidth().testTag("dealer-services"), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val across = if (bigWords) 1 else 2
        tiles.chunked(across).forEach { row ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                row.forEach { t -> ServiceTileView(t, words, onAsk, Modifier.weight(1f).fillMaxHeight()) }
                if (row.size < across) Spacer(Modifier.weight(1f))
            }
        }
        if (tiles.any { it.key == "warranties" }) Text(words.warranty, style = T.small)
    }
}

@Composable
private fun ServiceTileView(t: ServiceTile, words: ServiceWords, onAsk: ((ServiceTile) -> Unit)?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        modifier.clip(shape).border(1.dp, C.line, shape).background(C.bg).padding(14.dp).testTag("service-${t.key}"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(t.name, style = T.strong)
        t.licence?.let { Text(words.licence(it), style = T.small) }
        val link = t.link
        when {
            link != null -> TextLink("${words.view} ›", { Browser.open(context, link) })
            onAsk != null -> TextLink("${words.ask(t.about)} ›", { onAsk(t) })
            else -> Text(words.askThem, style = T.muted)
        }
    }
}
