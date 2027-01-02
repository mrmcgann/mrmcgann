package au.com.tyrebiter.app.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.CombineWith
import au.com.tyrebiter.app.data.DeliveryChoice
import au.com.tyrebiter.app.data.DeliveryDraft
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.TradeLines
import au.com.tyrebiter.app.data.WordSet
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * How the buyer will get it (migration 90; the reference site asks as you buy): the listing's ways from the API (pick-up, free
 * shipping, each of the seller's shipping costs with what it comes to for how many, or shipping the seller prices after
 * the sale), and the address to send it to unless it's picked up. Only the seller sees the address. The website's
 * DeliveryPick; the database checks both (lot_delivery_pick(), ship_to_clean()).
 */
@Composable
fun DeliveryPicker(
    choices: List<DeliveryChoice>, draft: DeliveryDraft, words: WordSet, quantity: Int = 1,
    /** the member's other purchase from the seller combined shipping would go with (migration 92): it can be chosen only
     *  with one, and goes to its address */
    combine: CombineWith? = null,
    change: (DeliveryDraft) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(words["title"], style = T.strong, modifier = Modifier.semantics { heading() })
        choices.forEach { c ->
            val cost = if (c.kind == "pickup") null else ShipLines.shippingCell(c, ShipLines.shipTotal(c, quantity), quantity, null, words)
            RadioRow(c.label, draft.key == c.key, cost, enabled = c.kind != "combine" || combine != null) { change(draft.copy(key = c.key)) }
            if (c.kind == "combine") Text(ShipLines.combineWith(combine, words), style = T.small)
            // when it's likely to arrive if it's paid now (migration 93)
            // a shipping option for one state says so (migration 94): the address must be there
            if (c.kind == "ship") ShipLines.destOnly(c.to)?.let { Text(it, style = T.small, color = C.muted) }
            ShipLines.arriveLine(c.arrive)?.let { Text(it, style = T.small, color = C.muted) }
        }
        val chosen = draft.chosen(choices)
        if (chosen != null && chosen.kind != "pickup" && chosen.kind != "combine") {
            val a = draft.address
            Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(words["addressTitle"], style = T.strong, modifier = Modifier.semantics { heading() })
                Field(words["name"], a.name, { change(draft.copy(address = a.copy(name = it))) }, kind = FieldKind.Name)
                Field(words["line1"], a.line1, { change(draft.copy(address = a.copy(line1 = it))) }, kind = FieldKind.Street)
                Field(words["line2"], a.line2.orEmpty(), { change(draft.copy(address = a.copy(line2 = it))) }, kind = FieldKind.Street)
                Field(words["suburb"], a.suburb, { change(draft.copy(address = a.copy(suburb = it))) }, kind = FieldKind.Suburb)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(words["state"], style = T.label)
                    ChipRow(ShipLines.states.map { it to it }, a.state.uppercase()) { change(draft.copy(address = a.copy(state = it))) }
                }
                Field(words["postcode"], a.postcode, { change(draft.copy(address = a.copy(postcode = it))) }, kind = FieldKind.Postcode)
                Text(words["addressNote"], style = T.small)
            }
        }
    }
}

/**
 * Buy Now's totals with the shipping chosen: the price, the shipping, and the total to pay the seller (the website's
 * DeliveryTotal). With nothing chosen yet, the total is the price, under the box's own words ([pay]).
 */
@Composable
fun DeliveryTotals(price: Double, choice: DeliveryChoice?, words: WordSet, quantity: Int = 1, pay: String = "") {
    val ship = ShipLines.shipTotal(choice, quantity)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (choice != null && choice.kind != "pickup") {
            TotalRow(words["price"], MemberWords.moneyAuto(price), strong = false)
            TotalRow(words["shipping"], ShipLines.shippingCell(choice, ship, quantity, null, words).orEmpty(), strong = false)
        }
        TotalRow(if (choice != null || pay.isEmpty()) words["total"] else pay, MemberWords.moneyAuto(price + (ship ?: 0.0)), strong = true)
    }
}

@Composable
private fun TotalRow(label: String, value: String, strong: Boolean) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = if (strong) T.strong else T.body, modifier = Modifier.weight(1f))
        Text(value, style = if (strong) T.price else T.strong)
    }
}

/** "Shipping: $75 ($25 each)" and the like: the words muted, the value bold. */
@Composable
fun DeliveryFact(label: String, value: String) {
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(color = C.muted)) { append("$label: ") }
            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(value) }
        },
        style = T.body,
    )
}

/**
 * How they're getting it on a purchase: the way chosen, its shipping and where it goes, or (an auction's winner, once)
 * the choice made here, as the website's purchase page.
 */
