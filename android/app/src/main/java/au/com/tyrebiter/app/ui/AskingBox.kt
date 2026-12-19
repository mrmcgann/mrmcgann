package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.LotMe
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Words
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * An asking-price listing's box (migration 64), the Trade Me Motors way: its price, and the seller's contact instead of a
 * bid box. Their number shows only to a signed-in member who asks for it, and "Email the seller" sends the message, the
 * member's name and email to the seller, who replies direct. The words are the website's (ASKING_WORDS). It only draws
 * until something is pressed, so the screenshots never call the API.
 */
@Composable
fun AskingBox(listing: Listing, me: LotMe?, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val member = LocalMember.current
    val now = LocalNow.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lot = listing.bundle.lot
    val w = shared.words.buy.asking
    var phone by remember(lot.id) { mutableStateOf<Pair<String, String>?>(null) }
    var phoneBusy by remember { mutableStateOf(false) }
    var phoneError by remember { mutableStateOf<String?>(null) }
    var text by remember(lot.id) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Say?>(null) }
    var watchError by remember { mutableStateOf<String?>(null) }

    Column(
        modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.card)).padding(20.dp).testTag("asking-box"),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(w["label"], style = T.label)
            Text(Words.money(lot.price), style = T.d3)
            if (lot.nearOffer) Text(w["nearOffer"], style = T.strong.copy(color = C.ink2))
            // a store's sale (migration 67): the price it was for the 28 days before, how much off, and its end
            val sale = lot.sale(now())
            sale?.let {
                Row(Modifier.testTag("asking-was"), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(it.was, style = T.muted)
                    it.off?.let { off -> Tag(off, C.sun) }
                }
            }
            if (lot.status == "live") {
                val listed = BuyLines.listedAgo(lot.startsAt, now())
                if (listed.isNotEmpty()) Text(listed, style = T.small)
            }
            sale?.let { Text(it.ends, style = T.small, modifier = Modifier.testTag("asking-sale-ends")) }
        }
        when {
            lot.status != "live" -> Text(w["closed"], style = T.strong)
            me?.isSeller == true -> Notice(w["own"], ok = true)
            else -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(w["contact"], style = T.title)
                if (lot.showPhone) {
                    val shown = phone
                    if (shown != null) {
                        PillButton(shown.first, { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${shown.second}".toUri())) }, Modifier.fillMaxWidth())
                    } else {
                        PillButton(if (phoneBusy) "…" else if (member.signedIn) w["phone"] else w["phoneSignIn"], {
                            if (!member.signedIn) {
                                nav.signIn(Route.Listing(lot.id))
                                return@PillButton
                            }
                            phoneBusy = true
                            phoneError = null
                            scope.launch {
                                try {
                                    phone = member.api.sellerPhone(lot.id)
                                } catch (c: CancellationException) {
                                    throw c
                                } catch (x: Exception) {
                                    phoneError = member.words(x)
                                } finally {
                                    phoneBusy = false
                                }
                            }
                        }, Modifier.fillMaxWidth(), enabled = !phoneBusy)
                    }
                    Text(w["phoneNote"], style = T.small)
                    phoneError?.let { Notice(it) }
                } else {
                    Text(w["emailOnly"], style = T.muted)
                }
                Text(w["email"], style = T.label)
                WriteBox(text, { text = it.take(2000) }, w["email"], w["emailHint"], minLines = 4)
                Text(w["emailLead"], style = T.small)
                msg?.let { Notice(it.text, ok = it.ok) }
                val short = member.signedIn && text.trim().length < 10
                PillButton(if (busy) "Sending…" else if (member.signedIn) w["send"] else w["emailSignIn"], {
                    if (!member.signedIn) {
                        nav.signIn(Route.Listing(lot.id))
                        return@PillButton
                    }
                    busy = true
                    msg = null
                    scope.launch {
                        try {
                            member.api.emailSeller(lot.id, text)
                            msg = Say(true, w["sent"])
                            text = ""
                        } catch (c: CancellationException) {
                            throw c
                        } catch (x: Exception) {
                            msg = Say(false, member.words(x))
                        } finally {
                            busy = false
                        }
                    }
                }, enabled = !busy && !short, height = 48.dp)
            }
        }
        val watching = lot.id in member.watched
        PillButton(shared.words.buy.lot[if (watching) "watching" else "watch"], {
            if (!member.signedIn) nav.signIn(Route.Listing(lot.id)) else scope.launch { watchError = member.toggleWatch(lot.id) }
        }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, icon = if (watching) Ico.HeartOn else Ico.Heart)
        watchError?.let { Notice(it) }
    }
}

/** Buying safely, for an asking price: the sale is between the buyer and the seller. */
@Composable
fun AskingSafe(lotId: Long, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val w = shared.words.buy.asking
    Column(modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(w["safeTitle"], style = T.title)
        Text(w["buying"], style = T.small)
        Bullets(w.list("safety"))
        ReportButton(lotId, shared, nav)
    }
}
