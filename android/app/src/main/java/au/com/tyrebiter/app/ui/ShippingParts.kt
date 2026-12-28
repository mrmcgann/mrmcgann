package au.com.tyrebiter.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.SellWords
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.ShipRow
import au.com.tyrebiter.app.data.TemplateWords

/** What changing pick-up or shipping does: a listing's form, or a template being made. */
class ShippingChanges(
    val pickup: (String) -> Unit, val mode: (String) -> Unit, val rows: (List<ShipRow>) -> Unit,
    val add: () -> Unit, val remove: (Int) -> Unit, val per: (String) -> Unit,
)

/**
 * Pick-up and shipping, asked the same way for a listing (List an item) and a shipping template: how it can be picked up,
 * then one of the reference site's ways to ship it (migration 90), and for the seller's own costs what each is for and its
 * price. A template asks more of each way ([each]: where a cost delivers to and how long it takes; free shipping is the
 * first), so its costs are boxes of their own. Under a seller's own costs, what a [courier] would charge (migration 162),
 * while couriers are on.
 */
@Composable
fun ShippingParts(
    form: ListingForm, w: SellWords, tw: TemplateWords, several: Boolean, change: ShippingChanges, courier: (@Composable () -> Unit)? = null,
    each: (@Composable (Int) -> Unit)? = null,
) {
    Text(w.list["pickup"], style = T.label)
    w.pickups.forEach { p -> RadioRow(p.label, form.text("pickup").ifEmpty { "allowed" } == p.id) { change.pickup(p.id) } }
    if (form.text("pickup") == "must") {
        Text(w.list["shipMust"], style = T.small)
        return
    }
    Text(w.list["shipping"], style = T.label)
    // "No shipping" only while it can be picked up (the website's shipModes())
    w.shipModes.filter { it.id != "none" || form.text("pickup") != "none" }.forEach { m -> RadioRow(m.label, form.shipMode == m.id) { change.mode(m.id) } }
    when (form.shipMode) {
        "free" -> {
            Text(w.list["shipFreeHint"], style = T.small)
            each?.invoke(0)
        }
        "later" -> Text(w.list["shipLaterHint"], style = T.small)
        "costs" -> {
            val rows = form.shipping
            rows.forEachIndexed { i, row ->
                val put = { r: ShipRow -> change.rows(rows.mapIndexed { j, x -> if (j == i) r else x }) }
                if (each != null) {
                    Filled(C.panel, Modifier.fillMaxWidth(), round = 22.dp, pad = PaddingValues(14.dp), gap = 12.dp) {
                        Cost(row, w, tw, put)
                        each(i)
                        TextLink(w.list["remove"], { change.remove(i) }, colour = C.badInk)
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        // as a cross: the word left "Courier Australia-wide" too little room
                        Cost(row, w, tw, put) {
                            Box(
                                Modifier.size(40.dp, 52.dp).clickable(role = Role.Button) { change.remove(i) }
                                    .semantics { contentDescription = "${w.list["remove"]}: ${row.label}" },
                                contentAlignment = Alignment.Center,
                            ) { Glyph(Ico.Close, size = 18.dp, color = C.badInk) }
                        }
                        // where a template's cost delivers to, on a listing that's on it (migration 94)
                        ShipLines.destOnly(row.to)?.let { Text(it, style = T.small) }
                    }
                }
            }
            if (each != null) Text(tw["destLead"], style = T.small)
            if (rows.size < w.shipMax) TextLink(w.list["addShip"], change.add)
            Text(w.list["shipHint"], style = T.small)
            courier?.invoke()
            // a listing of several: each item's shipping, or the order's (the reference site's per item or per order)
            if (several) {
                Text(w.list["shipPer"], style = T.label)
                w.shipPers.forEach { p -> RadioRow(p.label, form.text("ship_per").ifEmpty { "item" } == p.id) { change.per(p.id) } }
            }
        }
    }
}

/** A shipping cost: what it's for, and its price. */
@Composable
private fun Cost(row: ShipRow, w: SellWords, tw: TemplateWords, put: (ShipRow) -> Unit, after: @Composable () -> Unit = {}) {
    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Field(tw["where"], row.label, { put(row.copy(label = it)) }, Modifier.weight(1f), placeholder = w.list["shipWhere"])
        Field("${tw["cost"]} ($)", row.cost, { put(row.copy(cost = it)) }, Modifier.width(96.dp), kind = FieldKind.Decimal)
        after()
    }
}

/** One of several, chosen from a list, under what it's for: a delivery time, a state. Nothing's chosen until they do. */
@Composable
fun Pick(label: String, options: List<FilterOption>, selected: String, none: String, modifier: Modifier = Modifier, hint: String? = null, pick: (String) -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = T.label)
        SelectBox(label, if (options.any { it.value == selected }) options else listOf(FilterOption("", none)) + options, selected, Modifier.fillMaxWidth(), pick)
        if (!hint.isNullOrEmpty()) Text(hint, style = T.small)
    }
}
