package au.com.tyrebiter.app.ui

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

/** Tappable without the ripple (links in running text and headings); a mouse over it or the keyboard on it still shows. */
fun Modifier.clickableNoRipple(onClick: () -> Unit): Modifier = composed {
    val touches = remember { MutableInteractionSource() }
    val focused by touches.collectIsFocusedAsState()
    val hovered by touches.collectIsHoveredAsState()
    then(if (focused || hovered) Modifier.background(C.panel, RoundedCornerShape(6.dp)) else Modifier)
        .then(if (focused) Modifier.border(2.dp, C.blue, RoundedCornerShape(6.dp)) else Modifier)
        .clickable(interactionSource = touches, indication = null, role = Role.Button, onClick = onClick)
}

/**
 * Enter on a real keyboard sends what's typed, as on the website, and Shift and Enter starts a new line. A phone's own
 * keyboard keeps its Enter for a new line: its key says it came from the screen.
 */
fun Modifier.enterSends(send: () -> Unit): Modifier = onPreviewKeyEvent { e ->
    val typed = (e.nativeKeyEvent.flags and KeyEvent.FLAG_SOFT_KEYBOARD) == 0
    if ((e.key == Key.Enter || e.key == Key.NumPadEnter) && !e.isShiftPressed && typed) {
        if (e.type == KeyEventType.KeyDown) send()
        true
    } else {
        false
    }
}