@Composable
fun PurchaseDelivery(
    d: PurchaseDetail, words: WordSet, choose: suspend (Map<String, kotlinx.serialization.json.JsonElement>) -> Unit,
    /** cancelling one that isn't sent a week after its payment (migration 96): its words, and doing it */
    cancelWords: WordSet = WordSet(), cancel: suspend () -> Unit = {},
    /** its courier (migration 162): where the one that's booked is, or sending one for something they'd have to pick up */
    courier: @Composable () -> Unit = {},
    error: (Exception) -> String,
) {
    val scope = rememberCoroutineScope()
    val c = d.contacts
    val q = d.purchase.quantity
    var draft by remember(d.purchase.id) { mutableStateOf(DeliveryDraft()) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var confirming by remember { mutableStateOf(false) }
    LaunchedEffect(d.purchase.id) { draft = draft.start(d.choices, c?.shipToLast) }
    Filled(C.panel, Modifier.fillMaxWidth()) {
        Text(words["heading"], style = T.strong, modifier = Modifier.semantics { heading() })
        val chosen = c?.delivery
        if (chosen != null) {
            Text(chosen.label, style = T.body)
            // combined shipping (migration 92): what it goes with
            if (chosen.kind == "combine" && chosen.with != null) {
                Text(ShipLines.combineWith(CombineWith(ref = chosen.with, title = chosen.withTitle.orEmpty()), words), style = T.small)
            }
            ShipLines.shippingCell(chosen, c.shipping, q, c.shipNote, words)?.let { DeliveryFact(words["shipping"], it) }
            d.noteWarning?.let { ScamWarning(it) }
            c.shipTo?.let { DeliveryFact(words["sendTo"], ShipLines.shipToLine(it)) }
            // the day it's to be sent by, and once it's sent, how (migration 93); one with a courier says where it is, below
            val carrying = c.courier?.carrying == true
            if (c.sentAt != null) {
                if (!carrying) Text(words["sentBuyer"] + (ShipLines.trackingLine(c.sentCourier, c.sentNumber)?.let { " $it" } ?: ""), style = T.body)
                courier()
            } else {
                if (!carrying) ShipLines.sendByLine(c.sendBy, seller = false, state = c.sendState)?.let {
                    // late (migration 95): ask the seller first; a week on, cancel it (migration 96: the reference site's rule)
                    if (c.sendState == "late") Notice(it) else Text(it, style = if (c.sendState == "today") T.strong else T.body)
                }
                courier()
                val line = if (c.sendState == "late" || c.canCancel) TradeLines.cancelLine(c.cancelFrom, c.canCancel, seller = false) else null
                if (line != null) {
                    Text(line, style = T.body)
                    if (c.canCancel) {
                        // asked on the page, never a pop-up
                        if (!confirming) {
                            PillButton(cancelWords["button"], { confirming = true }, kind = ButtonKind.White)
                        } else {
                            Column(
                                Modifier.fillMaxWidth().border(2.dp, C.line, RoundedCornerShape(14.dp)).padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(cancelWords["confirmTitle"], style = T.strong)
                                Text(cancelWords["confirmLead"].replace("{total}", MemberWords.moneyAuto(d.toPay)), style = T.body)
                                PillButton(if (busy) cancelWords["cancelling"] else cancelWords["confirm"], {
                                    busy = true
                                    problem = null
                                    scope.launch {
                                        try {
                                            cancel()
                                            confirming = false
                                        } catch (x: CancellationException) {
                                            throw x
                                        } catch (x: Exception) {
                                            problem = error(x)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                }, enabled = !busy, kind = ButtonKind.Dark)
                                PillButton(cancelWords["keep"], { confirming = false }, kind = ButtonKind.White)
                            }
                        }
                        problem?.let { Notice(it) }
                    }
                }
            }
        } else {
            Text(words["chooseLead"], style = T.small)
            DeliveryPicker(d.choices, draft, words, q, combine = c?.combine) { draft = it }
            DeliveryTotals(d.purchase.price, draft.chosen(d.choices), words, q)
            PillButton(if (busy) words["saving"] else words["save"], {
                val p = draft.problem(d.choices, words, c?.combine)
                if (p != null) {
                    problem = p
                } else {
                    problem = null
                    busy = true
                    scope.launch {
                        try {
                            choose(draft.body(d.choices))
                        } catch (x: CancellationException) {
                            throw x
                        } catch (x: Exception) {
                            problem = error(x)
                        } finally {
                            busy = false
                        }
                    }
                }
            }, enabled = !busy)
            problem?.let { Notice(it) }
        }
    }
}
